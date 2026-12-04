import { describe, expect, it } from "vitest";
import { createDraft, MAX_QUESTION_LENGTH } from "@/lib/draft-service";
import { readConfig } from "@/lib/config";
import { LlmConfigError, LlmUpstreamError } from "@/lib/llm/openrouter";
import { UNANSWERABLE_OPENING, UNANSWERABLE_REPLY } from "@/lib/prompt/template";
import {
  failingGenerator,
  getCatalog,
  getIndex,
  stubGenerator,
} from "@/tests/helpers";
import type { DraftDependencies } from "@/lib/draft-service";

const config = readConfig({});

async function deps(overrides: DraftDependencies = {}): Promise<DraftDependencies> {
  const [catalog, aliasIndex] = await Promise.all([getCatalog(), getIndex()]);
  return { catalog, aliasIndex, config, ...overrides };
}

const GROUNDED_DRAFT =
  "Yes. The ingredients are Butyrospermum Parkii (Shea) Butter, Prunus Amygdalus Dulcis Oil, Cera Alba (Beeswax), Calendula Officinalis Flower Extract, Helianthus Annuus (Sunflower) Seed Oil and Tocopherol. Beeswax is listed as Cera Alba.";

describe("createDraft: answered", () => {
  it("returns a grounded draft with its evidence and prompt", async () => {
    const model = stubGenerator(GROUNDED_DRAFT);
    const response = await createDraft(
      { question: "does the Calendula Healing Balm contain beeswax?", productId: "DSP-001" },
      await deps({ generate: model.generate }),
    );

    expect(response.status).toBe("answered");
    expect(response.draft).toBe(GROUNDED_DRAFT);
    expect(response.product?.productId).toBe("DSP-001");
    expect(response.resolution.source).toBe("explicit");
    expect(response.evidence.map((item) => item.field)).toContain("ingredient_list");
    expect(response.guard.preflight.triggered).toBe(false);
    expect(response.guard.grounding?.passed).toBe(true);
    expect(response.model?.id).toBe("stub/model");
    expect(response.prompt?.user).toContain("Shopper Question:");
    expect(model.calls).toHaveLength(1);
  });

  it("cleans a prefixed and quoted model reply", async () => {
    const model = stubGenerator(`Draft Reply: "${GROUNDED_DRAFT}"`);
    const response = await createDraft(
      { question: "does the Calendula Healing Balm contain beeswax?", productId: "DSP-001" },
      await deps({ generate: model.generate }),
    );
    expect(response.draft).toBe(GROUNDED_DRAFT);
  });

  it("detects the product from the question", async () => {
    const model = stubGenerator(GROUNDED_DRAFT);
    const response = await createDraft(
      { question: "does the Calendula Healing Balm contain beeswax?" },
      await deps({ generate: model.generate }),
    );
    expect(response.product?.productId).toBe("DSP-001");
    // The handle and the title are the same words for this product, so either
    // lookup can be the one that matches.
    expect(["handle_in_question", "title_in_question"]).toContain(response.resolution.source);
  });
});

describe("createDraft: unanswerable", () => {
  it("refuses an unsupported topic without calling the model", async () => {
    const model = stubGenerator(GROUNDED_DRAFT);
    const response = await createDraft(
      { question: "do you ship to canada?", productId: "DSP-001" },
      await deps({ generate: model.generate }),
    );

    expect(response.status).toBe("unanswerable");
    expect(response.draft).toBe(UNANSWERABLE_REPLY);
    expect(response.guard.preflight.triggered).toBe(true);
    expect(response.guard.preflight.topicId).toBe("shipping");
    expect(model.calls).toHaveLength(0);
  });

  it("replaces a draft that fails the grounding check", async () => {
    const model = stubGenerator("Yes, it is vegan and it ships free.");
    const response = await createDraft(
      { question: "what ingredients are in it?", productId: "DSP-022" },
      await deps({ generate: model.generate }),
    );

    expect(response.status).toBe("unanswerable");
    expect(response.draft).toBe(UNANSWERABLE_REPLY);
    expect(response.guard.grounding?.passed).toBe(false);
    expect(response.guard.grounding?.reason).toBe("unsupported_claim");
    expect(response.guard.grounding?.flaggedTerms).toContain("vegan");
    expect(model.calls).toHaveLength(1);
  });

  it("replaces a claim that the product does not contain something", async () => {
    const model = stubGenerator("It does not contain tree nuts.");
    const response = await createDraft(
      { question: "does it contain tree nuts?", productId: "DSP-001" },
      await deps({ generate: model.generate }),
    );

    expect(response.status).toBe("unanswerable");
    expect(response.draft).toBe(UNANSWERABLE_REPLY);
    expect(response.guard.grounding?.reason).toBe("absence_claim");
    expect(model.calls).toHaveLength(1);
  });

  it("normalises the model's own fallback sentence", async () => {
    const model = stubGenerator(UNANSWERABLE_REPLY);
    const response = await createDraft(
      { question: "what is the country of origin?", productId: "DSP-022" },
      await deps({ generate: model.generate, config: { ...config, preflightGuard: false } }),
    );
    expect(response.status).toBe("unanswerable");
    expect(response.draft).toBe(UNANSWERABLE_REPLY);
  });

  it("adds the deferral when the model leaves it out", async () => {
    const model = stubGenerator(UNANSWERABLE_OPENING);
    const response = await createDraft(
      { question: "what is the country of origin?", productId: "DSP-022" },
      await deps({ generate: model.generate, config: { ...config, preflightGuard: false } }),
    );
    expect(response.status).toBe("unanswerable");
    expect(response.draft).toBe(UNANSWERABLE_REPLY);
    expect(response.guard.grounding?.reason).toBe("abstention_phrase");
  });

  it("keeps the draft when the grounding check is switched off", async () => {
    const model = stubGenerator("Yes, it is vegan.");
    const response = await createDraft(
      { question: "what ingredients are in it?", productId: "DSP-022" },
      await deps({ generate: model.generate, config: { ...config, groundingCheck: false } }),
    );
    expect(response.status).toBe("answered");
    expect(response.draft).toBe("Yes, it is vegan.");
    expect(response.guard.grounding?.enabled).toBe(false);
  });
});

describe("createDraft: dry run", () => {
  it("builds the prompt and runs the guards without a model call", async () => {
    const model = stubGenerator(GROUNDED_DRAFT);
    const response = await createDraft(
      { question: "does it contain beeswax?", productId: "DSP-022", dryRun: true },
      await deps({ generate: model.generate }),
    );
    expect(response.status).toBe("dry_run");
    expect(response.draft).toBeNull();
    expect(response.prompt?.system).toContain("You are a Shopify Inbox assistant");
    expect(response.evidence.length).toBeGreaterThan(0);
    expect(model.calls).toHaveLength(0);
  });

  it("shows the fallback sentence when the pre-flight check refuses", async () => {
    const response = await createDraft(
      { question: "what is your return policy?", productId: "DSP-022", dryRun: true },
      await deps(),
    );
    expect(response.status).toBe("dry_run");
    expect(response.draft).toBe(UNANSWERABLE_REPLY);
  });
});

describe("createDraft: failures", () => {
  it("reports a missing API key", async () => {
    const response = await createDraft(
      { question: "does it contain beeswax?", productId: "DSP-022" },
      await deps(),
    );
    expect(response.status).toBe("error");
    expect(response.error?.code).toBe("missing_api_key");
  });

  it("reports an upstream failure", async () => {
    const response = await createDraft(
      { question: "does it contain beeswax?", productId: "DSP-022" },
      await deps({ generate: failingGenerator(new LlmUpstreamError("provider down")) }),
    );
    expect(response.status).toBe("error");
    expect(response.error?.code).toBe("upstream_error");
    expect(response.error?.message).toBe("provider down");
  });

  it("reports an empty model reply", async () => {
    const response = await createDraft(
      { question: "does it contain beeswax?", productId: "DSP-022" },
      await deps({ generate: stubGenerator("   ").generate }),
    );
    expect(response.status).toBe("error");
    expect(response.error?.code).toBe("empty_draft");
  });

  it("rejects an empty question", async () => {
    const response = await createDraft({ question: "   " }, await deps());
    expect(response.status).toBe("error");
    expect(response.error?.code).toBe("invalid_request");
  });

  it("rejects a question over the length limit", async () => {
    const response = await createDraft(
      { question: "a".repeat(MAX_QUESTION_LENGTH + 1) },
      await deps(),
    );
    expect(response.error?.code).toBe("invalid_request");
  });

  it("treats a configuration error from the LLM service as a missing key", async () => {
    const response = await createDraft(
      { question: "does it contain beeswax?", productId: "DSP-022" },
      await deps({ generate: failingGenerator(new LlmConfigError("no key")) }),
    );
    expect(response.error?.code).toBe("missing_api_key");
  });
});

describe("createDraft: product resolution", () => {
  it("asks for a product when the question does not identify one", async () => {
    const model = stubGenerator(GROUNDED_DRAFT);
    const response = await createDraft(
      { question: "hi, can you help me with my order?" },
      await deps({ generate: model.generate }),
    );
    expect(response.status).toBe("needs_product");
    expect(response.draft).toBeNull();
    expect(response.product).toBeNull();
    expect(model.calls).toHaveLength(0);
  });

  it("reports an explicit product id that is not in the catalog", async () => {
    const response = await createDraft(
      { question: "does it contain beeswax?", productId: "DSP-999" },
      await deps(),
    );
    expect(response.status).toBe("needs_product");
    expect(response.error?.code).toBe("invalid_request");
  });

  it("flags a mismatch between the shopper's wording and the product", async () => {
    const model = stubGenerator("Lanolin is not listed in the product details.");
    const response = await createDraft(
      { question: "does this hand balm have lanolin in it?", productId: "DSP-018" },
      await deps({ generate: model.generate }),
    );
    expect(response.guard.mismatch?.mentionedTypes).toEqual(["balm"]);
  });
});
