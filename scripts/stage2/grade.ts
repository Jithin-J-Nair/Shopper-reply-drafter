/**
 * Grades one drafted reply with the judge and turns the answer into the
 * result promptfoo stores for the test.
 */
import { loadCatalog } from "@/lib/catalog/catalog-repository";
import { buildAliasIndex } from "@/lib/ingredients/alias-index";
import { retrieveEvidence } from "@/lib/retrieval/evidence";
import { detectProductMismatch } from "@/lib/retrieval/product-resolution";
import { buildDraftPrompt } from "@/lib/prompt/build-prompt";
import { loadStage2Cases } from "./dataset";
import { judgeDraft, readJudgeConfig, type NormalizedVerdict } from "./judge";
import type { DraftOutcome, PipelineCategory, Stage2Case, Stage2Verdict } from "./types";

/** The subset of promptfoo's `GradingResult` that this assertion returns. */
export interface PromptfooGradingResult {
  pass: boolean;
  score: number;
  reason: string;
  namedScores: Record<string, number>;
  metadata: Stage2Verdict;
}

/** The `{productData}` block the drafter was given for this question. */
export async function buildProductData(testCase: Stage2Case): Promise<string> {
  const catalog = await loadCatalog();
  const aliasIndex = buildAliasIndex(catalog);
  const { evidence } = retrieveEvidence(testCase.product, testCase.question, aliasIndex);
  return buildDraftPrompt({ product: testCase.product, question: testCase.question, evidence })
    .productData;
}

/**
 * Tells the judge that the wording names another product type. The inbox log
 * pairs questions with product ids independently, so 53 of the 120 questions
 * read as if they were about a different product. The question is still about
 * the product on the page.
 */
export function mismatchNote(
  testCase: Stage2Case,
  aliasIndex: ReturnType<typeof buildAliasIndex>,
): string | null {
  const mismatch = detectProductMismatch(testCase.question, testCase.product, aliasIndex);
  if (!mismatch) return null;
  return `The shopper's wording mentions ${mismatch.mentionedTypes.map((type) => `"${type}"`).join(", ")}, but the page data is for a ${testCase.product.productType} (${testCase.product.title}). The question is about the product on this page.`;
}

function toVerdict(
  outcome: DraftOutcome,
  verdict: NormalizedVerdict,
  model: string,
  latencyMs: number,
): Stage2Verdict {
  return {
    question_id: outcome.question_id,
    product_id: outcome.product_id,
    question: outcome.question,
    draft: outcome.draft,
    draft_status: outcome.status,
    draft_source: outcome.source,
    preflight_topic: outcome.preflight_topic,
    grounding_reason: outcome.grounding_reason,
    flagged_terms: outcome.flagged_terms,
    product_mismatch: outcome.product_mismatch,
    groundedness: verdict.groundedness,
    accuracy: verdict.accuracy,
    merchant_ready: verdict.merchant_ready,
    final_verdict: verdict.final_verdict,
    reason: verdict.reason,
    hallucination: verdict.hallucination,
    failure_category: verdict.failure_category,
    drafter_model: outcome.drafter_model,
    judge_final_verdict: verdict.judge_final_verdict,
    verdict_overridden: verdict.verdict_overridden,
    judge_model: model,
    judge_latency_ms: latencyMs,
    graded: true,
  };
}

/**
 * A reply that could not be graded. It is recorded as a FAIL so the totals
 * always cover every question, and the report lists it as ungraded.
 */
export function ungradedVerdict(
  outcome: DraftOutcome,
  category: PipelineCategory,
  reason: string,
): Stage2Verdict {
  return {
    question_id: outcome.question_id,
    product_id: outcome.product_id,
    question: outcome.question,
    draft: outcome.draft,
    draft_status: outcome.status,
    draft_source: outcome.source,
    preflight_topic: outcome.preflight_topic,
    grounding_reason: outcome.grounding_reason,
    flagged_terms: outcome.flagged_terms,
    product_mismatch: outcome.product_mismatch,
    groundedness: "FAIL",
    accuracy: "FAIL",
    merchant_ready: "FAIL",
    final_verdict: "FAIL",
    reason,
    hallucination: false,
    failure_category: category,
    drafter_model: outcome.drafter_model,
    judge_final_verdict: "FAIL",
    verdict_overridden: false,
    judge_model: null,
    judge_latency_ms: null,
    graded: false,
  };
}

function describeVerdict(verdict: Stage2Verdict): string {
  const criteria = `groundedness ${verdict.groundedness}, accuracy ${verdict.accuracy}, merchant_ready ${verdict.merchant_ready}`;
  const hallucination = verdict.hallucination ? ", hallucination" : "";
  const category = verdict.failure_category ? ` [${verdict.failure_category}]` : "";
  return `${verdict.final_verdict}${category} · ${criteria}${hallucination} · ${verdict.reason}`;
}

function toGradingResult(verdict: Stage2Verdict): PromptfooGradingResult {
  const bit = (value: "PASS" | "FAIL"): number => (value === "PASS" ? 1 : 0);
  return {
    pass: verdict.final_verdict === "PASS",
    score: bit(verdict.final_verdict),
    reason: describeVerdict(verdict),
    namedScores: {
      groundedness: bit(verdict.groundedness),
      accuracy: bit(verdict.accuracy),
      merchant_ready: bit(verdict.merchant_ready),
      hallucination: verdict.hallucination ? 1 : 0,
    },
    metadata: verdict,
  };
}

/**
 * The promptfoo assertion: judge the reply and return the grading result.
 * A judge failure becomes a failed, ungraded row rather than a crash, so one
 * bad judge call cannot lose the other 119 verdicts.
 */
export async function gradeOutcome(outcome: DraftOutcome): Promise<PromptfooGradingResult> {
  if (outcome.draft === null) {
    return toGradingResult(
      ungradedVerdict(outcome, "drafter_error", outcome.error ?? "The drafter returned no reply."),
    );
  }

  const testCase = (await loadStage2Cases()).find(
    (item) => item.questionId === outcome.question_id,
  );
  if (!testCase) {
    return toGradingResult(
      ungradedVerdict(outcome, "judge_error", `Unknown question id ${outcome.question_id}.`),
    );
  }

  try {
    const config = readJudgeConfig();
    const productData = await buildProductData(testCase);
    const judged = await judgeDraft(
      {
        productData,
        question: testCase.question,
        draft: outcome.draft,
        mismatchNote: mismatchNote(testCase, buildAliasIndex(await loadCatalog())),
      },
      config,
    );
    return toGradingResult(
      toVerdict(outcome, judged.verdict, judged.model, judged.latencyMs),
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return toGradingResult(ungradedVerdict(outcome, "judge_error", `Not graded: ${message}`));
  }
}
