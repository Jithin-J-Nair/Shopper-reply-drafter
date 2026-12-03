import { describe, expect, it } from "vitest";
import { checkGrounding } from "@/lib/guardrails/grounding-check";
import { UNANSWERABLE_REPLY } from "@/lib/prompt/template";
import { getIndex, getProduct } from "@/tests/helpers";

async function check(productId: string, question: string, draft: string) {
  const [index, product] = await Promise.all([getIndex(), getProduct(productId)]);
  return checkGrounding({ draft, product, question, aliasIndex: index });
}

describe("checkGrounding: drafts that stay inside the record", () => {
  it("passes a draft that quotes the ingredient list", async () => {
    const decision = await check(
      "DSP-001",
      "does the Calendula Healing Balm contain beeswax?",
      "Yes. The ingredients are Butyrospermum Parkii (Shea) Butter, Prunus Amygdalus Dulcis Oil, Cera Alba (Beeswax), Calendula Officinalis Flower Extract, Helianthus Annuus (Sunflower) Seed Oil and Tocopherol. Beeswax is listed as Cera Alba.",
    );
    expect(decision.passed).toBe(true);
    expect(decision.supportingFields).toContain("ingredient_list");
  });

  it("passes a draft that says an asked ingredient is not listed", async () => {
    const decision = await check(
      "DSP-022",
      "does it contain beeswax?",
      "The ingredients are Butyrospermum Parkii (Shea) Butter, Cocos Nucifera (Coconut) Oil, Theobroma Cacao (Cocoa) Seed Butter, Simmondsia Chinensis (Jojoba) Seed Oil, Citrus Aurantium Dulcis (Orange) Peel Oil, Tocopherol and Limonene. Beeswax is not listed in the product details.",
    );
    expect(decision.passed).toBe(true);
  });

  it("passes a price without a currency unit", async () => {
    const decision = await check("DSP-001", "how much is it?", "The price is 18.00.");
    expect(decision.passed).toBe(true);
  });

  it("passes a free-from statement the record itself makes", async () => {
    const decision = await check("DSP-014", "is it fragrance free?", "Yes, it is fragrance-free.");
    expect(decision.passed).toBe(true);
  });

  it("allows the shopper's first name when they introduced themselves", async () => {
    const decision = await check(
      "DSP-001",
      "Hi, I'm Sarah. Does it contain beeswax?",
      "Hi Sarah, beeswax is listed as Cera Alba.",
    );
    expect(decision.passed).toBe(true);
  });
});

describe("checkGrounding: drafts that leave the record", () => {
  it("fails a certification claim", async () => {
    const decision = await check("DSP-022", "is it vegan?", "Yes, it is vegan.");
    expect(decision.passed).toBe(false);
    expect(decision.reason).toBe("unsupported_claim");
    expect(decision.flaggedTerms).toContain("vegan");
  });

  it("fails a shipping claim even when the shopper asked about shipping", async () => {
    const decision = await check("DSP-001", "do you ship to canada?", "Yes, we ship to Canada.");
    expect(decision.reason).toBe("unsupported_claim");
  });

  it("fails a free-from statement the record does not make", async () => {
    const decision = await check("DSP-022", "is it fragrance free?", "Yes, it is fragrance-free.");
    expect(decision.passed).toBe(false);
    expect(decision.reason).toBe("unsupported_free_from");
  });

  it("fails a currency unit the data does not provide", async () => {
    expect((await check("DSP-001", "how much is it?", "It costs $18.00.")).reason).toBe(
      "unsupported_currency",
    );
    expect((await check("DSP-001", "how much is it?", "It costs 18.00 dollars.")).reason).toBe(
      "unsupported_currency",
    );
  });

  it("fails an invented ingredient", async () => {
    const decision = await check("DSP-022", "what is in it?", "It contains argan oil.");
    expect(decision.passed).toBe(false);
    expect(decision.reason).toBe("unsupported_term");
    expect(decision.flaggedTerms).toContain("argan");
  });

  it("fails a number the record does not contain", async () => {
    const decision = await check("DSP-001", "how often should I use it?", "Use it 3 times a day.");
    expect(decision.reason).toBe("unsupported_term");
    expect(decision.flaggedTerms).toContain("3");
  });

  it("fails a name the shopper never gave", async () => {
    const decision = await check("DSP-001", "does it contain beeswax?", "Hi Sarah, yes.");
    expect(decision.reason).toBe("unsupported_term");
    expect(decision.flaggedTerms).toContain("sarah");
  });

  it("fails a hedged refusal that is not the exact fallback sentence", async () => {
    const decision = await check("DSP-001", "is it vegan?", "I'm not sure, I don't have that information.");
    expect(decision.reason).toBe("soft_refusal");
  });

  it("reports the exact fallback sentence so the service can normalise it", async () => {
    const decision = await check("DSP-001", "is it vegan?", UNANSWERABLE_REPLY);
    expect(decision.reason).toBe("abstention_phrase");
  });
});
