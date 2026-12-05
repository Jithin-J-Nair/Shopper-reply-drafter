/**
 * Grades one drafted reply with the judge and turns the answer into the
 * result promptfoo stores for the test.
 *
 * One judge call per reply by default. When the judge model's request quota is
 * too small for that, STAGE2_JUDGE_BATCH_SIZE=N sends N consecutive replies in
 * one call; each reply is still judged against its own product data, and a
 * reply the batch answer leaves out is judged on its own.
 */
import { loadCatalog } from "@/lib/catalog/catalog-repository";
import { buildAliasIndex } from "@/lib/ingredients/alias-index";
import { retrieveEvidence } from "@/lib/retrieval/evidence";
import { detectProductMismatch } from "@/lib/retrieval/product-resolution";
import { buildDraftPrompt } from "@/lib/prompt/build-prompt";
import { loadStage2Cases } from "./dataset";
import { getDraftOutcome } from "./drafter";
import {
  judgeBatch,
  judgeDraft,
  readJudgeConfig,
  type JudgeBatchItem,
  type NormalizedVerdict,
} from "./judge";
import type { JudgeInput } from "./rubric";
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

/** The parts of the product page a note can name, and the words that name them. */
const PAGE_PART_WORDS = [
  ["size", "size"],
  ["price", "price"],
  ["ingredient", "ingredient list"],
  ["allergen", "allergen statement"],
  ["usage", "usage instructions"],
  ["description", "description"],
] as const;

/** The parts of the product page the reviewer's note names, in page order. */
export function pagePartsNamed(note: string | null | undefined): string[] {
  const text = (note ?? "").toLowerCase();
  return PAGE_PART_WORDS.filter(([word]) => text.includes(word)).map(([, part]) => part);
}

/**
 * What the judge is shown of the reviewer's `expected_answer_note`: the parts
 * of the page it names, with none of its claims.
 *
 * The notes were written against an older catalog snapshot, so a note's claim
 * that the page has a size, a price or a statement is often false for the page
 * the question is about. A judge shown the claim can repeat it as a page fact;
 * a judge shown only where to look has nothing to repeat.
 */
export function reviewerPointer(note: string | null | undefined): string | null {
  if (!note?.trim()) return null;
  const parts = pagePartsNamed(note);
  return parts.length > 0
    ? `The reviewer expected the answer in these parts of the page: ${parts.join(", ")}.`
    : "The reviewer did not name a part of the page for this question.";
}

interface JudgedReply {
  verdict: NormalizedVerdict;
  model: string;
  latencyMs: number;
  /** True when the judge's input carried the reviewer's pointer for the question. */
  reviewerNoteShown: boolean;
  /** The parts of the page that pointer named. */
  reviewerNoteParts: string[];
}

/** True when the judge's input carries a reviewer note for the question. */
function hasReviewerNote(input: JudgeInput): boolean {
  return Boolean(input.reviewerNote?.trim());
}

/** The page parts the judge's pointer named, as a plain array for the verdict. */
function partsOf(input: JudgeInput): string[] {
  return input.reviewerNoteParts ? [...input.reviewerNoteParts] : [];
}

type BatchEntry = { ok: true; value: JudgedReply } | { ok: false; error: string };

const batchResults = new Map<string, BatchEntry>();
let batchQueue: Promise<unknown> = Promise.resolve();

/** Test helper: forgets the verdicts a batched judge call produced. */
export function resetJudgeBatches(): void {
  batchResults.clear();
  batchQueue = Promise.resolve();
}

/** Replies per judge call. 1, the default, is one call per reply. */
export function readJudgeBatchSize(env: Record<string, string | undefined> = process.env): number {
  const raw = env.STAGE2_JUDGE_BATCH_SIZE?.trim();
  if (!raw) return 1;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 20) {
    throw new Error("STAGE2_JUDGE_BATCH_SIZE must be an integer from 1 to 20.");
  }
  return value;
}

function toVerdict(
  outcome: DraftOutcome,
  verdict: NormalizedVerdict,
  model: string,
  latencyMs: number,
  reviewerNoteShown: boolean,
  reviewerNoteParts: string[],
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
    reviewer_note_shown: reviewerNoteShown,
    reviewer_note_parts: reviewerNoteParts,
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

/** The cap on the judge's reasoning tokens per call, or 0 when none was set. */
export function readJudgeReasoningTokens(env: Record<string, string | undefined> = process.env): number {
  const value = Number(env.STAGE2_JUDGE_REASONING_TOKENS?.trim() || "0");
  return Number.isInteger(value) && value > 0 ? value : 0;
}

/** Everything the judge is given for one reply. */
export async function judgeInputFor(testCase: Stage2Case, draft: string): Promise<JudgeInput> {
  const [productData, catalog] = await Promise.all([buildProductData(testCase), loadCatalog()]);
  return {
    productData,
    question: testCase.question,
    draft,
    mismatchNote: mismatchNote(testCase, buildAliasIndex(catalog)),
    reviewerNote: reviewerPointer(testCase.expectedAnswerNote),
    reviewerNoteParts: pagePartsNamed(testCase.expectedAnswerNote),
  };
}

async function judgeOne(
  testCase: Stage2Case,
  draft: string,
  config: ReturnType<typeof readJudgeConfig>,
): Promise<JudgedReply> {
  const input = await judgeInputFor(testCase, draft);
  const judged = await judgeDraft(input, config);
  return {
    verdict: judged.verdict,
    model: judged.model,
    latencyMs: judged.latencyMs,
    reviewerNoteShown: hasReviewerNote(input),
    reviewerNoteParts: partsOf(input),
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Judges this reply and the next ones that are not judged yet in a single
 * call. Runs one batch at a time, so two tests of the same batch cannot each
 * pay for it.
 */
async function judgeNextBatch(
  testCase: Stage2Case,
  outcome: DraftOutcome,
  config: ReturnType<typeof readJudgeConfig>,
  batchSize: number,
): Promise<JudgedReply> {
  const own = batchResults.get(testCase.questionId);
  if (own) return unwrap(own);

  const cases = await loadStage2Cases();
  const start = cases.findIndex((item) => item.questionId === testCase.questionId);
  const members = cases
    .slice(start, start + batchSize)
    .filter((item) => !batchResults.has(item.questionId));

  const items: JudgeBatchItem[] = [];
  const byId = new Map<
    string,
    { testCase: Stage2Case; draft: string; reviewerNoteShown: boolean; reviewerNoteParts: string[] }
  >();
  for (const member of members) {
    const memberOutcome =
      member.questionId === outcome.question_id ? outcome : await getDraftOutcome(member);
    if (memberOutcome.draft === null) continue;
    const input = await judgeInputFor(member, memberOutcome.draft);
    items.push({ id: member.questionId, input });
    byId.set(member.questionId, {
      testCase: member,
      draft: memberOutcome.draft,
      reviewerNoteShown: hasReviewerNote(input),
      reviewerNoteParts: partsOf(input),
    });
  }

  try {
    const judged = await judgeBatch(items, config);
    for (const [id, verdict] of judged.verdicts) {
      batchResults.set(id, {
        ok: true,
        value: {
          verdict,
          model: judged.model,
          latencyMs: judged.latencyMs,
          reviewerNoteShown: byId.get(id)?.reviewerNoteShown ?? false,
          reviewerNoteParts: byId.get(id)?.reviewerNoteParts ?? [],
        },
      });
    }
  } catch (error) {
    // The whole batch failed. Record that for every member so the later tests
    // of the batch do not each ask the judge again.
    for (const item of items) {
      batchResults.set(item.id, { ok: false, error: errorMessage(error) });
    }
  }

  // Anything the batch answer left out is judged on its own.
  for (const item of items) {
    if (batchResults.has(item.id)) continue;
    const member = byId.get(item.id);
    if (!member) continue;
    try {
      batchResults.set(item.id, {
        ok: true,
        value: await judgeOne(member.testCase, member.draft, config),
      });
    } catch (error) {
      batchResults.set(item.id, { ok: false, error: errorMessage(error) });
    }
  }

  const result = batchResults.get(testCase.questionId);
  if (!result) throw new Error("The judge returned no verdict for this question.");
  return unwrap(result);
}

function unwrap(entry: BatchEntry): JudgedReply {
  if (entry.ok) return entry.value;
  throw new Error(entry.error);
}

function judgeWithBatch(
  testCase: Stage2Case,
  outcome: DraftOutcome,
  config: ReturnType<typeof readJudgeConfig>,
  batchSize: number,
): Promise<JudgedReply> {
  const own = batchResults.get(testCase.questionId);
  if (own) return Promise.resolve(unwrap(own));
  const run = batchQueue.then(() => judgeNextBatch(testCase, outcome, config, batchSize));
  batchQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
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
    const batchSize = readJudgeBatchSize();
    const judged =
      batchSize > 1
        ? await judgeWithBatch(testCase, outcome, config, batchSize)
        : await judgeOne(testCase, outcome.draft, config);
    return toGradingResult(
      toVerdict(
        outcome,
        judged.verdict,
        judged.model,
        judged.latencyMs,
        judged.reviewerNoteShown,
        judged.reviewerNoteParts,
      ),
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return toGradingResult(ungradedVerdict(outcome, "judge_error", `Not graded: ${message}`));
  }
}
