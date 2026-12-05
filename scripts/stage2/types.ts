/**
 * Shared types for the Stage 2 grading pipeline.
 *
 * Stage 2 answers one question about every reply the Stage 1 drafter produces:
 * could a merchant send it as it is? A second model judges each reply against
 * the product page data the drafter was given.
 */
import type { Product } from "@/types/product";
import type { QuestionCategory } from "@/types/inbox";

export type Verdict = "PASS" | "FAIL";

/** One inbox question joined to the product page it is about. */
export interface Stage2Case {
  questionId: string;
  productId: string;
  question: string;
  category: QuestionCategory;
  /**
   * Source label from the inbox log (`answerable_from_page`). It was written
   * against an older catalog snapshot, so it is only used for the cross-check
   * in the report and is never shown to the judge.
   */
  answerableFromPage: boolean;
  /**
   * Reviewer's note from the inbox log (`expected_answer_note`). It comes from
   * the same older snapshot, so the judge is told to use it only as a pointer:
   * the product page data wins when the two disagree.
   */
  expectedAnswerNote: string | null;
  product: Product;
}

/** Which part of the drafter produced the reply that is being graded. */
export type DraftSource =
  /** The model's reply passed the grounding check. */
  | "model"
  /** The model itself wrote the fallback sentence. */
  | "model_fallback"
  /** The pre-flight guard refused before any model call. */
  | "preflight"
  /** The grounding check replaced the model's draft with the fallback. */
  | "guard_replaced"
  /** No reply was produced. */
  | "error";

export interface DraftOutcome {
  question_id: string;
  product_id: string;
  question: string;
  draft: string | null;
  status: string;
  source: DraftSource;
  preflight_topic: string | null;
  grounding_reason: string | null;
  flagged_terms: string[];
  product_mismatch: string[] | null;
  drafter_model: string | null;
  latency_ms: number | null;
  error: string | null;
}

/** Failure categories the judge may return. */
export const JUDGE_CATEGORIES = [
  "hallucinated_ingredient",
  "unsupported_allergy_claim",
  "unsupported_free_from_claim",
  "hallucinated_certification",
  "hallucinated_shipping",
  "hallucinated_feature",
  "missing_answer",
  "poor_wording",
  "other",
] as const;

export type JudgeCategory = (typeof JUDGE_CATEGORIES)[number];

/** Categories the pipeline assigns when a reply could not be graded. */
export const PIPELINE_CATEGORIES = ["judge_error", "drafter_error"] as const;

export type PipelineCategory = (typeof PIPELINE_CATEGORIES)[number];

export type FailureCategory = JudgeCategory | PipelineCategory;

/**
 * The judge output. The first five fields are the format the brief requires;
 * `hallucination` and `failure_category` are added so the pipeline can enforce
 * the critical failure rule and count failure causes without parsing prose.
 */
export interface JudgeVerdict {
  groundedness: Verdict;
  accuracy: Verdict;
  merchant_ready: Verdict;
  final_verdict: Verdict;
  reason: string;
  hallucination: boolean;
  failure_category: JudgeCategory | null;
}

/** One graded reply: the judge output plus the context it was judged in. */
export interface Stage2Verdict extends Omit<JudgeVerdict, "failure_category"> {
  question_id: string;
  product_id: string;
  question: string;
  /** The inbox log's `question_category`. Filled in when the verdicts are completed against the inbox. */
  question_category?: QuestionCategory | null;
  draft: string | null;
  draft_status: string;
  draft_source: DraftSource;
  preflight_topic: string | null;
  grounding_reason: string | null;
  flagged_terms: string[];
  product_mismatch: string[] | null;
  /** A judge category, or a pipeline category when the reply could not be graded. */
  failure_category: FailureCategory | null;
  drafter_model: string | null;
  /** What the judge itself put in `final_verdict`, before the pipeline recomputed it. */
  judge_final_verdict: Verdict;
  /** True when the pipeline's verdict differs from the judge's own. */
  verdict_overridden: boolean;
  judge_model: string | null;
  judge_latency_ms: number | null;
  /** False when no judge verdict could be obtained; the row is then a conservative FAIL. */
  graded: boolean;
  /**
   * True when the judge was shown the reviewer's note for this question.
   * Absent on verdicts from before the note was added, so the report can say
   * what the judge saw for the run it is describing.
   */
  reviewer_note_shown?: boolean;
  /**
   * The parts of the product page the judge was pointed at for this question,
   * for example `["size", "price"]`. Present when the judge was shown the
   * reviewer's pointer instead of the note's text.
   */
  reviewer_note_parts?: string[];
}
