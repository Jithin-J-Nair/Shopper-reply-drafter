/**
 * The reply drafter pilot.
 *
 *   npm run pilot                      replay all 120 inbox questions
 *   npm run pilot -- --limit 5         replay the first five (a smoke test)
 *   npm run pilot -- --ids Q-001,Q-002 replay these questions
 *
 * For every question it loads the question, retrieves the product page data,
 * generates the draft reply, runs the evaluation and logs the result. The
 * drafter runs only while the PostHog flag `reply_drafter_pilot` is enabled
 * for the development store: the flag is checked before the first question and
 * again before every question, and a check that does not answer "enabled"
 * stops the run.
 *
 * Outputs:
 *   logs/pilot-events.json    one record per question, plus the run they belong to
 *   reports/pilot-summary.md  the numbers for the Stage 4 ship-or-stop memo
 *
 * Exit codes: 0 when every selected question was replayed and graded, 2 when
 * the run completed but a reply could not be graded, 3 when the flag gate
 * blocked the run, 4 when the run stopped early, 1 for a usage or
 * configuration error.
 */
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { loadCatalog } from "@/lib/catalog/catalog-repository";
import { DEFAULT_MODEL } from "@/lib/config";
import { createDraft } from "@/lib/draft-service";
import { buildAliasIndex } from "@/lib/ingredients/alias-index";
import { createOpenRouterGenerator } from "@/lib/llm/openrouter";
import { redactSecrets, redactValue } from "@/lib/secrets";
import {
  CANARY_STORE_ID,
  PILOT_FLAG_KEY,
  checkPilotGate,
  evaluatePilotFlag,
  findPilotFlag,
  readPostHogConfig,
  type FlagEvaluation,
  type PilotFlagDefinition,
  type PilotGate,
  type PostHogConfig,
} from "@/posthog/feature-flags";
import {
  PILOT_EVENTS,
  captureEvents,
  type PostHogEventInput,
  type PostHogEventResult,
} from "@/posthog/events";
import { loadStage2Cases } from "@/scripts/stage2/dataset";
import { draftOutcomeFromResponse } from "@/scripts/stage2/drafter";
import { loadLocalEnv } from "@/scripts/stage2/env";
import { readJudgeBatchSize, readJudgeReasoningTokens } from "@/scripts/stage2/grade";
import { readJudgeConfig, type JudgeConfig } from "@/scripts/stage2/judge";
import type { Stage2Case } from "@/scripts/stage2/types";
import type { DraftResponse } from "@/types/draft";
import { evaluateChunk, type EvaluationInput, type EvaluationOutcome } from "./evaluate";
import { renderPilotSummary, summarizePilot, type PilotSummary } from "./summary";
import type { PilotEventRecord, PilotLog, PilotRunMeta } from "./types";

export const DEFAULT_LOG_FILE = path.join("logs", "pilot-events.json");
export const DEFAULT_REPORT_FILE = path.join("reports", "pilot-summary.md");

export const PILOT_EXIT_CODES = {
  completed: 0,
  error: 1,
  incompleteEvaluation: 2,
  blocked: 3,
  stopped: 4,
} as const;

/** PostHog failures kept in the log, so one outage cannot bloat the file. */
const MAX_POSTHOG_FAILURES = 20;

export class PilotUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PilotUsageError";
  }
}

export interface PilotOptions {
  /** The development store. Defaults to `PILOT_STORE_ID`. */
  storeId?: string;
  limit?: number | null;
  ids?: readonly string[] | null;
  /** Parallel drafter calls. 1 by default: a free-tier key refuses calls in flight. */
  concurrency?: number;
  logFile?: string;
  reportFile?: string;
}

export interface PilotDependencies {
  env?: Record<string, string | undefined>;
  now?: () => Date;
  log?: (line: string) => void;
  loadCases?: () => Promise<Stage2Case[]>;
  checkGate?: (storeId: string) => Promise<PilotGate>;
  checkFlag?: (storeId: string) => Promise<FlagEvaluation>;
  /** Called only after the flag is enabled for the store. */
  draft?: (testCase: Stage2Case, flag: FlagEvaluation) => Promise<DraftResponse>;
  evaluate?: (items: readonly EvaluationInput[]) => Promise<Map<string, EvaluationOutcome>>;
  capture?: (events: readonly PostHogEventInput[]) => Promise<PostHogEventResult[]>;
  readFlagDefinition?: () => Promise<PilotFlagDefinition | null>;
  writeFile?: (file: string, content: string) => Promise<void>;
}

export interface PilotResult {
  status: "blocked" | "stopped" | "completed";
  exitCode: number;
  /** `null` when the flag gate blocked the run: nothing was drafted or logged. */
  log: PilotLog | null;
  summary: PilotSummary | null;
}

interface DraftedItem {
  testCase: Stage2Case;
  response: DraftResponse;
  flag: FlagEvaluation;
}

function errorResponse(question: string, message: string): DraftResponse {
  return {
    status: "error",
    draft: null,
    question,
    product: null,
    resolution: { source: "none", confidence: 0, candidates: [] },
    evidence: [],
    guard: {
      preflight: {
        enabled: false,
        triggered: false,
        topicId: null,
        topicLabel: null,
        trigger: null,
        detail: null,
      },
      grounding: null,
      mismatch: null,
    },
    model: null,
    prompt: null,
    error: { code: "unexpected_error", message },
  };
}

/** The Stage 1 drafter, with the catalog, the alias index and the model set up once. */
function createDefaultDrafter(): (testCase: Stage2Case) => Promise<DraftResponse> {
  let ready: Promise<{
    catalog: Awaited<ReturnType<typeof loadCatalog>>;
    aliasIndex: ReturnType<typeof buildAliasIndex>;
    generate: ReturnType<typeof createOpenRouterGenerator>;
  }> | null = null;

  return async (testCase) => {
    ready ??= (async () => {
      const catalog = await loadCatalog();
      return {
        catalog,
        aliasIndex: buildAliasIndex(catalog),
        generate: createOpenRouterGenerator(),
      };
    })();
    const { catalog, aliasIndex, generate } = await ready;
    try {
      return await createDraft(
        { question: testCase.question, productId: testCase.productId },
        { catalog, aliasIndex, generate },
      );
    } catch (error) {
      return errorResponse(
        testCase.question,
        error instanceof Error ? error.message : String(error),
      );
    }
  };
}

async function writeFileInNewDirectory(file: string, content: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content, "utf8");
}

/** One event per line, so the log is valid JSON and still easy to read and diff. */
export function serializeLog(log: PilotLog): string {
  const run = JSON.stringify(log.run, null, 2)
    .split("\n")
    .map((line, index) => (index === 0 ? line : `  ${line}`))
    .join("\n");
  const events = log.events.map((event) => `    ${JSON.stringify(event)}`).join(",\n");
  return `{\n  "run": ${run},\n  "events": [\n${events}${events ? "\n" : ""}  ]\n}\n`;
}

function buildRecord(
  item: DraftedItem,
  outcome: EvaluationOutcome,
  context: { storeId: string; runId: string; now: () => Date },
): { record: PilotEventRecord; events: PostHogEventInput[] } {
  const { testCase, response, flag } = item;
  const drafted = draftOutcomeFromResponse(testCase, response);

  const evaluation = outcome.graded
    ? {
        groundedness_result: outcome.verdict.groundedness,
        accuracy_result: outcome.verdict.accuracy,
        merchant_ready_result: outcome.verdict.merchant_ready,
        final_verdict: outcome.verdict.final_verdict,
        hallucination: outcome.verdict.hallucination,
        failure_reason: outcome.verdict.failure_category,
        judge_reason: outcome.verdict.reason,
        judge_model: outcome.judgeModel,
      }
    : {
        groundedness_result: "FAIL" as const,
        accuracy_result: "FAIL" as const,
        merchant_ready_result: "FAIL" as const,
        final_verdict: "FAIL" as const,
        hallucination: false,
        failure_reason: outcome.category,
        judge_reason: outcome.reason,
        judge_model: null,
      };

  const record: PilotEventRecord = {
    timestamp: context.now().toISOString(),
    question_id: testCase.questionId,
    product_id: testCase.productId,
    shopper_question: testCase.question,
    generated_reply: drafted.draft,
    ...evaluation,
    graded: outcome.graded,
    draft_source: drafted.source,
    draft_status: drafted.status,
    preflight_topic: drafted.preflight_topic,
    grounding_reason: drafted.grounding_reason,
    flagged_terms: drafted.flagged_terms,
    question_category: testCase.category,
    drafter_model: drafted.drafter_model,
    latency_ms: drafted.latency_ms,
    store_id: context.storeId,
    flag_key: PILOT_FLAG_KEY,
    pilot_run_id: context.runId,
    posthog_events: [],
  };

  const base = {
    pilot_run_id: context.runId,
    store_id: context.storeId,
    flag_key: PILOT_FLAG_KEY,
    question_id: record.question_id,
    product_id: record.product_id,
    question_category: record.question_category,
    draft_source: record.draft_source,
    draft_status: record.draft_status,
    drafter_model: record.drafter_model,
    judge_model: record.judge_model,
    [`$feature/${PILOT_FLAG_KEY}`]: true,
  };
  const events: PostHogEventInput[] = [
    {
      event: PILOT_EVENTS.flagCalled,
      distinctId: context.storeId,
      properties: {
        $feature_flag: PILOT_FLAG_KEY,
        $feature_flag_response: flag.enabled,
        $feature_flag_reason: flag.reason,
      },
    },
  ];
  if (record.generated_reply !== null) {
    events.push({
      event: PILOT_EVENTS.generated,
      distinctId: context.storeId,
      properties: {
        ...base,
        generated_reply: record.generated_reply,
        latency_ms: record.latency_ms,
        preflight_topic: record.preflight_topic,
        grounding_reason: record.grounding_reason,
      },
    });
  }
  events.push({
    event: record.final_verdict === "PASS" ? PILOT_EVENTS.passed : PILOT_EVENTS.failed,
    distinctId: context.storeId,
    properties: {
      ...base,
      final_verdict: record.final_verdict,
      groundedness_result: record.groundedness_result,
      accuracy_result: record.accuracy_result,
      merchant_ready_result: record.merchant_ready_result,
      hallucination: record.hallucination,
      failure_reason: record.failure_reason,
      judge_reason: record.judge_reason,
      graded: record.graded,
    },
  });
  if (record.hallucination) {
    events.push({
      event: PILOT_EVENTS.hallucination,
      distinctId: context.storeId,
      properties: {
        ...base,
        failure_reason: record.failure_reason,
        judge_reason: record.judge_reason,
        generated_reply: record.generated_reply,
        flagged_terms: record.flagged_terms,
      },
    });
  }
  return { record, events };
}

/**
 * Runs the pilot. Every outside call is injectable so the whole run can be
 * exercised without PostHog, OpenRouter or the judge.
 */
export async function runPilot(
  options: PilotOptions = {},
  deps: PilotDependencies = {},
): Promise<PilotResult> {
  const env = deps.env ?? process.env;
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? ((line: string) => console.log(line));
  const config: PostHogConfig = readPostHogConfig(env);
  const secrets = [
    config.projectKey,
    config.apiKey ?? "",
    env.OPENROUTER_API_KEY ?? "",
    env.JUDGE_MODEL_API_KEY ?? "",
  ];

  const storeId = options.storeId?.trim() || env.PILOT_STORE_ID?.trim() || "";
  if (!storeId) {
    throw new PilotUsageError(
      "The development store is not set. Pass --store <id> or set PILOT_STORE_ID to the identifier the flag matches.",
    );
  }
  if (!deps.draft && !env.OPENROUTER_API_KEY?.trim()) {
    throw new PilotUsageError(
      "OPENROUTER_API_KEY is not set, so no reply can be drafted. Add it to .env.local or the environment.",
    );
  }

  const startedAt = now();
  const runId = `pilot-${startedAt.toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`;

  // 1. The gate. Nothing is drafted, evaluated, logged or sent before it passes.
  const checkGate = deps.checkGate ?? ((id: string) => checkPilotGate(id, { config }));
  const gate = await checkGate(storeId);
  if (!gate.allowed) {
    log(`Pilot blocked: ${gate.reason}`);
    return { status: "blocked", exitCode: PILOT_EXIT_CODES.blocked, log: null, summary: null };
  }
  log(`Flag ${PILOT_FLAG_KEY}: ${gate.reason}`);

  // 2. The questions, in inbox order.
  const allCases = await (deps.loadCases ?? loadStage2Cases)();
  let selected = allCases;
  if (options.ids && options.ids.length > 0) {
    const wanted = new Set(options.ids);
    selected = selected.filter((testCase) => wanted.has(testCase.questionId));
  }
  if (options.limit !== null && options.limit !== undefined) {
    selected = selected.slice(0, options.limit);
  }
  if (selected.length === 0) {
    throw new PilotUsageError("No inbox question matches the selection.");
  }

  // 3. The evaluation. The judge is the Stage 2 judge, with its own settings.
  const batchSize = readJudgeBatchSize(env);
  const reasoningTokens = readJudgeReasoningTokens(env);
  let judgeConfig: JudgeConfig | null = null;
  if (!deps.evaluate) judgeConfig = readJudgeConfig(env);
  const evaluate =
    deps.evaluate ??
    ((items: readonly EvaluationInput[]) =>
      evaluateChunk(items, { config: judgeConfig ?? undefined, batchSize }));

  const checkFlag = deps.checkFlag ?? ((id: string) => evaluatePilotFlag(id, { config }));
  const draft = deps.draft ?? createDefaultDrafter();
  const capture = deps.capture ?? ((events: readonly PostHogEventInput[]) => captureEvents(events, { config }));
  const readFlagDefinition =
    deps.readFlagDefinition ?? (() => findPilotFlag({ config }).catch(() => null));
  const write = deps.writeFile ?? writeFileInNewDirectory;
  const logFile = options.logFile ?? DEFAULT_LOG_FILE;
  const reportFile = options.reportFile ?? DEFAULT_REPORT_FILE;
  const concurrency = Math.max(1, Math.trunc(options.concurrency ?? 1));

  const definition = await readFlagDefinition();

  const records: PilotEventRecord[] = [];
  const posthog = {
    sent: 0,
    delivered: 0,
    byEvent: new Map<string, { event: string; sent: number; delivered: number }>(),
    failed: [] as { event: string; detail: string | null }[],
  };
  const tally = (results: readonly PostHogEventResult[]): void => {
    for (const result of results) {
      posthog.sent += 1;
      const entry = posthog.byEvent.get(result.event) ?? {
        event: result.event,
        sent: 0,
        delivered: 0,
      };
      entry.sent += 1;
      if (result.delivered) {
        entry.delivered += 1;
        posthog.delivered += 1;
      } else if (posthog.failed.length < MAX_POSTHOG_FAILURES) {
        posthog.failed.push({ event: result.event, detail: result.detail });
      }
      posthog.byEvent.set(result.event, entry);
    }
  };

  const buildMeta = (completed: boolean, completedAt: string | null, stoppedReason: string | null): PilotRunMeta => {
    const summary = summarizePilot(records);
    const drafterModels = [
      ...new Set(records.map((record) => record.drafter_model).filter((id): id is string => Boolean(id))),
    ];
    const judgeModels = [
      ...new Set(records.map((record) => record.judge_model).filter((id): id is string => Boolean(id))),
    ];
    return {
      run_id: runId,
      started_at: startedAt.toISOString(),
      completed_at: completedAt,
      completed,
      stopped_reason: stoppedReason === null ? null : redactSecrets(stoppedReason, secrets),
      store_id: storeId,
      flag: {
        key: PILOT_FLAG_KEY,
        enabled_for_store: gate.store.enabled,
        store_reason: gate.store.reason,
        canary_store_id: CANARY_STORE_ID,
        enabled_for_canary: gate.canary.enabled,
        canary_reason: gate.canary.reason,
        definition: definition
          ? {
              id: definition.id,
              version: definition.version,
              active: definition.active,
              filters: definition.filters,
            }
          : null,
      },
      questions: selected.length,
      drafter_model: drafterModels.join(", ") || env.OPENROUTER_MODEL?.trim() || DEFAULT_MODEL,
      judge: {
        model: judgeModels.join(", ") || env.JUDGE_MODEL?.trim() || null,
        batch_size: batchSize,
        reasoning_tokens: reasoningTokens,
      },
      totals: {
        drafts_generated: summary.draftsGenerated,
        passed: summary.passed,
        failed: summary.failed,
        send_ready_pct: summary.sendReadyPct,
        hallucinations: summary.hallucinations,
        ungraded: summary.ungraded,
      },
      posthog: {
        events_sent: posthog.sent,
        events_delivered: posthog.delivered,
        by_event: [...posthog.byEvent.values()],
        failed: posthog.failed,
      },
    };
  };

  const writeLog = async (
    completed: boolean,
    completedAt: string | null,
    stoppedReason: string | null,
  ): Promise<PilotRunMeta> => {
    const meta = buildMeta(completed, completedAt, stoppedReason);
    const payload: PilotLog = {
      run: redactValue(meta, secrets),
      events: records.map((record) => redactValue(record, secrets)),
    };
    await write(logFile, serializeLog(payload));
    return meta;
  };

  const processDrafted = async (items: readonly DraftedItem[]): Promise<void> => {
    const evaluations = await evaluate(
      items.map(({ testCase, response }) => ({
        testCase,
        draft: response.draft,
        error: response.error?.message ?? null,
      })),
    );
    for (const item of items) {
      const outcome: EvaluationOutcome = evaluations.get(item.testCase.questionId) ?? {
        graded: false,
        category: "judge_error",
        reason: "Not graded: the evaluation returned no result for this question.",
      };
      const { record, events } = buildRecord(item, outcome, { storeId, runId, now });
      const results = await capture(events);
      tally(results);
      record.posthog_events = results.map((result) => ({
        event: result.event,
        delivered: result.delivered,
      }));
      records.push(record);
      const label = record.graded
        ? `${record.final_verdict}${record.failure_reason ? ` ${record.failure_reason}` : ""}`
        : `not graded (${record.failure_reason})`;
      log(`${record.question_id} ${record.product_id} ${label} · ${record.draft_source}`);
    }
    // A checkpoint: what has been replayed so far is on disk.
    await writeLog(false, null, null);
  };

  // 4. Replay, one judge call per chunk.
  let stoppedReason: string | null = null;
  const chunkSize = Math.max(1, batchSize);
  for (let start = 0; start < selected.length; start += chunkSize) {
    const chunk = selected.slice(start, start + chunkSize);
    const order = new Map(chunk.map((testCase, index) => [testCase.questionId, index]));
    const drafted: DraftedItem[] = [];
    const disabledChecks: FlagEvaluation[] = [];
    let cursor = 0;

    const worker = async (): Promise<void> => {
      while (cursor < chunk.length) {
        const index = cursor;
        cursor += 1;
        const testCase = chunk[index];
        if (!testCase) continue;
        // The flag is checked at the drafter call site, every time.
        const flag = await checkFlag(storeId);
        if (!flag.enabled) {
          disabledChecks.push(flag);
          continue;
        }
        const response = await draft(testCase, flag);
        drafted.push({ testCase, response, flag });
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(concurrency, chunk.length) }, () => worker()),
    );
    drafted.sort(
      (a, b) => (order.get(a.testCase.questionId) ?? 0) - (order.get(b.testCase.questionId) ?? 0),
    );
    if (drafted.length > 0) await processDrafted(drafted);

    const disabled = disabledChecks[0];
    if (disabled) {
      stoppedReason = `The flag ${PILOT_FLAG_KEY} was no longer enabled for ${storeId} after ${records.length} of ${selected.length} questions (${disabled.reason}${disabled.detail ? `: ${disabled.detail}` : ""}).`;
      break;
    }
  }

  // 5. The run record and the summary.
  const completed = stoppedReason === null;
  const completedAt = completed ? now().toISOString() : null;
  let meta = await writeLog(completed, completedAt, stoppedReason);

  if (completed) {
    const summary = summarizePilot(records);
    const results = await capture([
      {
        event: PILOT_EVENTS.completed,
        distinctId: storeId,
        properties: {
          pilot_run_id: runId,
          store_id: storeId,
          flag_key: PILOT_FLAG_KEY,
          drafter_model: meta.drafter_model,
          judge_model: meta.judge.model,
          judge_batch_size: batchSize,
          judge_reasoning_tokens: reasoningTokens,
          total_questions: summary.totalQuestions,
          drafts_generated: summary.draftsGenerated,
          passed: summary.passed,
          failed: summary.failed,
          send_ready_pct: summary.sendReadyPct,
          hallucinations: summary.hallucinations,
          ungraded: summary.ungraded,
          started_at: startedAt.toISOString(),
          completed_at: completedAt,
          duration_ms: now().getTime() - startedAt.getTime(),
          [`$feature/${PILOT_FLAG_KEY}`]: true,
        },
      },
    ]);
    tally(results);
    meta = await writeLog(true, completedAt, null);
  }

  const summary = summarizePilot(records);
  await write(reportFile, renderPilotSummary(summary, meta));

  const exitCode = !completed
    ? PILOT_EXIT_CODES.stopped
    : summary.ungraded > 0
      ? PILOT_EXIT_CODES.incompleteEvaluation
      : PILOT_EXIT_CODES.completed;
  return { status: completed ? "completed" : "stopped", exitCode, log: { run: meta, events: records }, summary };
}

function parseArgs(argv: readonly string[]): PilotOptions {
  const options: PilotOptions = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = argv[index + 1];
    const positiveInteger = (name: string, value: string | undefined): number => {
      const parsed = Number(value);
      if (!value || !Number.isInteger(parsed) || parsed < 1) {
        throw new PilotUsageError(`${name} needs a whole number of 1 or more.`);
      }
      return parsed;
    };
    if (arg === "--store" && next) {
      options.storeId = next;
      index += 1;
    } else if (arg === "--limit" && next) {
      options.limit = positiveInteger("--limit", next);
      index += 1;
    } else if (arg === "--ids" && next) {
      options.ids = next.split(",").map((id) => id.trim()).filter(Boolean);
      index += 1;
    } else if (arg === "--concurrency" && next) {
      options.concurrency = positiveInteger("--concurrency", next);
      index += 1;
    } else if (arg === "--log" && next) {
      options.logFile = next;
      index += 1;
    } else if (arg === "--report" && next) {
      options.reportFile = next;
      index += 1;
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        [
          "Usage: npm run pilot -- [options]",
          "",
          "  --store <id>         development store identifier (default: PILOT_STORE_ID)",
          "  --limit <n>          replay only the first n questions",
          "  --ids <Q-001,Q-002>  replay only these questions",
          "  --concurrency <n>    parallel drafter calls (default 1)",
          "  --log <file>         event log path (default logs/pilot-events.json)",
          "  --report <file>      summary path (default reports/pilot-summary.md)",
        ].join("\n"),
      );
      process.exit(0);
    } else {
      throw new PilotUsageError(`Unknown option: ${arg ?? ""}`);
    }
  }
  return options;
}

async function main(): Promise<void> {
  loadLocalEnv();
  const options = parseArgs(process.argv.slice(2));
  const result = await runPilot(options);

  if (result.summary && result.log) {
    const { summary, log } = result;
    console.log("\nReply drafter pilot");
    console.log(`  Total Questions        : ${summary.totalQuestions}`);
    console.log(`  Total Drafts Generated : ${summary.draftsGenerated}`);
    console.log(`  Passed                 : ${summary.passed}`);
    console.log(`  Failed                 : ${summary.failed}`);
    console.log(`  Send Ready %           : ${summary.sendReadyPct}%`);
    console.log(`  Hallucination Count    : ${summary.hallucinations}`);
    console.log(`  Ungraded               : ${summary.ungraded}`);
    console.log(
      `  PostHog events         : ${log.run.posthog.events_sent} sent, ${log.run.posthog.events_delivered} stored`,
    );
    console.log(`\nWrote ${options.logFile ?? DEFAULT_LOG_FILE} and ${options.reportFile ?? DEFAULT_REPORT_FILE}`);
  }
  process.exitCode = result.exitCode;
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (invokedDirectly) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = PILOT_EXIT_CODES.error;
  });
}
