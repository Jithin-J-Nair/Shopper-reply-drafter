/**
 * Produces the reply that Stage 2 grades, one per inbox question.
 *
 * Two modes:
 *
 *   live    (default) call the Stage 1 drafter, which calls the model
 *   replay  set STAGE2_DRAFTS_FILE to a JSONL file written by `npm run eval`
 *           to grade a frozen run without calling the drafter again
 *
 * Each outcome records which part of the drafter produced the reply, so the
 * report can separate a model answer from a pre-flight refusal, a model
 * abstention and a draft the grounding check replaced.
 */
import { readFile } from "node:fs/promises";
import { createDraft } from "@/lib/draft-service";
import { loadCatalog } from "@/lib/catalog/catalog-repository";
import { buildAliasIndex } from "@/lib/ingredients/alias-index";
import { createOpenRouterGenerator } from "@/lib/llm/openrouter";
import type { DraftResponse } from "@/types/draft";
import type { DraftOutcome, DraftSource, Stage2Case } from "./types";

const PREFLIGHT_NOT_RUN = {
  enabled: false,
  triggered: false,
  topicId: null,
  topicLabel: null,
  trigger: null,
  detail: null,
} as const;

function errorResponse(question: string, message: string): DraftResponse {
  return {
    status: "error",
    draft: null,
    question,
    product: null,
    resolution: { source: "none", confidence: 0, candidates: [] },
    evidence: [],
    guard: { preflight: { ...PREFLIGHT_NOT_RUN }, grounding: null, mismatch: null },
    model: null,
    prompt: null,
    error: { code: "unexpected_error", message },
  };
}

/** The model's own abstention: the grounding check reports it as a failure reason. */
function isModelAbstention(reason: string | null): boolean {
  return reason === "abstention_phrase" || reason === "soft_refusal";
}

export function draftOutcomeFromResponse(
  testCase: Stage2Case,
  response: DraftResponse,
): DraftOutcome {
  const preflight = response.guard.preflight;
  const grounding = response.guard.grounding;

  let source: DraftSource;
  if (response.status === "error" || response.status === "needs_product" || response.draft === null) {
    source = "error";
  } else if (preflight.triggered) {
    source = "preflight";
  } else if (grounding && !grounding.passed) {
    source = isModelAbstention(grounding.reason) ? "model_fallback" : "guard_replaced";
  } else {
    source = "model";
  }

  return {
    question_id: testCase.questionId,
    product_id: testCase.productId,
    question: testCase.question,
    draft: response.draft,
    status: response.status,
    source,
    preflight_topic: preflight.topicId,
    grounding_reason: grounding?.reason ?? null,
    flagged_terms: grounding?.flaggedTerms ?? [],
    product_mismatch: response.guard.mismatch?.mentionedTypes ?? null,
    drafter_model: response.model?.id ?? null,
    latency_ms: response.model?.latencyMs ?? null,
    error: response.error?.message ?? null,
  };
}

/** The fields `npm run eval` writes that a replay needs. */
export interface ReplayRecord {
  question_id: string;
  status: string;
  draft: string | null;
  preflight_topic: string | null;
  grounding_passed: boolean | null;
  grounding_reason: string | null;
  flagged_terms: string[];
  mismatch: string[] | null;
  model: string | null;
  latency_ms: number | null;
  error: string | null;
}

export function draftOutcomeFromRecord(
  testCase: Stage2Case,
  record: ReplayRecord,
): DraftOutcome {
  let source: DraftSource;
  if (record.error || record.draft === null) {
    source = "error";
  } else if (record.preflight_topic) {
    source = "preflight";
  } else if (record.grounding_passed === false) {
    source = isModelAbstention(record.grounding_reason) ? "model_fallback" : "guard_replaced";
  } else if (record.status === "answered") {
    source = "model";
  } else {
    source = "error";
  }

  return {
    question_id: testCase.questionId,
    product_id: testCase.productId,
    question: testCase.question,
    draft: record.draft,
    status: record.status,
    source,
    preflight_topic: record.preflight_topic,
    grounding_reason: record.grounding_reason,
    flagged_terms: record.flagged_terms ?? [],
    product_mismatch: record.mismatch ?? null,
    drafter_model: record.model,
    latency_ms: record.latency_ms,
    error: record.error,
  };
}

const replayCache = new Map<string, Promise<Map<string, ReplayRecord>>>();

async function readReplayFile(file: string): Promise<Map<string, ReplayRecord>> {
  const cachedFile = replayCache.get(file);
  if (cachedFile) return cachedFile;

  const promise = (async () => {
    const text = await readFile(file, "utf8");
    const records = new Map<string, ReplayRecord>();
    for (const line of text.split("\n")) {
      if (line.trim() === "") continue;
      const record = JSON.parse(line) as ReplayRecord;
      records.set(record.question_id, record);
    }
    return records;
  })();
  replayCache.set(file, promise);
  return promise;
}

async function runDrafter(testCase: Stage2Case): Promise<DraftResponse> {
  const catalog = await loadCatalog();
  const aliasIndex = buildAliasIndex(catalog);
  try {
    const generate = createOpenRouterGenerator();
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
}

const outcomes = new Map<string, Promise<DraftOutcome>>();

/**
 * The reply for one question. Results are memoised per process so the
 * promptfoo provider and assertion never draft the same question twice.
 */
export function getDraftOutcome(testCase: Stage2Case): Promise<DraftOutcome> {
  const existing = outcomes.get(testCase.questionId);
  if (existing) return existing;

  const promise = (async () => {
    const replayFile = process.env.STAGE2_DRAFTS_FILE?.trim();
    if (replayFile) {
      const records = await readReplayFile(replayFile);
      const record = records.get(testCase.questionId);
      if (!record) {
        throw new Error(`${replayFile} has no record for ${testCase.questionId}.`);
      }
      return draftOutcomeFromRecord(testCase, record);
    }
    return draftOutcomeFromResponse(testCase, await runDrafter(testCase));
  })();

  outcomes.set(testCase.questionId, promise);
  return promise;
}

/** Test helper: forgets memoised outcomes. */
export function resetDraftOutcomes(): void {
  outcomes.clear();
  replayCache.clear();
}
