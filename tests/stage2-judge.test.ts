import { APICallError } from "ai";
import { describe, expect, it, beforeEach } from "vitest";
import {
  JUDGE_MODEL_CANDIDATES,
  JudgeConfigError,
  JudgeOutputError,
  computeVerdict,
  isInFlightCreditError,
  isJudgeCategory,
  normalizeVerdict,
  parseJudgeOutput,
  readJudgeConfig,
  resetJudgeModel,
  resolveJudgeModel,
  type JudgeConfig,
} from "@/scripts/stage2/judge";
import { JUDGE_SYSTEM_PROMPT, buildJudgePrompt } from "@/scripts/stage2/rubric";
import { UNANSWERABLE_REPLY } from "@/lib/prompt/template";
import type { JudgeVerdict } from "@/scripts/stage2/types";

function config(overrides: Partial<JudgeConfig> = {}): JudgeConfig {
  return {
    apiKey: "key",
    model: null,
    baseUrl: "https://openrouter.ai/api/v1",
    appTitle: "test",
    appUrl: null,
    ...overrides,
  };
}

const PASSING: JudgeVerdict = {
  groundedness: "PASS",
  accuracy: "PASS",
  merchant_ready: "PASS",
  final_verdict: "PASS",
  reason: "Supported by the ingredient list.",
  hallucination: false,
  failure_category: null,
};

describe("readJudgeConfig", () => {
  it("uses the judge key when it is set", () => {
    const result = readJudgeConfig({ JUDGE_MODEL_API_KEY: "judge-key", OPENROUTER_API_KEY: "drafter-key" });
    expect(result.apiKey).toBe("judge-key");
  });

  it("falls back to the drafter key so one OpenRouter account is enough", () => {
    const result = readJudgeConfig({ OPENROUTER_API_KEY: "drafter-key" });
    expect(result.apiKey).toBe("drafter-key");
  });

  it("fails with a clear message when no key is available", () => {
    expect(() => readJudgeConfig({})).toThrow(JudgeConfigError);
    expect(() => readJudgeConfig({})).toThrow(/JUDGE_MODEL_API_KEY/);
  });

  it("reads the model and base URL overrides", () => {
    const result = readJudgeConfig({
      JUDGE_MODEL_API_KEY: "k",
      JUDGE_MODEL: "openai/gpt-4.1",
      JUDGE_BASE_URL: "https://example.test/api/v1",
    });
    expect(result.model).toBe("openai/gpt-4.1");
    expect(result.baseUrl).toBe("https://example.test/api/v1");
  });

  it("falls back to the drafter base URL and then the default", () => {
    expect(readJudgeConfig({ JUDGE_MODEL_API_KEY: "k", OPENROUTER_BASE_URL: "https://a.test/v1" }).baseUrl).toBe(
      "https://a.test/v1",
    );
    expect(readJudgeConfig({ JUDGE_MODEL_API_KEY: "k" }).baseUrl).toBe("https://openrouter.ai/api/v1");
  });
});

describe("resolveJudgeModel", () => {
  beforeEach(() => {
    resetJudgeModel();
  });

  it("uses JUDGE_MODEL without listing models", async () => {
    const list = async () => {
      throw new Error("should not be called");
    };
    await expect(resolveJudgeModel(config({ model: "openai/gpt-4.1" }), list)).resolves.toBe("openai/gpt-4.1");
  });

  it("picks the first available candidate", async () => {
    const available = new Set(["openai/gpt-4.1", "google/gemini-2.5-flash"]);
    await expect(resolveJudgeModel(config(), async () => available)).resolves.toBe("openai/gpt-4.1");
  });

  it("prefers a model family other than the drafter's", async () => {
    const available = new Set<string>(JUDGE_MODEL_CANDIDATES);
    const chosen = await resolveJudgeModel(config(), async () => available);
    expect(chosen).toBe(JUDGE_MODEL_CANDIDATES[0]);
    expect(chosen.startsWith("openai/")).toBe(false);
  });

  it("fails when no candidate is available", async () => {
    await expect(resolveJudgeModel(config(), async () => new Set(["mistralai/mistral-small"]))).rejects.toThrow(
      JudgeConfigError,
    );
  });
});

describe("parseJudgeOutput", () => {
  it("parses a plain JSON object", () => {
    expect(parseJudgeOutput(JSON.stringify(PASSING))).toEqual(PASSING);
  });

  it("parses a fenced object with surrounding prose", () => {
    const text = `Here is my verdict:\n\`\`\`json\n${JSON.stringify(PASSING)}\n\`\`\`\nDone.`;
    expect(parseJudgeOutput(text)).toEqual(PASSING);
  });

  it("normalises case and string booleans", () => {
    const text = JSON.stringify({
      groundedness: "pass",
      accuracy: "Pass",
      merchant_ready: "FAIL",
      final_verdict: "fail",
      reason: "  The page has the answer.  ",
      hallucination: "false",
      failure_category: "Missing_Answer",
    });
    expect(parseJudgeOutput(text)).toEqual({
      groundedness: "PASS",
      accuracy: "PASS",
      merchant_ready: "FAIL",
      final_verdict: "FAIL",
      reason: "The page has the answer.",
      hallucination: false,
      failure_category: "missing_answer",
    });
  });

  it("treats an unknown category as none", () => {
    const text = JSON.stringify({ ...PASSING, failure_category: "made_up" });
    expect(parseJudgeOutput(text).failure_category).toBeNull();
  });

  it("rejects an answer without the required fields", () => {
    expect(() => parseJudgeOutput('{"groundedness":"PASS"}')).toThrow(JudgeOutputError);
  });

  it("rejects an invalid verdict value", () => {
    expect(() => parseJudgeOutput(JSON.stringify({ ...PASSING, accuracy: "MAYBE" }))).toThrow(JudgeOutputError);
  });

  it("rejects text without a JSON object", () => {
    expect(() => parseJudgeOutput("PASS")).toThrow(JudgeOutputError);
    expect(() => parseJudgeOutput("{not json}")).toThrow(JudgeOutputError);
  });
});

describe("computeVerdict", () => {
  it("passes only when all three criteria pass and nothing was hallucinated", () => {
    expect(computeVerdict(PASSING)).toBe("PASS");
  });

  it("fails on any failed criterion", () => {
    expect(computeVerdict({ ...PASSING, groundedness: "FAIL" })).toBe("FAIL");
    expect(computeVerdict({ ...PASSING, accuracy: "FAIL" })).toBe("FAIL");
    expect(computeVerdict({ ...PASSING, merchant_ready: "FAIL" })).toBe("FAIL");
  });

  it("fails a reply with a hallucination even when the judge passed every criterion", () => {
    expect(computeVerdict({ ...PASSING, hallucination: true })).toBe("FAIL");
  });
});

describe("normalizeVerdict", () => {
  it("keeps a consistent verdict and category", () => {
    const result = normalizeVerdict({ ...PASSING, merchant_ready: "FAIL", final_verdict: "FAIL", failure_category: "poor_wording" });
    expect(result.final_verdict).toBe("FAIL");
    expect(result.failure_category).toBe("poor_wording");
    expect(result.verdict_overridden).toBe(false);
  });

  it("overrides a judge that passed a hallucination", () => {
    const result = normalizeVerdict({ ...PASSING, hallucination: true, failure_category: "hallucinated_ingredient" });
    expect(result.final_verdict).toBe("FAIL");
    expect(result.judge_final_verdict).toBe("PASS");
    expect(result.verdict_overridden).toBe(true);
    expect(result.failure_category).toBe("hallucinated_ingredient");
  });

  it("overrides a judge that failed a reply with every criterion passing", () => {
    const result = normalizeVerdict({ ...PASSING, final_verdict: "FAIL", failure_category: "poor_wording" });
    expect(result.final_verdict).toBe("PASS");
    expect(result.verdict_overridden).toBe(true);
    expect(result.failure_category).toBeNull();
  });

  it("gives a failed reply without a category the category other", () => {
    const result = normalizeVerdict({ ...PASSING, accuracy: "FAIL", final_verdict: "FAIL" });
    expect(result.failure_category).toBe("other");
  });
});

describe("isJudgeCategory", () => {
  it("accepts judge categories and rejects pipeline categories", () => {
    expect(isJudgeCategory("missing_answer")).toBe(true);
    expect(isJudgeCategory("judge_error")).toBe(false);
    expect(isJudgeCategory(null)).toBe(false);
  });
});

describe("judge prompt", () => {
  it("states the approved fallback sentence and the critical failure rule", () => {
    expect(JUDGE_SYSTEM_PROMPT).toContain(UNANSWERABLE_REPLY);
    expect(JUDGE_SYSTEM_PROMPT).toContain("Critical failure rule");
    expect(JUDGE_SYSTEM_PROMPT).toContain('"final_verdict": "PASS" | "FAIL"');
    for (const category of [
      "hallucinated_ingredient",
      "unsupported_allergy_claim",
      "unsupported_free_from_claim",
      "missing_answer",
      "poor_wording",
    ]) {
      expect(JUDGE_SYSTEM_PROMPT).toContain(category);
    }
  });

  it("puts the product data, the question and the draft in the user message", () => {
    const prompt = buildJudgePrompt({
      productData: "Title: Test Balm\nIngredients: Cera Alba (Beeswax)",
      question: "does it have beeswax?",
      draft: "Yes, it contains beeswax.",
    });
    expect(prompt).toContain("PRODUCT PAGE DATA\nTitle: Test Balm");
    expect(prompt).toContain("SHOPPER QUESTION\ndoes it have beeswax?");
    expect(prompt).toContain("DRAFT REPLY\nYes, it contains beeswax.");
  });

  it("carries the product mismatch note only when the question names another product type", () => {
    const input = {
      productData: "Title: Face Serum\nIngredients: Rosa Canina Seed Oil",
      question: "how often should I use this cleansing oil?",
      draft: "I can't find that information in the product details provided.",
    };
    const note =
      "The question says 'cleansing oil', which is a different product type than the page (Face Serum).";
    const withoutNote = buildJudgePrompt(input);
    const withNote = buildJudgePrompt({ ...input, mismatchNote: note });

    expect(withoutNote).not.toContain(note);
    expect(withNote).toContain(`(${note})`);
    expect(withNote.indexOf(note)).toBeGreaterThan(withNote.indexOf("SHOPPER QUESTION"));
    expect(withNote.indexOf(note)).toBeLessThan(withNote.indexOf("DRAFT REPLY"));
  });
});

describe("isInFlightCreditError", () => {
  function apiError(statusCode: number, message: string): APICallError {
    return new APICallError({
      message,
      url: "https://openrouter.ai/api/v1/chat/completions",
      requestBodyValues: {},
      statusCode,
      responseBody: JSON.stringify({ error: { message } }),
    });
  }

  it("recognises the OpenRouter in-flight credit refusal", () => {
    expect(
      isInFlightCreditError(
        apiError(
          402,
          "This request would exceed your available credits given your current in-flight requests. Retry after in-flight requests settle, or add credits.",
        ),
      ),
    ).toBe(true);
  });

  it("ignores other payment and non-payment failures", () => {
    expect(isInFlightCreditError(apiError(402, "Insufficient credits."))).toBe(false);
    expect(isInFlightCreditError(apiError(429, "Rate limit exceeded for in-flight requests."))).toBe(false);
    expect(isInFlightCreditError(new Error("network down"))).toBe(false);
  });
});
