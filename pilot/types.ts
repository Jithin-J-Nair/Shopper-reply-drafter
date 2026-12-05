/**
 * Types for the reply drafter pilot: one record per replayed question, the
 * run they belong to, and the log file that holds both.
 */
import type { DraftSource, FailureCategory } from "@/scripts/stage2/types";
import type { QuestionCategory } from "@/types/inbox";

export type PilotVerdict = "PASS" | "FAIL";

/** One replayed question: the reply, the evaluation and where it was sent. */
export interface PilotEventRecord {
  /** When the record was written, RFC 3339. */
  timestamp: string;
  question_id: string;
  product_id: string;
  shopper_question: string;
  /** The reply the drafter produced, or `null` when it produced none. */
  generated_reply: string | null;
  groundedness_result: PilotVerdict;
  accuracy_result: PilotVerdict;
  merchant_ready_result: PilotVerdict;
  final_verdict: PilotVerdict;
  /** True when the judge found a fact the product page does not contain. */
  hallucination: boolean;
  /** Why the reply failed, or `null` when it passed. */
  failure_reason: FailureCategory | null;
  /** The judge's one-sentence reason, or why the reply could not be graded. */
  judge_reason: string;
  /** False when no judge verdict could be obtained; the row is a conservative FAIL. */
  graded: boolean;
  /** Which part of the drafter produced the reply. */
  draft_source: DraftSource;
  draft_status: string;
  preflight_topic: string | null;
  grounding_reason: string | null;
  flagged_terms: string[];
  question_category: QuestionCategory;
  drafter_model: string | null;
  judge_model: string | null;
  latency_ms: number | null;
  store_id: string;
  flag_key: string;
  pilot_run_id: string;
  /** The PostHog events sent for this question and whether PostHog stored them. */
  posthog_events: { event: string; delivered: boolean }[];
}

export interface PilotFlagEvidence {
  key: string;
  enabled_for_store: boolean;
  store_reason: string;
  canary_store_id: string;
  enabled_for_canary: boolean;
  canary_reason: string;
  /** The flag PostHog reported, when the personal API key could read it. */
  definition: { id: number; version: number | null; active: boolean; filters: unknown } | null;
}

export interface PilotTotals {
  drafts_generated: number;
  passed: number;
  failed: number;
  /** Passed as a share of the questions, 0-100 with one decimal. */
  send_ready_pct: number;
  hallucinations: number;
  ungraded: number;
}

export interface PilotPostHogSummary {
  events_sent: number;
  events_delivered: number;
  by_event: { event: string; sent: number; delivered: number }[];
  /** The first failures, so a delivery problem is visible in the log. */
  failed: { event: string; detail: string | null }[];
}

export interface PilotRunMeta {
  run_id: string;
  started_at: string;
  completed_at: string | null;
  /** False when the run stopped before every selected question was replayed. */
  completed: boolean;
  stopped_reason: string | null;
  store_id: string;
  flag: PilotFlagEvidence;
  /** Questions selected for the run. */
  questions: number;
  drafter_model: string;
  judge: {
    model: string | null;
    batch_size: number;
    reasoning_tokens: number;
  };
  totals: PilotTotals;
  posthog: PilotPostHogSummary;
}

/** The contents of `logs/pilot-events.json`. */
export interface PilotLog {
  run: PilotRunMeta;
  events: PilotEventRecord[];
}
