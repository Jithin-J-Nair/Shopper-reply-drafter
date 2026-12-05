import { afterEach, describe, expect, it, vi } from "vitest";
import { UNANSWERABLE_REPLY } from "@/lib/prompt/template";
import {
  CANARY_STORE_ID,
  PILOT_FLAG_KEY,
  PostHogConfigError,
  type FlagEvaluation,
  type PilotFlagDefinition,
  type PilotGate,
} from "@/posthog/feature-flags";
import { PILOT_EVENTS, type PostHogEventInput, type PostHogEventResult } from "@/posthog/events";
import type { EvaluationInput, EvaluationOutcome } from "@/pilot/evaluate";
import { PilotUsageError, runPilot, serializeLog } from "@/pilot/runPilot";
import type { PilotLog } from "@/pilot/types";
import { loadStage2Cases } from "@/scripts/stage2/dataset";
import { normalizeVerdict, type NormalizedVerdict } from "@/scripts/stage2/judge";
import type { JudgeVerdict, Stage2Case } from "@/scripts/stage2/types";
import type { DraftResponse } from "@/types/draft";

const STORE = "inbox-pilot-dev.myshopify.com";
const IDS = ["Q-001", "Q-002", "Q-003", "Q-004", "Q-005", "Q-006"];

const ENV: Record<string, string> = {
  POSTHOG_PROJECT_KEY: "phc_test_token",
  POSTHOG_HOST: "https://us.i.posthog.com",
  PILOT_STORE_ID: STORE,
  OPENROUTER_API_KEY: "sk-or-v1-test",
  STAGE2_JUDGE_BATCH_SIZE: "6",
  STAGE2_JUDGE_REASONING_TOKENS: "1200",
  JUDGE_MODEL: "test/judge",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function verdict(overrides: Partial<JudgeVerdict> = {}): NormalizedVerdict {
  return normalizeVerdict({
    groundedness: "PASS",
    accuracy: "PASS",
    merchant_ready: "PASS",
    final_verdict: "PASS",
    reason: "The reply answers the question from the page.",
    hallucination: false,
    failure_category: null,
    ...overrides,
  });
}

const FAIL_MISSING = verdict({
  groundedness: "FAIL",
  accuracy: "FAIL",
  merchant_ready: "FAIL",
  final_verdict: "FAIL",
  reason: "The page states the size and the reply does not give it.",
  failure_category: "missing_answer",
});

const FAIL_HALLUCINATION = verdict({
  groundedness: "FAIL",
  accuracy: "FAIL",
  merchant_ready: "FAIL",
  final_verdict: "FAIL",
  reason: "The reply names an ingredient the page does not list.",
  hallucination: true,
  failure_category: "hallucinated_ingredient",
});

type Plan = { verdict: NormalizedVerdict } | { error: string };

const PLANS: Record<string, Plan> = {
  "Q-001": { verdict: verdict() },
  "Q-002": { verdict: FAIL_MISSING },
  "Q-003": { verdict: FAIL_HALLUCINATION },
  "Q-004": { error: "The judge call failed." },
  "Q-005": { verdict: verdict() },
  "Q-006": { verdict: verdict() },
};

function makeResponse(testCase: Stage2Case, overrides: Partial<DraftResponse> = {}): DraftResponse {
  return {
    status: "answered",
    draft: `Reply for ${testCase.questionId}`,
    question: testCase.question,
    product: testCase.product,
    resolution: { source: "explicit", confidence: 1, candidates: [] },
    evidence: [],
    guard: {
      preflight: {
        enabled: true,
        triggered: false,
        topicId: null,
        topicLabel: null,
        trigger: null,
        detail: null,
      },
      grounding: {
        enabled: true,
        passed: true,
        reason: null,
        flaggedTerms: [],
        supportingFields: [],
      },
      mismatch: null,
    },
    model: { id: "openai/gpt-4o-mini", latencyMs: 700, finishReason: "stop", usage: null },
    prompt: null,
    error: null,
    ...overrides,
  };
}

interface Harness {
  files: Map<string, string>;
  lines: string[];
  draftCalls: string[];
  evaluateCalls: string[][];
  captured: PostHogEventInput[];
  deps: {
    env: Record<string, string>;
    log: (line: string) => void;
    checkGate: (storeId: string) => Promise<PilotGate>;
    checkFlag: (storeId: string) => Promise<FlagEvaluation>;
    draft: (testCase: Stage2Case, flag: FlagEvaluation) => Promise<DraftResponse>;
    evaluate: (items: readonly EvaluationInput[]) => Promise<Map<string, EvaluationOutcome>>;
    capture: (events: readonly PostHogEventInput[]) => Promise<PostHogEventResult[]>;
    readFlagDefinition: () => Promise<PilotFlagDefinition | null>;
    writeFile: (file: string, content: string) => Promise<void>;
  };
}

function harness(
  options: {
    draft?: (testCase: Stage2Case) => DraftResponse;
    plans?: Record<string, Plan>;
    env?: Record<string, string>;
  } = {},
): Harness {
  const files = new Map<string, string>();
  const lines: string[] = [];
  const draftCalls: string[] = [];
  const evaluateCalls: string[][] = [];
  const captured: PostHogEventInput[] = [];
  const plans = options.plans ?? PLANS;
  const evaluation = (storeId: string, enabled: boolean): FlagEvaluation => ({
    flagKey: PILOT_FLAG_KEY,
    storeId,
    enabled,
    reason: enabled ? "condition_match" : "no_condition_match",
    detail: null,
    flagId: 42,
    flagVersion: 3,
    evaluatedAt: "2026-12-05T08:00:00.000Z",
  });

  return {
    files,
    lines,
    draftCalls,
    evaluateCalls,
    captured,
    deps: {
      env: { ...ENV, ...options.env },
      log: (line) => lines.push(line),
      checkGate: async (storeId) => ({
        allowed: true,
        reason: `The flag ${PILOT_FLAG_KEY} is enabled for ${storeId} and disabled for ${CANARY_STORE_ID}.`,
        store: evaluation(storeId, true),
        canary: evaluation(CANARY_STORE_ID, false),
      }),
      checkFlag: async (storeId) => evaluation(storeId, true),
      draft: async (testCase) => {
        draftCalls.push(testCase.questionId);
        return options.draft?.(testCase) ?? makeResponse(testCase);
      },
      evaluate: async (items) => {
        evaluateCalls.push(items.map((item) => item.testCase.questionId));
        const outcomes = new Map<string, EvaluationOutcome>();
        for (const item of items) {
          const id = item.testCase.questionId;
          if (item.draft === null) {
            outcomes.set(id, {
              graded: false,
              category: "drafter_error",
              reason: item.error ?? "The drafter returned no reply.",
            });
            continue;
          }
          const plan = plans[id] ?? { verdict: verdict() };
          if ("error" in plan) {
            outcomes.set(id, {
              graded: false,
              category: "judge_error",
              reason: `Not graded: ${plan.error}`,
            });
          } else {
            outcomes.set(id, {
              graded: true,
              verdict: plan.verdict,
              judgeModel: "test/judge",
              judgeLatencyMs: 5,
            });
          }
        }
        return outcomes;
      },
      capture: async (events) => {
        captured.push(...events);
        return events.map((event) => ({
          event: event.event,
          delivered: true,
          detail: null,
          endpoint: "capture-v1" as const,
        }));
      },
      readFlagDefinition: async () => ({
        id: 42,
        key: PILOT_FLAG_KEY,
        name: "Reply drafter pilot",
        active: true,
        version: 3,
        filters: { groups: [] },
      }),
      writeFile: async (file, content) => {
        files.set(file, content);
      },
    },
  };
}

function readLog(files: Map<string, string>): PilotLog {
  const text = files.get("logs/pilot-events.json");
  if (text === undefined) throw new Error("The pilot wrote no log.");
  return JSON.parse(text) as PilotLog;
}

function count(events: readonly PostHogEventInput[], name: string): number {
  return events.filter((event) => event.event === name).length;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("runPilot with injected drafter, judge and PostHog", () => {
  it("replays every selected question and logs the reply, the evaluation and the events", async () => {
    const h = harness({
      draft: (testCase) =>
        testCase.questionId === "Q-005"
          ? makeResponse(testCase, {
              status: "error",
              draft: null,
              model: null,
              error: { code: "upstream_error", message: "The model call failed." },
            })
          : makeResponse(testCase),
    });
    const result = await runPilot({ ids: IDS }, h.deps);

    expect(result.status).toBe("completed");
    expect(result.exitCode).toBe(2); // Q-004 could not be graded, Q-005 had no reply.
    expect(h.draftCalls).toEqual(IDS);
    expect(h.evaluateCalls).toEqual([IDS]);

    const log = readLog(h.files);
    expect(log.events.map((event) => event.question_id)).toEqual(IDS);
    expect(log.run).toMatchObject({
      completed: true,
      stopped_reason: null,
      store_id: STORE,
      questions: 6,
      drafter_model: "openai/gpt-4o-mini",
      judge: { model: "test/judge", batch_size: 6, reasoning_tokens: 1200 },
      totals: {
        drafts_generated: 5,
        passed: 2,
        failed: 4,
        send_ready_pct: 33.3,
        hallucinations: 1,
        ungraded: 2,
      },
      posthog: { events_sent: 19, events_delivered: 19, failed: [] },
      flag: {
        key: PILOT_FLAG_KEY,
        enabled_for_store: true,
        canary_store_id: CANARY_STORE_ID,
        enabled_for_canary: false,
        definition: { id: 42, version: 3, active: true, filters: { groups: [] } },
      },
    });

    const [first, second, third, fourth, fifth] = log.events;
    expect(first).toMatchObject({
      question_id: "Q-001",
      product_id: "DSP-003",
      shopper_question: expect.any(String),
      generated_reply: "Reply for Q-001",
      groundedness_result: "PASS",
      accuracy_result: "PASS",
      merchant_ready_result: "PASS",
      final_verdict: "PASS",
      hallucination: false,
      failure_reason: null,
      graded: true,
      draft_source: "model",
      question_category: "allergen",
      drafter_model: "openai/gpt-4o-mini",
      judge_model: "test/judge",
      store_id: STORE,
      flag_key: PILOT_FLAG_KEY,
      pilot_run_id: log.run.run_id,
      timestamp: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      posthog_events: [
        { event: PILOT_EVENTS.flagCalled, delivered: true },
        { event: PILOT_EVENTS.generated, delivered: true },
        { event: PILOT_EVENTS.passed, delivered: true },
      ],
    });
    expect(second).toMatchObject({
      final_verdict: "FAIL",
      failure_reason: "missing_answer",
      judge_reason: "The page states the size and the reply does not give it.",
      hallucination: false,
    });
    expect(third).toMatchObject({
      final_verdict: "FAIL",
      failure_reason: "hallucinated_ingredient",
      hallucination: true,
    });
    expect(fourth).toMatchObject({
      final_verdict: "FAIL",
      graded: false,
      failure_reason: "judge_error",
      judge_reason: "Not graded: The judge call failed.",
      judge_model: null,
      generated_reply: "Reply for Q-004",
    });
    expect(fifth).toMatchObject({
      final_verdict: "FAIL",
      graded: false,
      failure_reason: "drafter_error",
      judge_reason: "The model call failed.",
      generated_reply: null,
      draft_source: "error",
      drafter_model: null,
      posthog_events: [
        { event: PILOT_EVENTS.flagCalled, delivered: true },
        { event: PILOT_EVENTS.failed, delivered: true },
      ],
    });

    expect(count(h.captured, PILOT_EVENTS.flagCalled)).toBe(6);
    expect(count(h.captured, PILOT_EVENTS.generated)).toBe(5);
    expect(count(h.captured, PILOT_EVENTS.passed)).toBe(2);
    expect(count(h.captured, PILOT_EVENTS.failed)).toBe(4);
    expect(count(h.captured, PILOT_EVENTS.hallucination)).toBe(1);
    expect(count(h.captured, PILOT_EVENTS.completed)).toBe(1);

    const generated = h.captured.find((event) => event.event === PILOT_EVENTS.generated);
    expect(generated?.distinctId).toBe(STORE);
    expect(generated?.properties).toMatchObject({
      question_id: "Q-001",
      product_id: "DSP-003",
      generated_reply: "Reply for Q-001",
      store_id: STORE,
      flag_key: PILOT_FLAG_KEY,
      [`$feature/${PILOT_FLAG_KEY}`]: true,
    });

    const failed = h.captured.find((event) => event.event === PILOT_EVENTS.failed);
    expect(failed?.properties).toMatchObject({
      question_id: "Q-002",
      final_verdict: "FAIL",
      groundedness_result: "FAIL",
      accuracy_result: "FAIL",
      merchant_ready_result: "FAIL",
      failure_reason: "missing_answer",
      hallucination: false,
      graded: true,
    });

    const hallucination = h.captured.find((event) => event.event === PILOT_EVENTS.hallucination);
    expect(hallucination?.properties).toMatchObject({
      question_id: "Q-003",
      failure_reason: "hallucinated_ingredient",
      generated_reply: "Reply for Q-003",
    });

    const completed = h.captured.find((event) => event.event === PILOT_EVENTS.completed);
    expect(completed?.properties).toMatchObject({
      store_id: STORE,
      flag_key: PILOT_FLAG_KEY,
      total_questions: 6,
      drafts_generated: 5,
      passed: 2,
      failed: 4,
      send_ready_pct: 33.3,
      hallucinations: 1,
      ungraded: 2,
      judge_batch_size: 6,
      judge_reasoning_tokens: 1200,
    });

    const report = h.files.get("reports/pilot-summary.md") ?? "";
    expect(report).toContain("| Total Questions | 6 |");
    expect(report).toContain("| Total Drafts Generated | 5 |");
    expect(report).toContain("| Passed | 2 |");
    expect(report).toContain("| Failed | 4 |");
    expect(report).toContain("| Send Ready % | 33.3% |");
    expect(report).toContain("| Hallucination Count | 1 |");
    expect(report).toContain("Missing answer when the page has it");
  });

  it("exits 0 when every reply was graded", async () => {
    const h = harness({ plans: {} });
    const result = await runPilot({ ids: ["Q-001", "Q-002"] }, h.deps);
    expect(result.status).toBe("completed");
    expect(result.exitCode).toBe(0);
    expect(result.summary).toMatchObject({ totalQuestions: 2, passed: 2, sendReadyPct: 100 });
  });

  it("keeps the inbox order when several drafter calls run at once", async () => {
    const h = harness({ plans: {} });
    const delays: Record<string, number> = {
      "Q-001": 30,
      "Q-002": 20,
      "Q-003": 10,
      "Q-004": 0,
      "Q-005": 5,
      "Q-006": 1,
    };
    const base = h.deps.draft;
    h.deps.draft = async (testCase, flag) => {
      await new Promise((resolve) => setTimeout(resolve, delays[testCase.questionId] ?? 0));
      return base(testCase, flag);
    };
    const result = await runPilot({ ids: IDS, concurrency: 3 }, h.deps);
    expect(result.status).toBe("completed");
    expect(readLog(h.files).events.map((event) => event.question_id)).toEqual(IDS);
  });

  it("records which part of the drafter produced the reply", async () => {
    const h = harness({
      plans: {},
      draft: (testCase) => {
        if (testCase.questionId === "Q-002") {
          return makeResponse(testCase, {
            status: "unanswerable",
            draft: UNANSWERABLE_REPLY,
            guard: {
              preflight: {
                enabled: true,
                triggered: true,
                topicId: "pregnancy",
                topicLabel: "Pregnancy",
                trigger: "pregnant",
                detail: null,
              },
              grounding: null,
              mismatch: null,
            },
            model: null,
          });
        }
        if (testCase.questionId === "Q-003") {
          return makeResponse(testCase, {
            status: "unanswerable",
            draft: UNANSWERABLE_REPLY,
            guard: {
              preflight: {
                enabled: true,
                triggered: false,
                topicId: null,
                topicLabel: null,
                trigger: null,
                detail: null,
              },
              grounding: {
                enabled: true,
                passed: false,
                reason: "unsupported_claim",
                flaggedTerms: ["fragrance"],
                supportingFields: [],
              },
              mismatch: null,
            },
          });
        }
        return makeResponse(testCase);
      },
    });
    await runPilot({ ids: ["Q-001", "Q-002", "Q-003"] }, h.deps);
    const log = readLog(h.files);
    expect(log.events.map((event) => event.draft_source)).toEqual([
      "model",
      "preflight",
      "guard_replaced",
    ]);
    expect(log.events[1]).toMatchObject({ preflight_topic: "pregnancy", grounding_reason: null });
    expect(log.events[2]).toMatchObject({
      grounding_reason: "unsupported_claim",
      flagged_terms: ["fragrance"],
    });
  });

  it("does not write a key into the log or the report", async () => {
    const h = harness({
      plans: {},
      draft: (testCase) =>
        makeResponse(testCase, {
          status: "error",
          draft: null,
          model: null,
          error: { code: "upstream_error", message: "Rejected phc_test_token and sk-or-v1-test" },
        }),
    });
    await runPilot({ ids: ["Q-001"] }, h.deps);
    const log = h.files.get("logs/pilot-events.json") ?? "";
    expect(log).not.toContain("phc_test_token");
    expect(log).toContain("[redacted]");
    expect(readLog(h.files).events[0]?.judge_reason).toBe(
      "Rejected [redacted] and [redacted]",
    );
  });

  it("refuses to run without the store or the project token", async () => {
    const noStore = harness({ env: { PILOT_STORE_ID: "" } });
    await expect(runPilot({ ids: IDS }, noStore.deps)).rejects.toBeInstanceOf(PilotUsageError);
    expect(noStore.draftCalls).toEqual([]);

    const noToken = harness({ env: { POSTHOG_PROJECT_KEY: "" } });
    await expect(runPilot({ ids: IDS }, noToken.deps)).rejects.toBeInstanceOf(PostHogConfigError);
    expect(noToken.draftCalls).toEqual([]);
  });

  it("refuses to run when no question matches", async () => {
    const h = harness();
    await expect(runPilot({ ids: ["Q-999"] }, h.deps)).rejects.toThrow(/No inbox question/);
  });
});

describe("runPilot with the real flag check and the real capture client", () => {
  interface PostHogCall {
    url: string;
    body: Record<string, unknown>;
  }

  function fakePostHog(
    decide: (distinctId: string, call: number) => boolean,
  ): { calls: PostHogCall[]; fetch: (url: string, init?: RequestInit) => Promise<Response> } {
    const calls: PostHogCall[] = [];
    const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      calls.push({ url, body });
      if (url.endsWith("/flags?v=2")) {
        const distinctId = String(body.distinct_id);
        const enabled = decide(distinctId, calls.length);
        return json({
          flags: {
            [PILOT_FLAG_KEY]: {
              key: PILOT_FLAG_KEY,
              enabled,
              reason: { code: enabled ? "condition_match" : "no_condition_match" },
              metadata: { id: 42, version: 3 },
            },
          },
          errorsWhileComputingFlags: false,
        });
      }
      if (url.endsWith("/i/v1/analytics/events")) {
        const batch = body.batch as { uuid: string }[];
        return json({
          results: Object.fromEntries(batch.map((event) => [event.uuid, { result: "ok" }])),
        });
      }
      throw new Error(`Unexpected request to ${url}`);
    };
    return { calls, fetch };
  }

  function depsFor(h: Harness) {
    return {
      env: h.deps.env,
      log: h.deps.log,
      draft: h.deps.draft,
      evaluate: h.deps.evaluate,
      readFlagDefinition: h.deps.readFlagDefinition,
      writeFile: h.deps.writeFile,
    };
  }

  it("checks the flag before the run and before every question, then sends every event", async () => {
    const posthog = fakePostHog((distinctId) => distinctId === STORE);
    vi.stubGlobal("fetch", posthog.fetch);
    const h = harness({ plans: {} });

    const result = await runPilot({ ids: ["Q-001", "Q-002", "Q-003"] }, depsFor(h));

    expect(result.status).toBe("completed");
    expect(h.draftCalls).toEqual(["Q-001", "Q-002", "Q-003"]);

    const flagCalls = posthog.calls.filter((call) => call.url.endsWith("/flags?v=2"));
    expect(flagCalls.map((call) => call.body.distinct_id)).toEqual([
      STORE,
      CANARY_STORE_ID,
      STORE,
      STORE,
      STORE,
    ]);
    expect(flagCalls.every((call) => call.body.api_key === "phc_test_token")).toBe(true);

    const captureCalls = posthog.calls.filter((call) =>
      call.url.endsWith("/i/v1/analytics/events"),
    );
    expect(captureCalls).toHaveLength(4); // one per question, one for the completed run
    const sent = captureCalls.flatMap((call) => call.body.batch as { event: string }[]);
    expect(sent.map((event) => event.event)).toEqual([
      PILOT_EVENTS.flagCalled,
      PILOT_EVENTS.generated,
      PILOT_EVENTS.passed,
      PILOT_EVENTS.flagCalled,
      PILOT_EVENTS.generated,
      PILOT_EVENTS.passed,
      PILOT_EVENTS.flagCalled,
      PILOT_EVENTS.generated,
      PILOT_EVENTS.passed,
      PILOT_EVENTS.completed,
    ]);

    const log = readLog(h.files);
    expect(log.run.posthog).toMatchObject({ events_sent: 10, events_delivered: 10 });
    expect(log.events.every((event) => event.posthog_events.every((sent) => sent.delivered))).toBe(
      true,
    );
  });

  it("drafts nothing when the flag is off for the development store", async () => {
    const posthog = fakePostHog(() => false);
    vi.stubGlobal("fetch", posthog.fetch);
    const h = harness();

    const result = await runPilot({ ids: IDS }, depsFor(h));

    expect(result).toEqual({ status: "blocked", exitCode: 3, log: null, summary: null });
    expect(h.draftCalls).toEqual([]);
    expect(h.evaluateCalls).toEqual([]);
    expect(h.files.size).toBe(0);
    expect(posthog.calls).toHaveLength(2); // the store and the canary, nothing else
    expect(h.lines.join("\n")).toContain("not enabled for the development store");
  });

  it("drafts nothing when the flag is on for a store that is not the development store", async () => {
    const posthog = fakePostHog(() => true);
    vi.stubGlobal("fetch", posthog.fetch);
    const h = harness();

    const result = await runPilot({ ids: IDS }, depsFor(h));

    expect(result.status).toBe("blocked");
    expect(h.draftCalls).toEqual([]);
    expect(h.files.size).toBe(0);
    expect(h.lines.join("\n")).toContain(CANARY_STORE_ID);
  });

  it("drafts nothing when PostHog cannot be reached", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new Error("getaddrinfo ENOTFOUND us.i.posthog.com");
    });
    const h = harness();

    const result = await runPilot({ ids: IDS }, depsFor(h));

    expect(result.status).toBe("blocked");
    expect(h.draftCalls).toEqual([]);
    expect(h.files.size).toBe(0);
  });

  it("stops as soon as the flag is turned off, and keeps what was replayed", async () => {
    // Calls 1 and 2 are the gate. Calls 3 and 4 are the first two questions.
    const posthog = fakePostHog((distinctId, call) => distinctId === STORE && call <= 4);
    vi.stubGlobal("fetch", posthog.fetch);
    const h = harness({ plans: {} });

    const result = await runPilot({ ids: IDS }, depsFor(h));

    expect(result.status).toBe("stopped");
    expect(result.exitCode).toBe(4);
    expect(h.draftCalls).toEqual(["Q-001", "Q-002"]);

    const log = readLog(h.files);
    expect(log.events.map((event) => event.question_id)).toEqual(["Q-001", "Q-002"]);
    expect(log.run.completed).toBe(false);
    expect(log.run.completed_at).toBeNull();
    expect(log.run.stopped_reason).toContain("no longer enabled");
    expect(log.run.questions).toBe(6);
    expect(h.files.get("reports/pilot-summary.md")).toContain("Incomplete run");

    const sent = posthog.calls
      .filter((call) => call.url.endsWith("/i/v1/analytics/events"))
      .flatMap((call) => call.body.batch as { event: string }[]);
    expect(sent.some((event) => event.event === PILOT_EVENTS.completed)).toBe(false);
  });
});

describe("serializeLog", () => {
  it("writes valid JSON with one event per line", async () => {
    const h = harness({ plans: {} });
    const result = await runPilot({ ids: ["Q-001", "Q-002"] }, h.deps);
    const text = h.files.get("logs/pilot-events.json") ?? "";
    expect(text.split("\n").filter((line) => line.includes('"question_id"'))).toHaveLength(2);
    expect(JSON.parse(text)).toEqual(JSON.parse(serializeLog(result.log!)));
  });
});

describe("the inbox cases the pilot replays", () => {
  it("are the 120 questions joined to their product", async () => {
    const cases = await loadStage2Cases();
    expect(cases).toHaveLength(120);
    expect(cases.slice(0, 6).map((testCase) => testCase.questionId)).toEqual(IDS);
  });
});
