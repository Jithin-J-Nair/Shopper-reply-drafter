/**
 * Turns the promptfoo results into the Stage 2 numbers and the markdown report.
 *
 * Everything here is pure: the same verdicts always produce the same report,
 * so the report can be regenerated from `evals/stage2/verdicts.jsonl`.
 */
import {
  JUDGE_CATEGORIES,
  PIPELINE_CATEGORIES,
  type DraftSource,
  type FailureCategory,
  type Stage2Case,
  type Stage2Verdict,
  type Verdict,
} from "./types";
import {
  UNANSWERABLE_DEFERRAL,
  UNANSWERABLE_OPENING,
  UNANSWERABLE_REPLY,
} from "@/lib/prompt/template";

/**
 * Launch threshold for this stage: at least this share of the replies must be
 * send-ready, which is 72 of 120.
 */
export const PASS_BAR = 0.6;

/**
 * Made-up facts the bar tolerates, as a share of the graded replies. The bar
 * for this stage is zero: one invented ingredient, certification, allergen
 * statement, shipping detail or product feature is a miss.
 */
export const ALLOWED_HALLUCINATION_RATE = 0;

export type Recommendation = "PASS TO PILOT" | "DO NOT ADVANCE";

export const CATEGORY_LABELS: Record<FailureCategory, string> = {
  hallucinated_ingredient: "Hallucinated ingredient",
  unsupported_allergy_claim: "Unsupported allergy claim",
  unsupported_free_from_claim: "Unsupported free-from claim",
  hallucinated_certification: "Hallucinated certification",
  hallucinated_shipping: "Hallucinated shipping or returns detail",
  hallucinated_feature: "Hallucinated product feature",
  missing_answer: "Missing answer when the page has it",
  poor_wording: "Poor merchant wording",
  other: "Other",
  judge_error: "Not graded (judge error)",
  drafter_error: "No reply produced (drafter error)",
};

export const SOURCE_LABELS: Record<DraftSource, string> = {
  model: "Model reply that passed the grounding check",
  model_fallback: "Model wrote the no-answer reply",
  preflight: "Pre-flight guard refusal",
  guard_replaced: "Draft replaced by the grounding check",
  error: "No reply",
};

const CRITERIA = ["groundedness", "accuracy", "merchant_ready"] as const;
export type Criterion = (typeof CRITERIA)[number];

export interface CriterionSummary {
  pass: number;
  fail: number;
}

export interface CategoryCount {
  category: FailureCategory;
  label: string;
  count: number;
  /** Share of all failures, 0-100 with one decimal. */
  shareOfFailures: number;
  /** How many of these replies came from each part of the drafter. */
  bySource: { source: DraftSource; label: string; count: number }[];
}

export interface GroupSummary {
  key: string;
  label: string;
  total: number;
  passed: number;
  failed: number;
}

export interface Summary {
  total: number;
  passed: number;
  failed: number;
  sendReadyPct: number;
  failureRatePct: number;
  criteria: Record<Criterion, CriterionSummary>;
  hallucinations: number;
  hallucinationPct: number;
  categories: CategoryCount[];
  commonCauses: CategoryCount[];
  bySource: GroupSummary[];
  byQuestionCategory: GroupSummary[];
  overrides: number;
  ungraded: number;
  judgeErrors: number;
  drafterErrors: number;
  productMismatches: number;
  labelCrossCheck: {
    answerable: GroupSummary;
    unanswerable: GroupSummary;
  };
  passBar: number;
  passBarCount: number;
  meetsBar: boolean;
  allowedHallucinationRate: number;
  allowedHallucinations: number;
  hallucinationsExceedAllowance: boolean;
  recommendation: Recommendation;
  recommendationReasons: string[];
}

function percent(part: number, whole: number): number {
  if (whole === 0) return 0;
  return Math.round((part / whole) * 1000) / 10;
}

function criterionSummary(
  verdicts: readonly Stage2Verdict[],
  criterion: Criterion,
): CriterionSummary {
  const pass = verdicts.filter((verdict) => verdict[criterion] === "PASS").length;
  return { pass, fail: verdicts.length - pass };
}

function groupSummary(
  verdicts: readonly Stage2Verdict[],
  keyOf: (verdict: Stage2Verdict) => string,
  labelOf: (key: string) => string,
  order: readonly string[],
): GroupSummary[] {
  const groups = new Map<string, GroupSummary>();
  for (const key of order) groups.set(key, { key, label: labelOf(key), total: 0, passed: 0, failed: 0 });
  for (const verdict of verdicts) {
    const key = keyOf(verdict);
    const group = groups.get(key) ?? { key, label: labelOf(key), total: 0, passed: 0, failed: 0 };
    group.total += 1;
    if (verdict.final_verdict === "PASS") group.passed += 1;
    else group.failed += 1;
    groups.set(key, group);
  }
  return [...groups.values()].filter((group) => group.total > 0);
}

function countCategories(verdicts: readonly Stage2Verdict[]): CategoryCount[] {
  const failures = verdicts.filter((verdict) => verdict.final_verdict === "FAIL");
  const order: FailureCategory[] = [...JUDGE_CATEGORIES, ...PIPELINE_CATEGORIES];
  const counts = new Map<FailureCategory, Stage2Verdict[]>();
  for (const category of order) counts.set(category, []);
  for (const verdict of failures) {
    const category = verdict.failure_category ?? "other";
    counts.get(category)?.push(verdict);
  }

  return [...counts.entries()]
    .filter(([, items]) => items.length > 0)
    .map(([category, items]) => ({
      category,
      label: CATEGORY_LABELS[category],
      count: items.length,
      shareOfFailures: percent(items.length, failures.length),
      bySource: groupSummary(
        items,
        (verdict) => verdict.draft_source,
        (key) => SOURCE_LABELS[key as DraftSource],
        Object.keys(SOURCE_LABELS) as DraftSource[],
      ).map((group) => ({ source: group.key as DraftSource, label: group.label, count: group.total })),
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

export function summarize(
  verdicts: readonly Stage2Verdict[],
  cases: readonly Stage2Case[],
): Summary {
  const total = verdicts.length;
  const passed = verdicts.filter((verdict) => verdict.final_verdict === "PASS").length;
  const failed = total - passed;
  const hallucinations = verdicts.filter((verdict) => verdict.hallucination).length;
  const categories = countCategories(verdicts);
  const ungraded = verdicts.filter((verdict) => !verdict.graded).length;
  const judgeErrors = verdicts.filter((verdict) => verdict.failure_category === "judge_error").length;
  const drafterErrors = verdicts.filter((verdict) => verdict.failure_category === "drafter_error").length;

  const passBarCount = Math.ceil(PASS_BAR * total);
  const meetsBar = total > 0 && passed >= passBarCount;
  const allowedHallucinations = Math.floor(ALLOWED_HALLUCINATION_RATE * total);
  const hallucinationsExceedAllowance = hallucinations > allowedHallucinations;

  const byId = new Map(cases.map((testCase) => [testCase.questionId, testCase]));
  const labelGroup = (label: boolean): GroupSummary => {
    const group = verdicts.filter(
      (verdict) => byId.get(verdict.question_id)?.answerableFromPage === label,
    );
    return {
      key: String(label),
      label: label ? "answerable_from_page = true" : "answerable_from_page = false",
      total: group.length,
      passed: group.filter((verdict) => verdict.final_verdict === "PASS").length,
      failed: group.filter((verdict) => verdict.final_verdict === "FAIL").length,
    };
  };

  const sendReadyPct = percent(passed, total);
  const recommendationReasons: string[] = [];
  let recommendation: Recommendation;

  if (total === 0 || ungraded > 0) {
    recommendation = "DO NOT ADVANCE";
    recommendationReasons.push(
      `${ungraded} of ${total} replies could not be graded, so the send-ready percentage is not a complete measurement.`,
    );
  } else if (hallucinationsExceedAllowance) {
    recommendation = "DO NOT ADVANCE";
    recommendationReasons.push(
      allowedHallucinations === 0
        ? `${hallucinations} of ${total} replies make up a fact the product page does not contain (${percent(hallucinations, total)}%). The bar for this stage allows none.`
        : `${hallucinations} of ${total} replies make up a fact the product page does not contain (${percent(hallucinations, total)}%), more than the ${allowedHallucinations} the bar allows.`,
    );
  } else if (meetsBar) {
    recommendation = "PASS TO PILOT";
    recommendationReasons.push(
      `Send-ready is ${passed} of ${total} replies (${sendReadyPct}%), which meets the ${PASS_BAR * 100}% bar of ${passBarCount} replies.`,
    );
  } else {
    recommendation = "DO NOT ADVANCE";
    const missing = passBarCount - passed;
    recommendationReasons.push(
      `Send-ready is ${passed} of ${total} replies (${sendReadyPct}%), below the ${PASS_BAR * 100}% bar of ${passBarCount} replies; ${missing} more ${missing === 1 ? "reply" : "replies"} would have to pass.`,
    );
  }

  const top = categories[0];
  if (top) {
    recommendationReasons.push(
      `The largest failure cause is "${top.label}" with ${top.count} of ${failed} failures (${top.shareOfFailures}%).`,
    );
  }

  return {
    total,
    passed,
    failed,
    sendReadyPct,
    failureRatePct: percent(failed, total),
    criteria: {
      groundedness: criterionSummary(verdicts, "groundedness"),
      accuracy: criterionSummary(verdicts, "accuracy"),
      merchant_ready: criterionSummary(verdicts, "merchant_ready"),
    },
    hallucinations,
    hallucinationPct: percent(hallucinations, total),
    categories,
    commonCauses: categories.slice(0, 3),
    bySource: groupSummary(
      verdicts,
      (verdict) => verdict.draft_source,
      (key) => SOURCE_LABELS[key as DraftSource],
      Object.keys(SOURCE_LABELS) as DraftSource[],
    ),
    byQuestionCategory: groupSummary(
      verdicts,
      (verdict) => byId.get(verdict.question_id)?.category ?? "unknown",
      (key) => key,
      ["allergen", "ingredient", "usage", "size_price", "other", "unknown"],
    ),
    overrides: verdicts.filter((verdict) => verdict.verdict_overridden).length,
    ungraded,
    judgeErrors,
    drafterErrors,
    productMismatches: verdicts.filter(
      (verdict) => verdict.product_mismatch && verdict.product_mismatch.length > 0,
    ).length,
    labelCrossCheck: { answerable: labelGroup(true), unanswerable: labelGroup(false) },
    passBar: PASS_BAR,
    passBarCount,
    meetsBar,
    allowedHallucinationRate: ALLOWED_HALLUCINATION_RATE,
    allowedHallucinations,
    hallucinationsExceedAllowance,
    recommendation,
    recommendationReasons,
  };
}

// ---------------------------------------------------------------------------
// Reading promptfoo's results
// ---------------------------------------------------------------------------

interface PromptfooRow {
  testCase?: { vars?: Record<string, unknown> } | null;
  vars?: Record<string, unknown>;
  response?: { output?: unknown; metadata?: unknown; error?: string } | null;
  error?: string | null;
  gradingResult?: {
    pass?: boolean;
    reason?: string;
    metadata?: unknown;
    componentResults?: ({ metadata?: unknown } | null)[] | null;
  } | null;
  success?: boolean;
}

export interface PromptfooSummary {
  rows: number;
  successes: number;
  failures: number;
  errors: number;
}

function isVerdictRecord(value: unknown): value is Stage2Verdict {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.question_id === "string" &&
    (record.final_verdict === "PASS" || record.final_verdict === "FAIL") &&
    typeof record.graded === "boolean"
  );
}

function missingVerdict(questionId: string, reason: string): Stage2Verdict {
  return {
    question_id: questionId,
    product_id: "",
    question: "",
    draft: null,
    draft_status: "error",
    draft_source: "error",
    preflight_topic: null,
    grounding_reason: null,
    flagged_terms: [],
    product_mismatch: null,
    groundedness: "FAIL",
    accuracy: "FAIL",
    merchant_ready: "FAIL",
    final_verdict: "FAIL",
    reason,
    hallucination: false,
    failure_category: "drafter_error",
    drafter_model: null,
    judge_final_verdict: "FAIL",
    verdict_overridden: false,
    judge_model: null,
    judge_latency_ms: null,
    graded: false,
  };
}

/**
 * Finds the verdict the judge assertion stored. promptfoo keeps the assertion's
 * metadata on the component result and copies it to the top level only for
 * some outcomes, so both places are checked.
 */
function findVerdict(gradingResult: PromptfooRow["gradingResult"]): Stage2Verdict | null {
  if (!gradingResult) return null;
  if (isVerdictRecord(gradingResult.metadata)) return gradingResult.metadata;
  for (const component of gradingResult.componentResults ?? []) {
    if (isVerdictRecord(component?.metadata)) return component.metadata;
  }
  return null;
}

/**
 * Reads the verdicts the judge assertion stored in promptfoo's results file.
 * A row without a verdict (the provider failed, or the assertion returned
 * none) becomes an ungraded FAIL so no question is silently dropped.
 */
export function extractVerdicts(resultsFile: unknown): {
  verdicts: Stage2Verdict[];
  promptfoo: PromptfooSummary;
} {
  const root = resultsFile as { results?: { results?: unknown } } | null;
  const rows: PromptfooRow[] = Array.isArray(root?.results?.results)
    ? (root.results.results as PromptfooRow[])
    : [];

  const verdicts: Stage2Verdict[] = [];
  let successes = 0;
  let failures = 0;
  let errors = 0;

  for (const row of rows) {
    const vars = row.testCase?.vars ?? row.vars ?? {};
    const questionId = typeof vars.question_id === "string" ? vars.question_id : null;
    if (row.success === true) successes += 1;
    else if (row.response?.error || row.error) errors += 1;
    else failures += 1;

    if (!questionId) continue;
    const verdict = findVerdict(row.gradingResult);
    if (verdict) {
      verdicts.push(verdict);
      continue;
    }

    const draft = typeof row.response?.output === "string" ? row.response.output : null;
    const reason =
      row.response?.error ??
      row.error ??
      row.gradingResult?.reason ??
      "promptfoo produced no verdict for this question.";
    verdicts.push({
      ...missingVerdict(questionId, reason),
      product_id: typeof vars.product_id === "string" ? vars.product_id : "",
      question: typeof vars.question_text === "string" ? vars.question_text : "",
      draft,
      failure_category: row.response?.error || row.error ? "drafter_error" : "judge_error",
    });
  }

  return { verdicts, promptfoo: { rows: rows.length, successes, failures, errors } };
}

/**
 * One verdict per case, in inbox order, with a placeholder for any case
 * promptfoo missed. Every row carries the inbox question's category, so the
 * per-question table can show it.
 */
export function completeVerdicts(
  verdicts: readonly Stage2Verdict[],
  cases: readonly Stage2Case[],
): Stage2Verdict[] {
  const byId = new Map<string, Stage2Verdict>();
  for (const verdict of verdicts) {
    if (!byId.has(verdict.question_id)) byId.set(verdict.question_id, verdict);
  }
  return cases.map((testCase) => {
    const verdict =
      byId.get(testCase.questionId) ??
      missingVerdict(testCase.questionId, "promptfoo produced no result for this question.");
    return { ...verdict, question_category: verdict.question_category ?? testCase.category };
  });
}

// ---------------------------------------------------------------------------
// Markdown
// ---------------------------------------------------------------------------

function cell(text: string, maxLength = 0): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const clipped =
    maxLength > 0 && flat.length > maxLength ? `${flat.slice(0, maxLength - 1)}…` : flat;
  return clipped.replace(/\|/g, "\\|");
}

function table(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  const lines = [
    `| ${headers.join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.join(" | ")} |`),
  ];
  return lines.join("\n");
}

function quote(text: string, maxLength: number): string {
  return `"${cell(text, maxLength)}"`;
}

export interface ReportMeta {
  generatedAt: string;
  drafterModel: string;
  judgeModel: string;
  /** "live" when the drafter was called in this run, "replay" when a frozen run was graded. */
  mode: "live" | "replay";
  replayFile: string | null;
  /** How a replay file differs from a live drafting run, when it does. */
  replayNote?: string | null;
  promptfooVersion: string | null;
  /** Replies per judge call; 1 means one call per reply. */
  judgeBatchSize?: number;
  /** Cap on the judge's reasoning tokens per call, when one was set. */
  judgeReasoningTokens?: number;
}

const MAX_EXAMPLES_PER_CATEGORY = 3;

/** Words the rubric lists as not shopper-facing, apart from the approved sentence. */
const INTERNAL_TERMS = [
  "catalog",
  "product data",
  "page data",
  "retrieval notes",
  "knowledge base",
] as const;

/** Rows of the no-deferral table in the report. */
const MAX_DEFERRAL_ROWS = 25;

/** Compact source labels for the per-question table. */
const SOURCE_SHORT_LABELS: Record<DraftSource, string> = {
  model: "model reply",
  model_fallback: "model no-answer",
  preflight: "pre-flight refusal",
  guard_replaced: "guard replaced",
  error: "no reply",
};

/**
 * Characters of the draft and of the judge's reason kept in the per-question
 * table. The draft limit is long enough for the approved no-answer reply, so
 * the most common reply is shown in full.
 */
const MAX_DRAFT_CELL = 120;
const MAX_REASON_CELL = 160;

const PER_QUESTION_HEADERS = [
  "question_id",
  "product_id",
  "question_category",
  "Reply from",
  "Draft",
  "Verdict",
  "Groundedness",
  "Accuracy",
  "Merchant-ready",
  "Made-up fact",
  "Failure cause",
  "Judge's reason",
] as const;

/** One table row for one graded reply. The caller guarantees one row per question_id. */
function questionRow(verdict: Stage2Verdict): string[] {
  return [
    verdict.question_id,
    verdict.product_id || "—",
    verdict.question_category ?? "—",
    SOURCE_SHORT_LABELS[verdict.draft_source],
    verdict.draft === null ? "_no reply_" : cell(verdict.draft, MAX_DRAFT_CELL),
    verdict.final_verdict,
    verdict.groundedness,
    verdict.accuracy,
    verdict.merchant_ready,
    verdict.hallucination ? "yes" : "no",
    verdict.final_verdict === "PASS" ? "—" : CATEGORY_LABELS[verdict.failure_category ?? "other"],
    cell(verdict.reason, MAX_REASON_CELL),
  ];
}

export interface DeferralFinding {
  question_id: string;
  verdict: Verdict;
  category: FailureCategory | null;
}

/**
 * Replies that say the information is not in the product details but do not
 * hand the question to the merchant. The rubric fails them for wording, so a
 * reply the judge passed is a place where the judge did not apply its own rule.
 */
export function findMissingDeferral(verdicts: readonly Stage2Verdict[]): DeferralFinding[] {
  const opening = UNANSWERABLE_OPENING.toLowerCase();
  const deferral = UNANSWERABLE_DEFERRAL.toLowerCase();
  return verdicts
    .filter((verdict) => {
      const draft = verdict.draft?.toLowerCase() ?? "";
      return draft.includes(opening) && !draft.includes(deferral);
    })
    .map((verdict) => ({
      question_id: verdict.question_id,
      verdict: verdict.final_verdict,
      category: verdict.failure_category,
    }));
}

export interface WordingFinding {
  question_id: string;
  term: string;
  verdict: Verdict;
  category: FailureCategory | null;
}

/**
 * Replies that contain one of those words. The rubric fails them for wording,
 * so a reply the judge passed is a place where the judge did not apply its
 * own rule.
 */
export function findInternalWording(verdicts: readonly Stage2Verdict[]): WordingFinding[] {
  const findings: WordingFinding[] = [];
  for (const verdict of verdicts) {
    const draft = verdict.draft?.toLowerCase() ?? "";
    const term = INTERNAL_TERMS.find((candidate) => draft.includes(candidate));
    if (!term) continue;
    findings.push({
      question_id: verdict.question_id,
      term,
      verdict: verdict.final_verdict,
      category: verdict.failure_category,
    });
  }
  return findings;
}

export function renderReport(
  summary: Summary,
  verdicts: readonly Stage2Verdict[],
  meta: ReportMeta,
): string {
  const lines: string[] = [];
  const push = (...parts: string[]): void => {
    lines.push(...parts);
  };

  // Replies the judge passed although they leave out the hand-off to the
  // merchant. The rubric fails those, so they are reported next to the headline
  // numbers as well as in their own section.
  const noDeferral = findMissingDeferral(verdicts);
  const passedWithoutDeferral = noDeferral.filter((finding) => finding.verdict === "PASS").length;
  const sendReadyWithRule = summary.passed - passedWithoutDeferral;
  // Whether the judge was shown the reviewer's note. Verdicts from before the
  // note was added do not say, so the Method describes the older inputs.
  const notesShown = verdicts.some((verdict) => verdict.reviewer_note_shown === true);
  const notesShownCount = verdicts.filter((verdict) => verdict.reviewer_note_shown === true).length;
  // Whether the judge was shown the reviewer's pointer (the parts of the page
  // the note names) instead of the note's text.
  const partsShown = verdicts.some((verdict) => Array.isArray(verdict.reviewer_note_parts));
  const noteNoun = partsShown ? "pointer" : "note";
  const noteSentence =
    notesShownCount === verdicts.length
      ? `The judge was shown the reviewer's ${noteNoun} for every reply.`
      : notesShownCount === 0
        ? `The judge was not shown the reviewer's ${noteNoun} in this run.`
        : `The judge was shown the reviewer's ${noteNoun} for ${notesShownCount} of the ${verdicts.length} replies.`;

  // The per-question table promises one row per question_id, so two rows for
  // one id must not reach the report.
  const questionIds = verdicts.map((verdict) => verdict.question_id);
  const distinctQuestionIds = new Set(questionIds).size;
  if (distinctQuestionIds !== questionIds.length) {
    throw new Error(
      `The per-question table needs one row per question_id: ${questionIds.length} rows cover ${distinctQuestionIds} ids.`,
    );
  }

  push(
    "**Stage 2: draft grading report**",
    "",
    `Generated ${meta.generatedAt} by \`npm run eval:stage2\`. Drafter model \`${meta.drafterModel}\`; judge model \`${meta.judgeModel}\`.`,
    "",
    "# Executive Summary",
    "",
    table(
      ["Measure", "Value"],
      [
        ["Total Replies Evaluated", String(summary.total)],
        ["Total Passed", String(summary.passed)],
        ["Total Failed", String(summary.failed)],
        ["Send Ready %", `${summary.sendReadyPct}%`],
        ["Hallucination Count", String(summary.hallucinations)],
      ],
    ),
    "",
    `**Recommendation: ${summary.recommendation}**`,
    "",
    ...summary.recommendationReasons.map((reason) => `- ${reason}`),
    "",
    ...(passedWithoutDeferral > 0
      ? [
          `> **Rule check:** ${passedWithoutDeferral} of the ${summary.passed} passed ${summary.passed === 1 ? "reply" : "replies"} ${passedWithoutDeferral === 1 ? "does" : "do"} not hand the question to the merchant. With that rule applied, send-ready is ${sendReadyWithRule} of ${summary.total} (${percent(sendReadyWithRule, summary.total)}%). See No-Answer Replies.`,
          "",
        ]
      : []),
    "## Pass Bar",
    "",
    `The launch threshold for this stage is **${summary.passBar * 100}% send-ready** and **no made-up facts**: at least ${summary.passBarCount} of the ${summary.total} replies must be send-ready, and no reply may invent an ingredient, a certification, allergen information, a shipping or returns detail, or a product feature. It is a policy choice, not a measurement: a pilot puts these replies in front of real shoppers, and the drafter only saves the merchant time if most replies can be sent unchanged, so at ${summary.passBar * 100}% a merchant edits at most ${Math.round((1 - summary.passBar) * 10)} replies in ten. One invented fact is a miss, so a single hallucination is a DO NOT ADVANCE whatever the send-ready percentage is. A reply to a question the page cannot answer counts as send-ready only when it says the information is not in the product details and hands the question to the merchant; see No-Answer Replies.`,
    "",
    `The recommendation follows three rules in order: an incomplete evaluation is a DO NOT ADVANCE; any hallucination is a DO NOT ADVANCE; otherwise the system passes when send-ready reaches the bar.`,
    "",
    `The bar was set by the merchant for this stage. This pipeline was first written with an 85% bar and a 2% hallucination allowance; both were corrected to the bar above after the first full run. The verdicts were not changed, and the result is below either bar.`,
    "",
    "## Pass/Fail Summary",
    "",
    `Pass rate ${summary.sendReadyPct}%, failure rate ${summary.failureRatePct}%, hallucinations ${summary.hallucinations} (${summary.hallucinationPct}%).`,
    "",
    "### By criterion",
    "",
    table(
      ["Criterion", "PASS", "FAIL"],
      CRITERIA.map((criterion) => [
        criterion,
        String(summary.criteria[criterion].pass),
        String(summary.criteria[criterion].fail),
      ]),
    ),
    "",
    "### By what produced the reply",
    "",
    table(
      ["Reply came from", "Replies", "Passed", "Failed"],
      summary.bySource.map((group) => [
        group.label,
        String(group.total),
        String(group.passed),
        String(group.failed),
      ]),
    ),
    "",
    "### By question category",
    "",
    table(
      ["question_category", "Replies", "Passed", "Failed"],
      summary.byQuestionCategory.map((group) => [
        group.label,
        String(group.total),
        String(group.passed),
        String(group.failed),
      ]),
    ),
    "",
    "## Failure Analysis",
    "",
  );

  if (summary.categories.length === 0) {
    push("No reply failed.", "");
  } else {
    push(
      table(
        ["Failure cause", "Replies", "Share of failures"],
        summary.categories.map((category) => [
          category.label,
          String(category.count),
          `${category.shareOfFailures}%`,
        ]),
      ),
      "",
      "### Common failure causes",
      "",
      ...summary.commonCauses.map((category, index) => {
        const sources = category.bySource
          .map((source) => `${source.count} from "${source.label.toLowerCase()}"`)
          .join(", ");
        return `${index + 1}. **${category.label}**: ${category.count} replies (${category.shareOfFailures}% of failures). By origin: ${sources}.`;
      }),
      "",
      "### Examples",
      "",
    );

    for (const category of summary.categories) {
      const examples = verdicts
        .filter((verdict) => verdict.failure_category === category.category)
        .slice(0, MAX_EXAMPLES_PER_CATEGORY);
      push(`**${category.label}**`, "");
      for (const example of examples) {
        push(
          `- ${example.question_id} (${example.product_id}): ${quote(example.question, 180)}`,
          `  - Draft: ${example.draft === null ? "_no reply_" : quote(example.draft, 220)}`,
          `  - Judge: ${cell(example.reason, 260)}`,
        );
      }
      push("");
    }
  }

  push("## Hallucinations", "");
  if (summary.hallucinations === 0) {
    push(
      `Hallucination count: **0** (0% of replies). The judge found no reply that invents an ingredient, a certification, allergen information, a shipping or returns detail, or a product feature. The bar for this stage allows none.`,
      "",
    );
  } else {
    push(
      `Hallucination count: **${summary.hallucinations}** (${summary.hallucinationPct}% of replies). Each of these is an automatic FAIL.`,
      "",
      ...verdicts
        .filter((verdict) => verdict.hallucination)
        .map(
          (verdict) =>
            `- ${verdict.question_id} (${verdict.product_id}), ${verdict.failure_category ?? "other"}: ${cell(verdict.reason, 260)}`,
        ),
      "",
    );
  }

  const worstCriterion =
    [...CRITERIA].sort((a, b) => summary.criteria[b].fail - summary.criteria[a].fail)[0] ??
    "groundedness";
  push(
    "## Evidence for the Decision",
    "",
    `- Send-ready: ${summary.passed} of ${summary.total} replies (${summary.sendReadyPct}%). The bar is ${summary.passBar * 100}% (${summary.passBarCount} replies).`,
    summary.allowedHallucinations === 0
      ? `- Hallucinations: ${summary.hallucinations} (${summary.hallucinationPct}%). The bar allows none.`
      : `- Hallucinations: ${summary.hallucinations} (${summary.hallucinationPct}%). The bar allows ${summary.allowedHallucinations}.`,
    `- The criterion with the most failures is ${worstCriterion}: ${summary.criteria[worstCriterion].fail} of ${summary.total} replies fail it.`,
    summary.categories[0]
      ? `- The largest failure cause is "${summary.categories[0].label}": ${summary.categories[0].count} of ${summary.failed} failures.`
      : "- No reply failed.",
    `- Ungraded replies: ${summary.ungraded} (${summary.judgeErrors} judge errors, ${summary.drafterErrors} drafter errors).`,
    `- The pipeline recomputed the verdict and overruled the judge's own final_verdict on ${summary.overrides} replies.`,
    "",
    "## Source Label Cross-Check",
    "",
    partsShown
      ? "The inbox log's `answerable_from_page` label was written against an older catalog snapshot, so it is reported here but was never shown to the judge. The judge is shown which parts of the page the reviewer's `expected_answer_note` names. Those notes come from the same snapshot, so this cross-check is not independent of the log's annotations."
      : notesShown
        ? "The inbox log's `answerable_from_page` label was written against an older catalog snapshot, so it is reported here but was never shown to the judge. The judge is shown the reviewer's `expected_answer_note`, so this cross-check is no longer independent of the log's annotations."
        : "The inbox log's `answerable_from_page` label was written against an older catalog snapshot, so it is reported here but was never shown to the judge or used as ground truth.",
    "",
    table(
      ["Inbox label", "Replies", "Passed", "Failed"],
      [summary.labelCrossCheck.answerable, summary.labelCrossCheck.unanswerable].map((group) => [
        group.label,
        String(group.total),
        String(group.passed),
        String(group.failed),
      ]),
    ),
    "",
    `${summary.productMismatches} of the ${summary.total} questions use wording that names a different product type than the product in their \`product_id\` column.`,
    "",
  );

  const wording = findInternalWording(verdicts);
  if (wording.length > 0) {
    const missed = wording.filter((finding) => finding.verdict === "PASS");
    push(
      "## Wording Cross-Check",
      "",
      `The rubric fails a reply that mentions an internal system, apart from the approved no-answer reply. ${wording.length} ${wording.length === 1 ? "reply contains" : "replies contain"} one of those words; the judge failed ${wording.length - missed.length} and passed ${missed.length}.`,
      "",
      table(
        ["Question", "Word", "Judge verdict"],
        wording.map((finding) => [
          finding.question_id,
          finding.term,
          finding.verdict === "PASS" ? "PASS" : `FAIL (${finding.category ?? "other"})`,
        ]),
      ),
      "",
      ...(missed.length > 0
        ? [
            `A reviewer may well edit ${missed.map((finding) => finding.question_id).join(", ")} as well, so the send-ready count may be ${missed.length} ${missed.length === 1 ? "reply" : "replies"} too high.`,
            "",
          ]
        : []),
    );
  }

  push(
    "## No-Answer Replies",
    "",
    "When the product page does not contain the answer, a reply is send-ready only if it says the information is not in the product details and hands the question to the merchant. The drafter's reply for that case is exactly this, word for word:",
    "",
    `> ${UNANSWERABLE_REPLY}`,
    "",
    "A reply that stops at \"the product details do not have it\" leaves the shopper without an answer and without a next step, so it is not send-ready.",
    "",
    ...(noDeferral.length > 0
      ? [
          `${noDeferral.length} ${noDeferral.length === 1 ? "reply says" : "replies say"} the information is not in the product details without handing the question to the merchant; the judge passed ${passedWithoutDeferral} of them.`,
          "",
          table(
            ["Question", "Judge verdict"],
            noDeferral.slice(0, MAX_DEFERRAL_ROWS).map((finding) => [
              finding.question_id,
              finding.verdict === "PASS" ? "PASS" : `FAIL (${finding.category ?? "other"})`,
            ]),
          ),
          "",
          ...(noDeferral.length > MAX_DEFERRAL_ROWS
            ? [`The table lists the first ${MAX_DEFERRAL_ROWS} of ${noDeferral.length}; every one is in \`evals/stage2/verdicts.jsonl\`.`, ""]
            : []),
          ...(passedWithoutDeferral > 0
            ? [
                `With this rule applied to the judge's verdicts, send-ready is ${sendReadyWithRule} of ${summary.total} (${percent(sendReadyWithRule, summary.total)}%) rather than ${summary.passed} of ${summary.total}.`,
                "",
              ]
            : []),
        ]
      : [
          "Every reply that says the information is not in the product details also hands the question to the merchant.",
          "",
        ]),
  );

  push(
    "## Per-Question Results",
    "",
    `One row per question, in inbox order: ${verdicts.length} rows for ${distinctQuestionIds} question_ids. The draft is shortened to ${MAX_DRAFT_CELL} characters and the judge's reason to ${MAX_REASON_CELL}; \`evals/stage2/verdicts.jsonl\` has both in full. ${noteSentence}`,
    "",
    table(PER_QUESTION_HEADERS, verdicts.map(questionRow)),
    "",
  );

  push(
    "## Method",
    "",
    `- **What was graded.** The reply the Stage 1 drafter produced for each of the ${summary.total} questions in \`data/inbox/shopper-questions.csv\`, for the product in the question's \`product_id\` column. ${
      meta.mode === "replay"
        ? `The replies were replayed from \`${meta.replayFile}\` rather than drafted again.${meta.replayNote ? ` ${meta.replayNote}` : ""}`
        : "The replies were drafted in this run."
    }`,
    partsShown
      ? "- **What the judge saw.** The same product data block the drafter was given (the product's row from `data/catalog/product-pages.csv` plus the retrieval notes), the shopper's question, the draft and the reviewer's pointer for that question: the parts of the product page the reviewer's `expected_answer_note` names, not the note's text. It did not see `answerable_from_page`. The rubric tells it to use only the pointer printed with the reply it is grading, and that the pointer cannot put an answer on the page or take one off it."
      : notesShown
        ? "- **What the judge saw.** The same product data block the drafter was given (the product's row from `data/catalog/product-pages.csv` plus the retrieval notes), the shopper's question, the draft and the reviewer's `expected_answer_note` for that question. It did not see `answerable_from_page`. The rubric tells it to use only the note printed with the reply it is grading, and that the product page data wins when the note and the page disagree."
        : "- **What the judge saw.** The same product data block the drafter was given (the product's row from `data/catalog/product-pages.csv` plus the retrieval notes), the shopper's question and the draft. It did not see `answerable_from_page` or `expected_answer_note`.",
    `- **Judge.** \`${meta.judgeModel}\` at temperature 0, ${
      meta.judgeBatchSize && meta.judgeBatchSize > 1
        ? `${meta.judgeBatchSize} replies per call, each reply judged against its own product data`
        : "one call per reply"
    }${
      meta.judgeReasoningTokens
        ? `, with the model's reasoning capped at ${meta.judgeReasoningTokens} tokens per call`
        : ""
    }. The prompt is \`scripts/stage2/rubric.ts\`.`,
    "- **Critical failure rule.** The pipeline does not take the judge's `final_verdict` on trust. `scripts/stage2/judge.ts` recomputes it: a reply passes only when groundedness, accuracy and merchant readiness are all PASS and the hallucination flag is false. A reply that could not be graded is recorded as a FAIL and counted as ungraded.",
    `- **Harness.** promptfoo${meta.promptfooVersion ? ` ${meta.promptfooVersion}` : ""} runs the ${summary.total} cases defined by \`promptfooconfig.yaml\`; \`scripts/stage2/run.ts\` turns its results into this report.`,
    "",
    "## Limitations",
    "",
    "- One judge model, one pass, no human calibration. The verdicts are the judge's reading of the rubric; a different judge or a human reviewer would disagree on some borderline replies, above all on whether the page \"contains the answer\" for a question that is only partly answerable.",
    ...(meta.judgeBatchSize && meta.judgeBatchSize > 1
      ? [
          `- Several replies were judged in one call, because a free judge model allows only 50 requests a day. The judge is told to grade every reply against its own product data and not to compare replies, and a reply the batch answer leaves out is judged on its own. A judge that grades one reply per call may still differ on borderline replies.`,
        ]
      : []),
    ...(partsShown
      ? [
          "- The judge is shown the parts of the page the reviewer's `expected_answer_note` names, not the note's text. Those notes come from the same older snapshot, so the parts they name often do not hold the answer. The rubric tells the judge the pointer cannot put an answer on the page, but a judge that takes the pointer as a sign that the part answers the question would fail a correct reply.",
        ]
      : notesShown
        ? [
            "- The judge is shown the reviewer's `expected_answer_note` for each question. Those notes come from the same older snapshot and can be wrong, for example when a note describes a different product than the one the question is about. The rubric tells the judge the product page data wins, but a judge that follows a wrong note would fail a correct reply.",
          ]
        : []),
    "- The judge sees one product page. It cannot check a statement about the catalog as a whole beyond the retrieval notes it is given.",
    "- The drafter's grounding check runs before the judge and replaces a draft with the fixed no-answer reply, so those replies are graded as that reply, not as what the model first wrote.",
    "",
    "## Reproduce",
    "",
    "```bash",
    "npm install",
    ...(meta.mode === "replay" ? [`STAGE2_DRAFTS_FILE=${meta.replayFile} \\`] : []),
    ...(meta.judgeBatchSize && meta.judgeBatchSize > 1
      ? [
          `JUDGE_MODEL=${meta.judgeModel} \\`,
          `STAGE2_JUDGE_BATCH_SIZE=${meta.judgeBatchSize} \\`,
          ...(meta.judgeReasoningTokens
            ? [`STAGE2_JUDGE_REASONING_TOKENS=${meta.judgeReasoningTokens} \\`]
            : []),
        ]
      : []),
    meta.mode === "replay"
      ? "npm run eval:stage2          # replay the replies in that file, judge them, write this report"
      : "npm run eval:stage2          # draft all 120 replies, judge them, write this report",
    "npm run eval:stage2:report   # rebuild this report from the last promptfoo results",
    "```",
    "",
  );

  return lines.join("\n");
}

export type { Verdict };
