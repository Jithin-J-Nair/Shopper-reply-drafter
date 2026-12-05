import { describe, expect, it } from "vitest";
import { loadStage2Cases, toPromptfooTest } from "@/scripts/stage2/dataset";
import { draftOutcomeFromRecord, draftOutcomeFromResponse } from "@/scripts/stage2/drafter";
import { buildProductData, judgeInputFor, mismatchNote, readJudgeBatchSize } from "@/scripts/stage2/grade";
import { UNANSWERABLE_REPLY } from "@/lib/prompt/template";
import { getIndex, makeProduct } from "./helpers";
import type { DraftResponse } from "@/types/draft";
import type { Stage2Case } from "@/scripts/stage2/types";

const FALLBACK = UNANSWERABLE_REPLY;

function makeCase(overrides: Partial<Stage2Case> = {}): Stage2Case {
  return {
    questionId: "Q-001",
    productId: "DSP-001",
    question: "does it have beeswax?",
    category: "ingredient",
    answerableFromPage: true,
    expectedAnswerNote: null,
    product: makeProduct({ productId: "DSP-001" }),
    ...overrides,
  };
}

function makeResponse(overrides: Partial<DraftResponse> = {}): DraftResponse {
  return {
    status: "answered",
    draft: "Yes, it contains beeswax.",
    question: "does it have beeswax?",
    product: makeProduct({ productId: "DSP-001" }),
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
        supportingFields: ["ingredient_list"],
      },
      mismatch: null,
    },
    model: { id: "openai/gpt-4o-mini", latencyMs: 700, finishReason: "stop", usage: null },
    prompt: null,
    error: null,
    ...overrides,
  };
}

describe("loadStage2Cases", () => {
  it("joins every inbox question to a product in the catalog", async () => {
    const cases = await loadStage2Cases();
    expect(cases).toHaveLength(120);
    expect(new Set(cases.map((testCase) => testCase.questionId)).size).toBe(120);
    for (const testCase of cases) {
      expect(testCase.product.productId).toBe(testCase.productId);
      expect(testCase.question.length).toBeGreaterThan(0);
    }
  });

  it("builds promptfoo variables with string values", () => {
    const test = toPromptfooTest(makeCase());
    expect(test.description).toBe("Q-001 · DSP-001 · ingredient");
    expect(test.vars).toEqual({
      question_id: "Q-001",
      product_id: "DSP-001",
      question_text: "does it have beeswax?",
      question_category: "ingredient",
      answerable_from_page: "true",
    });
  });
});

describe("buildProductData", () => {
  it("gives the judge the same product data block the drafter receives", async () => {
    const [first] = await loadStage2Cases();
    expect(first).toBeDefined();
    if (!first) return;
    const productData = await buildProductData(first);
    expect(productData).toContain(`Title: ${first.product.title}`);
    expect(productData).toContain(`Ingredients: ${first.product.ingredientList}`);
    expect(productData).toContain("Allergen statement:");
    expect(productData).toContain("Relevant to the shopper's question");
  });
});

describe("judgeInputFor", () => {
  it("gives the judge the reviewer's note for the question", async () => {
    const testCase = (await loadStage2Cases()).find((item) => item.expectedAnswerNote !== null);
    expect(testCase).toBeDefined();
    if (!testCase) return;
    const input = await judgeInputFor(testCase, FALLBACK);
    expect(input.reviewerNote).toBe(testCase.expectedAnswerNote);
    expect(input.draft).toBe(FALLBACK);
    expect(input.question).toBe(testCase.question);
  });
});

describe("draftOutcomeFromResponse", () => {
  it("records a model reply that passed the grounding check", () => {
    const outcome = draftOutcomeFromResponse(makeCase(), makeResponse());
    expect(outcome.source).toBe("model");
    expect(outcome.draft).toBe("Yes, it contains beeswax.");
    expect(outcome.drafter_model).toBe("openai/gpt-4o-mini");
  });

  it("records a pre-flight refusal", () => {
    const outcome = draftOutcomeFromResponse(
      makeCase(),
      makeResponse({
        status: "unanswerable",
        draft: FALLBACK,
        guard: {
          preflight: {
            enabled: true,
            triggered: true,
            topicId: "shipping",
            topicLabel: "Shipping and delivery",
            trigger: "shipping",
            detail: "The catalog has no shipping or delivery information.",
          },
          grounding: null,
          mismatch: null,
        },
        model: null,
      }),
    );
    expect(outcome.source).toBe("preflight");
    expect(outcome.preflight_topic).toBe("shipping");
  });

  it("separates the model's own abstention from a draft the guard replaced", () => {
    const abstained = draftOutcomeFromResponse(
      makeCase(),
      makeResponse({
        status: "unanswerable",
        draft: FALLBACK,
        guard: {
          preflight: makeResponse().guard.preflight,
          grounding: {
            enabled: true,
            passed: false,
            reason: "abstention_phrase",
            flaggedTerms: [],
            supportingFields: [],
          },
          mismatch: null,
        },
      }),
    );
    expect(abstained.source).toBe("model_fallback");

    const replaced = draftOutcomeFromResponse(
      makeCase(),
      makeResponse({
        status: "unanswerable",
        draft: FALLBACK,
        guard: {
          preflight: makeResponse().guard.preflight,
          grounding: {
            enabled: true,
            passed: false,
            reason: "unsupported_term",
            flaggedTerms: ["comes"],
            supportingFields: [],
          },
          mismatch: null,
        },
      }),
    );
    expect(replaced.source).toBe("guard_replaced");
    expect(replaced.flagged_terms).toEqual(["comes"]);
  });

  it("records an error when no reply was produced", () => {
    const outcome = draftOutcomeFromResponse(
      makeCase(),
      makeResponse({
        status: "error",
        draft: null,
        error: { code: "upstream_error", message: "The model provider rejected the request" },
        model: null,
      }),
    );
    expect(outcome.source).toBe("error");
    expect(outcome.error).toBe("The model provider rejected the request");
  });

  it("keeps the product-type mismatch warning", () => {
    const outcome = draftOutcomeFromResponse(
      makeCase(),
      makeResponse({
        guard: {
          ...makeResponse().guard,
          mismatch: { mentionedTypes: ["balm"], detail: "The shopper's message mentions \"balm\"..." },
        },
      }),
    );
    expect(outcome.product_mismatch).toEqual(["balm"]);
  });
});

describe("draftOutcomeFromRecord", () => {
  it("maps a replayed eval record", () => {
    const outcome = draftOutcomeFromRecord(makeCase(), {
      question_id: "Q-001",
      status: "unanswerable",
      draft: FALLBACK,
      preflight_topic: null,
      grounding_passed: false,
      grounding_reason: "abstention_phrase",
      flagged_terms: [],
      mismatch: null,
      model: "openai/gpt-4o-mini",
      latency_ms: 650,
      error: null,
    });
    expect(outcome.source).toBe("model_fallback");
    expect(outcome.latency_ms).toBe(650);
  });

  it("treats a record without a draft as an error", () => {
    const outcome = draftOutcomeFromRecord(makeCase(), {
      question_id: "Q-001",
      status: "error",
      draft: null,
      preflight_topic: null,
      grounding_passed: null,
      grounding_reason: null,
      flagged_terms: [],
      mismatch: null,
      model: null,
      latency_ms: null,
      error: "The model call failed.",
    });
    expect(outcome.source).toBe("error");
    expect(outcome.error).toBe("The model call failed.");
  });
});

describe("mismatchNote", () => {
  it("is null when the question names no other product type", async () => {
    expect(mismatchNote(makeCase({ question: "does it have beeswax?" }), await getIndex())).toBeNull();
  });

  it("names the mentioned type and the page's product when the question does", async () => {
    const note = mismatchNote(
      makeCase({
        question: "is this cleansing oil fragrance free?",
        product: makeProduct({ productId: "DSP-012", title: "Rosehip Face Serum", productType: "Face Serum" }),
      }),
      await getIndex(),
    );
    expect(note).toContain('"oil"');
    expect(note).toContain("a Face Serum (Rosehip Face Serum)");
    expect(note).toContain("The question is about the product on this page.");
  });
});

describe("readJudgeBatchSize", () => {
  it("defaults to one judge call per reply", () => {
    expect(readJudgeBatchSize({})).toBe(1);
    expect(readJudgeBatchSize({ STAGE2_JUDGE_BATCH_SIZE: " 6 " })).toBe(6);
  });

  it("rejects anything that is not a whole number from 1 to 20", () => {
    for (const value of ["0", "2.5", "21", "six"]) {
      expect(() => readJudgeBatchSize({ STAGE2_JUDGE_BATCH_SIZE: value })).toThrow(
        "STAGE2_JUDGE_BATCH_SIZE",
      );
    }
  });
});
