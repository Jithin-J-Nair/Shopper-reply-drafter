import { describe, expect, it } from "vitest";
import {
  ALLOWED_HALLUCINATION_RATE,
  PASS_BAR,
  completeVerdicts,
  extractVerdicts,
  findInternalWording,
  findMissingDeferral,
  renderReport,
  summarize,
  type ReportMeta,
} from "@/scripts/stage2/report";
import { UNANSWERABLE_DEFERRAL, UNANSWERABLE_REPLY } from "@/lib/prompt/template";
import { makeProduct } from "./helpers";
import type { Stage2Case, Stage2Verdict } from "@/scripts/stage2/types";

const FALLBACK = UNANSWERABLE_REPLY;

function makeCase(index: number, overrides: Partial<Stage2Case> = {}): Stage2Case {
  const questionId = `Q-${String(index).padStart(3, "0")}`;
  return {
    questionId,
    productId: "DSP-001",
    question: `question ${index}`,
    category: "ingredient",
    answerableFromPage: true,
    expectedAnswerNote: null,
    product: makeProduct({ productId: "DSP-001" }),
    ...overrides,
  };
}

function makeVerdict(index: number, overrides: Partial<Stage2Verdict> = {}): Stage2Verdict {
  const questionId = `Q-${String(index).padStart(3, "0")}`;
  return {
    question_id: questionId,
    product_id: "DSP-001",
    question: `question ${index}`,
    draft: "Yes, it contains beeswax, listed as Cera Alba (Beeswax).",
    draft_status: "answered",
    draft_source: "model",
    preflight_topic: null,
    grounding_reason: null,
    flagged_terms: [],
    product_mismatch: null,
    groundedness: "PASS",
    accuracy: "PASS",
    merchant_ready: "PASS",
    final_verdict: "PASS",
    reason: "Supported by the ingredient list.",
    hallucination: false,
    failure_category: null,
    drafter_model: "openai/gpt-4o-mini",
    judge_final_verdict: "PASS",
    verdict_overridden: false,
    judge_model: "anthropic/claude-sonnet-4.5",
    judge_latency_ms: 900,
    graded: true,
    ...overrides,
  };
}

/** `passing` replies pass, the rest fail with the given category. */
function build(passing: number, failing: number, failure: Partial<Stage2Verdict> = {}): Stage2Verdict[] {
  const verdicts: Stage2Verdict[] = [];
  for (let index = 1; index <= passing; index += 1) verdicts.push(makeVerdict(index));
  for (let index = passing + 1; index <= passing + failing; index += 1) {
    verdicts.push(
      makeVerdict(index, {
        draft: FALLBACK,
        draft_status: "unanswerable",
        draft_source: "model_fallback",
        merchant_ready: "FAIL",
        final_verdict: "FAIL",
        judge_final_verdict: "FAIL",
        failure_category: "missing_answer",
        reason: "The page lists the ingredients, so it answers the question.",
        ...failure,
      }),
    );
  }
  return verdicts;
}

function casesFor(verdicts: readonly Stage2Verdict[]): Stage2Case[] {
  return verdicts.map((verdict, index) =>
    makeCase(index + 1, { questionId: verdict.question_id }),
  );
}

const META: ReportMeta = {
  generatedAt: "2026-12-04",
  drafterModel: "openai/gpt-4o-mini",
  judgeModel: "anthropic/claude-sonnet-4.5",
  mode: "live",
  replayFile: null,
  promptfooVersion: "0.127.0",
};

describe("summarize", () => {
  it("counts passes, failures and the send-ready percentage", () => {
    const verdicts = build(30, 90);
    const summary = summarize(verdicts, casesFor(verdicts));
    expect(summary.total).toBe(120);
    expect(summary.passed).toBe(30);
    expect(summary.failed).toBe(90);
    expect(summary.sendReadyPct).toBe(25);
    expect(summary.failureRatePct).toBe(75);
    expect(summary.criteria.merchant_ready).toEqual({ pass: 30, fail: 90 });
    expect(summary.criteria.groundedness).toEqual({ pass: 120, fail: 0 });
  });

  it("counts failures by category and by origin", () => {
    const verdicts = [
      ...build(0, 2),
      ...build(0, 1, { failure_category: "poor_wording", draft_source: "model", draft: "The catalog lists it." }).map(
        (verdict) => ({ ...verdict, question_id: "Q-900" }),
      ),
    ];
    const summary = summarize(verdicts, casesFor(verdicts));
    expect(summary.categories.map((category) => [category.category, category.count])).toEqual([
      ["missing_answer", 2],
      ["poor_wording", 1],
    ]);
    expect(summary.categories[0]?.bySource).toEqual([
      { source: "model_fallback", label: "Model wrote the no-answer reply", count: 2 },
    ]);
    expect(summary.commonCauses).toHaveLength(2);
  });

  it("counts hallucinations separately from the failure category", () => {
    const verdicts = build(10, 3, {
      hallucination: true,
      groundedness: "FAIL",
      failure_category: "hallucinated_ingredient",
    });
    const summary = summarize(verdicts, casesFor(verdicts));
    expect(summary.total).toBe(13);
    expect(summary.hallucinations).toBe(3);
    expect(summary.hallucinationPct).toBe(23.1);
  });

  it("sets the pass bar at 60% of the replies, rounded up, and allows no hallucination", () => {
    const verdicts = build(120, 0);
    const summary = summarize(verdicts, casesFor(verdicts));
    expect(summary.passBar).toBe(PASS_BAR);
    expect(summary.passBarCount).toBe(72);
    expect(summary.allowedHallucinations).toBe(0);
    expect(summary.allowedHallucinationRate).toBe(ALLOWED_HALLUCINATION_RATE);
  });

  it("recommends DO NOT ADVANCE below the bar", () => {
    const verdicts = build(71, 49);
    const summary = summarize(verdicts, casesFor(verdicts));
    expect(summary.meetsBar).toBe(false);
    expect(summary.recommendation).toBe("DO NOT ADVANCE");
    expect(summary.recommendationReasons.join(" ")).toMatch(/1 more reply would have to pass/);
  });

  it("recommends PASS TO PILOT at the bar with no hallucinations", () => {
    const verdicts = build(72, 48);
    const summary = summarize(verdicts, casesFor(verdicts));
    expect(summary.meetsBar).toBe(true);
    expect(summary.hallucinationsExceedAllowance).toBe(false);
    expect(summary.recommendation).toBe("PASS TO PILOT");
    expect(summary.recommendationReasons.join(" ")).toMatch(/meets the 60% bar of 72 replies/);
  });

  it("does not advance for any hallucination, even above the bar", () => {
    const verdicts = [
      ...build(117, 0),
      ...build(0, 3, { hallucination: true, groundedness: "FAIL", failure_category: "hallucinated_ingredient" }).map(
        (verdict, index) => ({ ...verdict, question_id: `Q-9${index}` }),
      ),
    ];
    const summary = summarize(verdicts, casesFor(verdicts));
    expect(summary.meetsBar).toBe(true);
    expect(summary.hallucinationsExceedAllowance).toBe(true);
    expect(summary.recommendation).toBe("DO NOT ADVANCE");
    expect(summary.recommendationReasons[0]).toMatch(/make up a fact/);
    expect(summary.recommendationReasons[0]).toMatch(/allows none/);
  });

  it("does not advance for a single hallucination", () => {
    const verdicts = [
      ...build(119, 0),
      ...build(0, 1, { hallucination: true, groundedness: "FAIL", failure_category: "hallucinated_feature" }).map(
        (verdict) => ({ ...verdict, question_id: "Q-900" }),
      ),
    ];
    const summary = summarize(verdicts, casesFor(verdicts));
    expect(summary.hallucinationsExceedAllowance).toBe(true);
    expect(summary.recommendation).toBe("DO NOT ADVANCE");
  });

  it("reports the bar and the history of the change", () => {
    const verdicts = build(61, 59);
    const report = renderReport(summarize(verdicts, casesFor(verdicts)), verdicts, META);
    expect(report).toContain("60% send-ready");
    expect(report).toContain("at least 72 of the 120 replies");
    expect(report).toContain("no made-up facts");
    expect(report).toContain("any hallucination is a DO NOT ADVANCE");
    expect(report).toContain("first written with an 85% bar");
    expect(report).toContain("The bar allows none.");
  });

  it("does not advance when a reply could not be graded", () => {
    const verdicts = build(119, 0);
    verdicts.push(
      makeVerdict(120, {
        final_verdict: "FAIL",
        judge_final_verdict: "FAIL",
        groundedness: "FAIL",
        accuracy: "FAIL",
        merchant_ready: "FAIL",
        failure_category: "judge_error",
        graded: false,
        reason: "Not graded: the judge call failed.",
      }),
    );
    const summary = summarize(verdicts, casesFor(verdicts));
    expect(summary.ungraded).toBe(1);
    expect(summary.judgeErrors).toBe(1);
    expect(summary.recommendation).toBe("DO NOT ADVANCE");
    expect(summary.recommendationReasons[0]).toMatch(/could not be graded/);
  });

  it("cross-checks the verdicts against the inbox label", () => {
    const verdicts = build(1, 1);
    const cases = [
      makeCase(1, { questionId: "Q-001", answerableFromPage: true }),
      makeCase(2, { questionId: "Q-002", answerableFromPage: false }),
    ];
    const summary = summarize(verdicts, cases);
    expect(summary.labelCrossCheck.answerable).toMatchObject({ total: 1, passed: 1, failed: 0 });
    expect(summary.labelCrossCheck.unanswerable).toMatchObject({ total: 1, passed: 0, failed: 1 });
  });
});

describe("renderReport", () => {
  it("contains the executive summary, the failure analysis and the recommendation", () => {
    const verdicts = build(40, 80);
    const summary = summarize(verdicts, casesFor(verdicts));
    const report = renderReport(summary, verdicts, META);

    expect(report).toContain("# Executive Summary");
    expect(report).toContain("| Total Replies Evaluated | 120 |");
    expect(report).toContain("| Total Passed | 40 |");
    expect(report).toContain("| Total Failed | 80 |");
    expect(report).toContain("| Send Ready % | 33.3% |");
    expect(report).toContain("| Hallucination Count | 0 |");
    expect(report).toContain("**Recommendation: DO NOT ADVANCE**");
    expect(report).toContain("## Pass Bar");
    expect(report).toContain("## Pass/Fail Summary");
    expect(report).toContain("## Failure Analysis");
    expect(report).toContain("### Common failure causes");
    expect(report).toContain("## Hallucinations");
    expect(report).toContain("## Evidence for the Decision");
    expect(report).toContain("## Method");
    expect(report).toContain("## Limitations");
    expect(report).toContain("Missing answer when the page has it");
  });

  it("lists every hallucination", () => {
    const verdicts = build(10, 2, {
      hallucination: true,
      groundedness: "FAIL",
      failure_category: "hallucinated_ingredient",
      reason: "The draft names an ingredient the page does not list.",
    });
    const report = renderReport(summarize(verdicts, casesFor(verdicts)), verdicts, META);
    expect(report).toContain("Hallucination count: **2**");
    expect(report).toContain("Q-011 (DSP-001), hallucinated_ingredient");
  });

  it("escapes table cells", () => {
    const verdicts = build(0, 1, { reason: "Uses | and\nnewlines." });
    const report = renderReport(summarize(verdicts, casesFor(verdicts)), verdicts, META);
    expect(report).toContain("Uses \\| and newlines.");
  });
});

describe("extractVerdicts", () => {
  it("reads a verdict from the top-level grading result", () => {
    const verdict = makeVerdict(1);
    const { verdicts, promptfoo } = extractVerdicts({
      results: {
        results: [
          {
            success: true,
            testCase: { vars: { question_id: "Q-001" } },
            response: { output: verdict.draft },
            gradingResult: { pass: true, metadata: verdict },
          },
        ],
      },
    });
    expect(verdicts).toEqual([verdict]);
    expect(promptfoo).toEqual({ rows: 1, successes: 1, failures: 0, errors: 0 });
  });

  it("reads a verdict from the component result when promptfoo does not copy it up", () => {
    const verdict = makeVerdict(2);
    const { verdicts } = extractVerdicts({
      results: {
        results: [
          {
            success: false,
            testCase: { vars: { question_id: "Q-002" } },
            response: { output: verdict.draft },
            gradingResult: { pass: false, componentResults: [{ pass: false, metadata: verdict }] },
          },
        ],
      },
    });
    expect(verdicts).toEqual([verdict]);
  });

  it("turns a provider error into an ungraded drafter failure", () => {
    const { verdicts, promptfoo } = extractVerdicts({
      results: {
        results: [
          {
            success: false,
            error: "The model provider rejected the request",
            testCase: {
              vars: { question_id: "Q-003", product_id: "DSP-002", question_text: "is it in stock?" },
            },
            response: { error: "The model provider rejected the request" },
            gradingResult: null,
          },
        ],
      },
    });
    expect(verdicts).toHaveLength(1);
    expect(verdicts[0]).toMatchObject({
      question_id: "Q-003",
      product_id: "DSP-002",
      final_verdict: "FAIL",
      failure_category: "drafter_error",
      graded: false,
    });
    expect(promptfoo.errors).toBe(1);
  });

  it("returns nothing for an empty or malformed file", () => {
    expect(extractVerdicts(null).verdicts).toEqual([]);
    expect(extractVerdicts({}).verdicts).toEqual([]);
    expect(extractVerdicts({ results: { results: "nope" } }).verdicts).toEqual([]);
  });
});

describe("completeVerdicts", () => {
  it("adds an ungraded row for a question promptfoo did not return", () => {
    const verdict = makeVerdict(1);
    const completed = completeVerdicts([verdict], [makeCase(1), makeCase(2)]);
    expect(completed).toHaveLength(2);
    expect(completed[0]).toEqual({ ...verdict, question_category: "ingredient" });
    expect(completed[1]).toMatchObject({
      question_id: "Q-002",
      final_verdict: "FAIL",
      failure_category: "drafter_error",
      graded: false,
    });
  });

  it("gives every row the inbox question's category", () => {
    const completed = completeVerdicts(
      [makeVerdict(1, { question_category: "allergen" })],
      [makeCase(1, { category: "allergen" }), makeCase(2, { category: "usage" })],
    );
    expect(completed.map((verdict) => verdict.question_category)).toEqual(["allergen", "usage"]);
  });
});

describe("per-question results", () => {
  /** The rows of the per-question table, as cells. */
  function perQuestionRows(report: string): string[][] {
    const lines = report.split("\n");
    const start = lines.indexOf("## Per-Question Results");
    expect(start).toBeGreaterThan(-1);
    const rows: string[][] = [];
    for (const line of lines.slice(start + 1)) {
      if (!line.startsWith("|")) {
        if (rows.length > 0) break;
        continue;
      }
      rows.push(line.slice(1, -1).split(" | ").map((value) => value.trim()));
    }
    return rows.slice(2);
  }

  it("has one row per question_id for all 120 questions", () => {
    const verdicts = build(66, 54);
    const report = renderReport(summarize(verdicts, casesFor(verdicts)), verdicts, META);
    const rows = perQuestionRows(report);
    const ids = rows.map((row) => row[0]);

    expect(report).toContain("120 rows for 120 question_ids");
    expect(rows).toHaveLength(120);
    expect(new Set(ids).size).toBe(120);
    expect(ids).toEqual(verdicts.map((verdict) => verdict.question_id));
  });

  it("refuses to render two rows for one question_id", () => {
    const verdicts = [...build(1, 1), makeVerdict(1)];
    expect(() =>
      renderReport(summarize(verdicts, casesFor(verdicts)), verdicts, META),
    ).toThrow(/one row per question_id: 3 rows cover 2 ids/);
  });

  it("shows the verdict, the criteria, the failure cause and the shortened draft and reason", () => {
    const verdicts = completeVerdicts(
      [
        makeVerdict(1, {
          question_category: "ingredient",
          draft: "Yes, it contains beeswax, listed as Cera Alba (Beeswax).",
        }),
        makeVerdict(2, {
          draft: FALLBACK,
          draft_source: "model_fallback",
          groundedness: "FAIL",
          accuracy: "FAIL",
          merchant_ready: "PASS",
          final_verdict: "FAIL",
          judge_final_verdict: "FAIL",
          failure_category: "missing_answer",
          reason: "The page lists the ingredients, so it answers the question.",
        }),
      ],
      [makeCase(1, { category: "ingredient" }), makeCase(2, { category: "allergen" })],
    );
    const rows = perQuestionRows(
      renderReport(summarize(verdicts, [makeCase(1), makeCase(2)]), verdicts, META),
    );

    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual([
      "Q-001",
      "DSP-001",
      "ingredient",
      "model reply",
      "Yes, it contains beeswax, listed as Cera Alba (Beeswax).",
      "PASS",
      "PASS",
      "PASS",
      "PASS",
      "no",
      "—",
      "Supported by the ingredient list.",
    ]);
    expect(rows[1]).toEqual([
      "Q-002",
      "DSP-001",
      "allergen",
      "model no-answer",
      FALLBACK,
      "FAIL",
      "FAIL",
      "FAIL",
      "PASS",
      "no",
      "Missing answer when the page has it",
      "The page lists the ingredients, so it answers the question.",
    ]);
  });

  it("shortens a long draft and reason and keeps the table on one line", () => {
    const verdicts = [
      makeVerdict(1, { draft: "A".repeat(200), reason: "B".repeat(300), question_category: "other" }),
    ];
    const row = perQuestionRows(renderReport(summarize(verdicts, [makeCase(1)]), verdicts, META))[0];
    expect(row?.[4]).toBe(`${"A".repeat(119)}…`);
    expect(row?.[11]).toBe(`${"B".repeat(159)}…`);
  });

  it("says whether the judge was shown the reviewer's note", () => {
    const withNote = [makeVerdict(1, { reviewer_note_shown: true }), makeVerdict(2, { reviewer_note_shown: true })];
    const withoutNote = [makeVerdict(1), makeVerdict(2)];
    const mixed = [makeVerdict(1, { reviewer_note_shown: true }), makeVerdict(2)];
    const render = (verdicts: Stage2Verdict[]): string =>
      renderReport(summarize(verdicts, casesFor(verdicts)), verdicts, META);

    expect(render(withNote)).toContain("The judge was shown the reviewer's note for every reply.");
    expect(render(withoutNote)).toContain("The judge was not shown the reviewer's note in this run.");
    expect(render(mixed)).toContain("The judge was shown the reviewer's note for 1 of the 2 replies.");
  });
});

describe("findInternalWording", () => {
  it("finds the replies that mention an internal system, whatever the judge said", () => {
    const findings = findInternalWording([
      makeVerdict(1, { draft: "Coconut is not listed under any name the catalog uses." }),
      makeVerdict(2, {
        draft: "Linalool is not listed under any name the catalog uses.",
        merchant_ready: "FAIL",
        final_verdict: "FAIL",
        judge_final_verdict: "FAIL",
        failure_category: "poor_wording",
      }),
      makeVerdict(3, { draft: FALLBACK }),
      makeVerdict(4, { draft: "Yes, it contains beeswax." }),
      makeVerdict(5, { draft: null }),
    ]);
    expect(findings.map((finding) => [finding.question_id, finding.term, finding.verdict])).toEqual([
      ["Q-001", "catalog", "PASS"],
      ["Q-002", "catalog", "FAIL"],
    ]);
  });

  it("is reported with the replies the judge passed", () => {
    const verdicts = [
      makeVerdict(1, { draft: "Coconut is not listed under any name the catalog uses." }),
      makeVerdict(2, { draft: "Yes, it contains beeswax." }),
    ];
    const report = renderReport(summarize(verdicts, [makeCase(1), makeCase(2)]), verdicts, {
      generatedAt: "2026-12-04",
      drafterModel: "openai/gpt-4o-mini",
      judgeModel: "judge/model",
      mode: "live",
      replayFile: null,
      promptfooVersion: "0.127.0",
    });
    expect(report).toContain("## Wording Cross-Check");
    expect(report).toContain("the judge failed 0 and passed 1");
    expect(report).toContain("may be 1 reply too high");
  });
});

describe("what the judge saw", () => {
  it("says the judge was shown the reviewer's note when the verdicts say so", () => {
    const verdicts = [
      makeVerdict(1, { reviewer_note_shown: true }),
      makeVerdict(2, { reviewer_note_shown: true }),
    ];
    const report = renderReport(summarize(verdicts, [makeCase(1), makeCase(2)]), verdicts, META);
    expect(report).toContain("the draft and the reviewer's `expected_answer_note` for that question");
    expect(report).toContain("use only the note printed with the reply it is grading");
    expect(report).toContain("The judge is shown the reviewer's `expected_answer_note` for each question.");
    expect(report).toContain("no longer independent of the log's annotations");
  });

  it("describes the reviewer's pointer when the verdicts record the parts shown", () => {
    const verdicts = [
      makeVerdict(1, { reviewer_note_shown: true, reviewer_note_parts: ["size", "price"] }),
      makeVerdict(2, { reviewer_note_shown: true, reviewer_note_parts: ["ingredient list"] }),
    ];
    const report = renderReport(summarize(verdicts, [makeCase(1), makeCase(2)]), verdicts, META);
    expect(report).toContain(
      "the draft and the reviewer's pointer for that question: the parts of the product page the reviewer's `expected_answer_note` names, not the note's text",
    );
    expect(report).toContain("which parts of the page the reviewer's `expected_answer_note` names");
    expect(report).toContain("not the note's text. Those notes come from the same older snapshot");
    expect(report).toContain("The judge was shown the reviewer's pointer for every reply.");
    expect(report).not.toContain("The judge is shown the reviewer's `expected_answer_note` for each question.");
  });

  it("keeps the older wording for verdicts graded without the note", () => {
    const verdicts = [makeVerdict(1), makeVerdict(2)];
    const report = renderReport(summarize(verdicts, [makeCase(1), makeCase(2)]), verdicts, META);
    expect(report).toContain("It did not see `answerable_from_page` or `expected_answer_note`.");
    expect(report).not.toContain("The judge is shown the reviewer's `expected_answer_note` for each question.");
    expect(report).toContain("never shown to the judge or used as ground truth");
  });
});

describe("findMissingDeferral", () => {
  it("finds a no-answer reply that does not hand the question to the merchant", () => {
    const findings = findMissingDeferral([
      makeVerdict(1, { draft: FALLBACK }),
      makeVerdict(2, { draft: "I can't find that information in the product details provided." }),
      makeVerdict(3, { draft: "Yes, it contains beeswax." }),
      makeVerdict(4, { draft: null }),
    ]);
    expect(findings.map((finding) => finding.question_id)).toEqual(["Q-002"]);
  });

  it("is reported with the replies the judge passed", () => {
    const verdicts = [
      makeVerdict(1, { draft: "I can't find that information in the product details provided." }),
      makeVerdict(2, { draft: FALLBACK }),
    ];
    const report = renderReport(summarize(verdicts, [makeCase(1), makeCase(2)]), verdicts, META);
    expect(report).toContain("## No-Answer Replies");
    expect(report).toContain(`> ${FALLBACK}`);
    expect(report).toContain("the judge passed 1 of them");
    expect(report).toContain(UNANSWERABLE_DEFERRAL);
    expect(report).toContain("send-ready is 1 of 2 (50%) rather than 2 of 2");
    expect(report).toContain("**Rule check:** 1 of the 2 passed replies does not hand the question to the merchant");
  });

  it("caps the table of replies without a deferral", () => {
    const verdicts = Array.from({ length: 30 }, (_, index) =>
      makeVerdict(index + 1, { draft: "I can't find that information in the product details provided." }),
    );
    const cases = verdicts.map((_, index) => makeCase(index + 1));
    const report = renderReport(summarize(verdicts, cases), verdicts, META);
    expect(report).toContain("| Q-025 | PASS |");
    expect(report).not.toContain("| Q-026 | PASS |");
    expect(report).toContain("The table lists the first 25 of 30");
  });

  it("says every no-answer reply defers when they all do", () => {
    const verdicts = [makeVerdict(1, { draft: FALLBACK }), makeVerdict(2, { draft: FALLBACK })];
    const report = renderReport(summarize(verdicts, [makeCase(1), makeCase(2)]), verdicts, META);
    expect(report).toContain("Every reply that says the information is not in the product details also hands the question to the merchant.");
  });
});
