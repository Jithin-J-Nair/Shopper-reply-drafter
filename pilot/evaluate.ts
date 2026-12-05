/**
 * The pilot's evaluation step.
 *
 * It is the Stage 2 judge, unchanged: the same rubric, the same product page
 * data, the same batched calls. The pilot only decides what to do with the
 * verdict: a reply that cannot be graded is recorded as a conservative FAIL
 * with the reason, so the totals always cover every question.
 */
import { judgeInputFor } from "@/scripts/stage2/grade";
import {
  judgeBatch,
  judgeDraft,
  readJudgeConfig,
  type JudgeBatchItem,
  type JudgeConfig,
  type NormalizedVerdict,
} from "@/scripts/stage2/judge";
import type { JudgeInput } from "@/scripts/stage2/rubric";
import type { Stage2Case } from "@/scripts/stage2/types";

export interface EvaluationInput {
  testCase: Stage2Case;
  /** The drafted reply, or `null` when the drafter produced none. */
  draft: string | null;
  /** Why the drafter produced no reply. */
  error?: string | null;
}

export type EvaluationOutcome =
  | { graded: true; verdict: NormalizedVerdict; judgeModel: string; judgeLatencyMs: number }
  | { graded: false; category: "judge_error" | "drafter_error"; reason: string };

/** The judge, behind an interface so the pilot can be tested without a model. */
export interface JudgeLike {
  batch(items: readonly JudgeBatchItem[]): Promise<{
    verdicts: Map<string, NormalizedVerdict>;
    model: string;
    latencyMs: number;
  }>;
  single(input: JudgeInput): Promise<{
    verdict: NormalizedVerdict;
    model: string;
    latencyMs: number;
  }>;
}

export function createJudge(config: JudgeConfig): JudgeLike {
  return {
    batch: (items) => judgeBatch(items, config),
    single: (input) => judgeDraft(input, config),
  };
}

export interface EvaluateOptions {
  judge?: JudgeLike;
  /** Used when `judge` is not given. */
  config?: JudgeConfig;
  /** Replies per judge call. 1 is one call per reply. */
  batchSize?: number;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Grades the replies of one chunk.
 *
 * One judge call grades the whole chunk. A reply the batch answer leaves out
 * is judged on its own. When the batch call fails, every reply in the chunk
 * is recorded as not graded, exactly as the Stage 2 pipeline does, so one bad
 * call cannot turn into a hundred.
 */
export async function evaluateChunk(
  items: readonly EvaluationInput[],
  options: EvaluateOptions = {},
): Promise<Map<string, EvaluationOutcome>> {
  const outcomes = new Map<string, EvaluationOutcome>();
  const withDraft = items.filter(
    (item): item is EvaluationInput & { draft: string } => item.draft !== null,
  );
  for (const item of items) {
    if (item.draft === null) {
      outcomes.set(item.testCase.questionId, {
        graded: false,
        category: "drafter_error",
        reason: item.error?.trim() || "The drafter returned no reply.",
      });
    }
  }
  if (withDraft.length === 0) return outcomes;

  const judge = options.judge ?? createJudge(options.config ?? readJudgeConfig());
  const inputs: JudgeBatchItem[] = await Promise.all(
    withDraft.map(async (item) => ({
      id: item.testCase.questionId,
      input: await judgeInputFor(item.testCase, item.draft),
    })),
  );

  let batchVerdicts = new Map<string, NormalizedVerdict>();
  let batchModel = "";
  let batchLatencyMs = 0;
  let batchError: string | null = null;
  try {
    const judged = await judge.batch(inputs);
    batchVerdicts = judged.verdicts;
    batchModel = judged.model;
    batchLatencyMs = judged.latencyMs;
  } catch (error) {
    batchError = message(error);
  }

  for (const { id, input } of inputs) {
    const verdict = batchVerdicts.get(id);
    if (verdict) {
      outcomes.set(id, {
        graded: true,
        verdict,
        judgeModel: batchModel,
        judgeLatencyMs: batchLatencyMs,
      });
      continue;
    }
    if (batchError !== null) {
      outcomes.set(id, {
        graded: false,
        category: "judge_error",
        reason: `Not graded: ${batchError}`,
      });
      continue;
    }
    try {
      const single = await judge.single(input);
      outcomes.set(id, {
        graded: true,
        verdict: single.verdict,
        judgeModel: single.model,
        judgeLatencyMs: single.latencyMs,
      });
    } catch (error) {
      outcomes.set(id, {
        graded: false,
        category: "judge_error",
        reason: `Not graded: ${message(error)}`,
      });
    }
  }

  return outcomes;
}
