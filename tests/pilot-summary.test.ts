import { describe, expect, it } from "vitest";
import { PILOT_EVENTS } from "@/posthog/events";
import { renderPilotSummary, summarizePilot } from "@/pilot/summary";
import type { PilotEventRecord, PilotRunMeta } from "@/pilot/types";

const STORE = "inbox-pilot-dev.myshopify.com";

function record(overrides: Partial<PilotEventRecord> = {}): PilotEventRecord {
  return {
    timestamp: "2026-12-05T08:00:00.000Z",
    question_id: "Q-001",
    product_id: "DSP-001",
    shopper_question: "Does it contain beeswax?",
    generated_reply: "Yes, beeswax is listed.",
    groundedness_result: "PASS",
    accuracy_result: "PASS",
    merchant_ready_result: "PASS",
    final_verdict: "PASS",
    hallucination: false,
    failure_reason: null,
    judge_reason: "The reply answers the question from the page.",
    graded: true,
    draft_source: "model",
    draft_status: "answered",
    preflight_topic: null,
    grounding_reason: null,
    flagged_terms: [],
    question_category: "ingredient",
    drafter_model: "openai/gpt-4o-mini",
    judge_model: "test/judge",
    latency_ms: 700,
    store_id: STORE,
    flag_key: "reply_drafter_pilot",
    pilot_run_id: "pilot-run",
    posthog_events: [],
    ...overrides,
  };
}

function failed(
  questionId: string,
  failure: PilotEventRecord["failure_reason"],
  overrides: Partial<PilotEventRecord> = {},
): PilotEventRecord {
  return record({
    question_id: questionId,
    groundedness_result: "FAIL",
    accuracy_result: "FAIL",
    merchant_ready_result: "FAIL",
    final_verdict: "FAIL",
    failure_reason: failure,
    ...overrides,
  });
}

function run(overrides: Partial<PilotRunMeta> = {}): PilotRunMeta {
  return {
    run_id: "pilot-2026-12-05T08-00-00-000Z-abcd1234",
    started_at: "2026-12-05T08:00:00.000Z",
    completed_at: "2026-12-05T08:20:00.000Z",
    completed: true,
    stopped_reason: null,
    store_id: STORE,
    flag: {
      key: "reply_drafter_pilot",
      enabled_for_store: true,
      store_reason: "condition_match",
      canary_store_id: "reply-drafter-pilot-canary-store",
      enabled_for_canary: false,
      canary_reason: "no_condition_match",
      definition: { id: 42, version: 3, active: true, filters: { groups: [] } },
    },
    questions: 10,
    drafter_model: "openai/gpt-4o-mini",
    judge: { model: "test/judge", batch_size: 6, reasoning_tokens: 1200 },
    totals: {
      drafts_generated: 9,
      passed: 6,
      failed: 4,
      send_ready_pct: 60,
      hallucinations: 1,
      ungraded: 1,
    },
    posthog: {
      events_sent: 31,
      events_delivered: 31,
      by_event: [
        { event: PILOT_EVENTS.flagCalled, sent: 10, delivered: 10 },
        { event: PILOT_EVENTS.generated, sent: 9, delivered: 9 },
        { event: PILOT_EVENTS.passed, sent: 6, delivered: 6 },
        { event: PILOT_EVENTS.failed, sent: 4, delivered: 4 },
        { event: PILOT_EVENTS.hallucination, sent: 1, delivered: 1 },
        { event: PILOT_EVENTS.completed, sent: 1, delivered: 1 },
      ],
      failed: [],
    },
    ...overrides,
  };
}

const MIXED: PilotEventRecord[] = [
  record({ question_id: "Q-001" }),
  record({ question_id: "Q-002", question_category: "allergen", draft_source: "preflight" }),
  record({ question_id: "Q-003", question_category: "usage" }),
  record({ question_id: "Q-004", question_category: "size_price", draft_source: "model_fallback" }),
  record({ question_id: "Q-005", question_category: "other" }),
  record({ question_id: "Q-006", question_category: "ingredient" }),
  failed("Q-007", "missing_answer", { question_category: "size_price" }),
  failed("Q-008", "missing_answer", { question_category: "usage" }),
  failed("Q-009", "hallucinated_ingredient", {
    hallucination: true,
    question_category: "ingredient",
  }),
  failed("Q-010", "judge_error", {
    graded: false,
    generated_reply: null,
    draft_source: "error",
    question_category: "other",
    judge_reason: "Not graded: the judge call failed.",
  }),
];

describe("summarizePilot", () => {
  it("counts the questions, the drafts and the verdicts", () => {
    const summary = summarizePilot(MIXED);
    expect(summary).toMatchObject({
      totalQuestions: 10,
      draftsGenerated: 9,
      passed: 6,
      failed: 4,
      sendReadyPct: 60,
      hallucinations: 1,
      ungraded: 1,
    });
  });

  it("lists the failure reasons from the most common down", () => {
    const summary = summarizePilot(MIXED);
    expect(summary.failureReasons).toEqual([
      {
        reason: "missing_answer",
        label: "Missing answer when the page has it",
        count: 2,
        shareOfFailures: 50,
      },
      {
        reason: "hallucinated_ingredient",
        label: "Hallucinated ingredient",
        count: 1,
        shareOfFailures: 25,
      },
      {
        reason: "judge_error",
        label: "Not graded (judge error)",
        count: 1,
        shareOfFailures: 25,
      },
    ]);
  });

  it("counts each criterion, each source and each category", () => {
    const summary = summarizePilot(MIXED);
    expect(summary.criteria).toEqual([
      { criterion: "groundedness", label: "groundedness", pass: 6, fail: 4 },
      { criterion: "accuracy", label: "accuracy", pass: 6, fail: 4 },
      { criterion: "merchant_ready", label: "merchant ready", pass: 6, fail: 4 },
    ]);
    expect(summary.bySource).toEqual([
      { source: "model", label: "Model reply that passed the grounding check", total: 7, passed: 4, failed: 3 },
      { source: "model_fallback", label: "Model wrote the no-answer reply", total: 1, passed: 1, failed: 0 },
      { source: "preflight", label: "Pre-flight guard refusal", total: 1, passed: 1, failed: 0 },
      { source: "error", label: "No reply", total: 1, passed: 0, failed: 1 },
    ]);
    expect(summary.byCategory).toEqual([
      { category: "allergen", total: 1, passed: 1, failed: 0, sendReadyPct: 100 },
      { category: "ingredient", total: 3, passed: 2, failed: 1, sendReadyPct: 66.7 },
      { category: "usage", total: 2, passed: 1, failed: 1, sendReadyPct: 50 },
      { category: "size_price", total: 2, passed: 1, failed: 1, sendReadyPct: 50 },
      { category: "other", total: 2, passed: 1, failed: 1, sendReadyPct: 50 },
    ]);
  });

  it("measures the run against the Stage 2 bar", () => {
    const mixed = summarizePilot(MIXED);
    expect(mixed.passBar).toBe(0.6);
    expect(mixed.passBarCount).toBe(6);
    // Six passes reach the bar, but one reply was never graded.
    expect(mixed.meetsSendReadyBar).toBe(false);
    expect(mixed.allowedHallucinations).toBe(0);
    expect(mixed.meetsHallucinationBar).toBe(false);

    const clean = summarizePilot(MIXED.filter((event) => event.graded && !event.hallucination));
    expect(clean.totalQuestions).toBe(8);
    expect(clean.passed).toBe(6);
    expect(clean.meetsSendReadyBar).toBe(true);
    expect(clean.meetsHallucinationBar).toBe(true);
  });

  it("handles an empty log", () => {
    const summary = summarizePilot([]);
    expect(summary).toMatchObject({
      totalQuestions: 0,
      draftsGenerated: 0,
      passed: 0,
      failed: 0,
      sendReadyPct: 0,
      hallucinations: 0,
      failureReasons: [],
      meetsSendReadyBar: false,
    });
  });
});

describe("renderPilotSummary", () => {
  it("reports the seven numbers the brief asks for", () => {
    const report = renderPilotSummary(summarizePilot(MIXED), run());
    expect(report).toContain("# Reply drafter pilot: summary");
    expect(report).toContain("| Total Questions | 10 |");
    expect(report).toContain("| Total Drafts Generated | 9 |");
    expect(report).toContain("| Passed | 6 |");
    expect(report).toContain("| Failed | 4 |");
    expect(report).toContain("| Send Ready % | 60% |");
    expect(report).toContain("| Hallucination Count | 1 |");
    expect(report).toContain("## Most Common Failure Reasons");
    expect(report).toContain("| Missing answer when the page has it | 2 | 50% |");
    expect(report).toContain("| Hallucinated ingredient | 1 | 25% |");
    expect(report).toContain("| Not graded (judge error) | 1 | 25% |");
    expect(report).not.toContain("All failure reasons:");
  });

  it("shows the flag gate, the evaluation settings and the PostHog events", () => {
    const report = renderPilotSummary(summarizePilot(MIXED), run());
    expect(report).toContain("## Flag gate");
    expect(report).toContain("enabled (`condition_match`)");
    expect(report).toContain("disabled (`no_condition_match`)");
    expect(report).toContain("id 42, version 3, active");
    expect(report).toContain("- Drafter model: `openai/gpt-4o-mini`");
    expect(report).toContain("- Judge model: `test/judge`");
    expect(report).toContain("- Replies per judge call: 6");
    expect(report).toContain("- Judge reasoning cap: 1200 tokens");
    expect(report).toContain("- Replies that could not be graded: 1");
    expect(report).toContain(`| ${PILOT_EVENTS.generated} | 9 | 9 |`);
    expect(report).toContain(`| ${PILOT_EVENTS.completed} | 1 | 1 |`);
    expect(report).toContain("Send-ready bar: not met. Made-up facts: not met.");
    expect(report).toContain("STAGE2_JUDGE_BATCH_SIZE=6");
    expect(report).toContain("npm run pilot");
  });

  it("lists every reason when there are more than three", () => {
    const events = [
      ...MIXED,
      failed("Q-011", "poor_wording"),
      failed("Q-012", "unsupported_free_from_claim"),
    ];
    const report = renderPilotSummary(summarizePilot(events), run({ questions: 12 }));
    expect(report).toContain("All failure reasons:");
    expect(report).toContain("| Poor merchant wording | 1 | 16.7% |");
  });

  it("says so when PostHog did not store every event", () => {
    const report = renderPilotSummary(
      summarizePilot(MIXED),
      run({
        posthog: {
          events_sent: 31,
          events_delivered: 29,
          by_event: [{ event: PILOT_EVENTS.generated, sent: 9, delivered: 7 }],
          failed: [{ event: PILOT_EVENTS.generated, detail: "http_401" }],
        },
      }),
    );
    expect(report).toContain("2 of 31 events were not stored");
    expect(report).toContain("http_401");
  });

  it("marks an incomplete run", () => {
    const report = renderPilotSummary(
      summarizePilot(MIXED.slice(0, 3)),
      run({
        completed: false,
        completed_at: null,
        stopped_reason: "The flag was turned off.",
        questions: 10,
      }),
    );
    expect(report).toContain("**Incomplete run.**");
    expect(report).toContain("The flag was turned off.");
    expect(report).toContain("| Total Questions | 3 |");
  });

  it("says when the flag definition could not be read", () => {
    const report = renderPilotSummary(
      summarizePilot(MIXED),
      run({
        flag: { ...run().flag, definition: null },
        judge: { model: null, batch_size: 1, reasoning_tokens: 0 },
      }),
    );
    expect(report).toContain("not read (POSTHOG_API_KEY is not set or cannot read the flag)");
    expect(report).toContain("- Judge model: not recorded");
    expect(report).toContain("- Judge reasoning cap: none");
    expect(report).not.toContain("STAGE2_JUDGE_BATCH_SIZE");
  });
});
