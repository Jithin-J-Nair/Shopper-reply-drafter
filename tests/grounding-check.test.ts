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

describe("checkGrounding: claims of absence", () => {
  it("fails a draft that says the product does not contain something", async () => {
    for (const draft of [
      "It does not contain nuts.",
      "It does not contain tree nuts.",
      "There are no tree nuts in this product.",
      "It has no nuts.",
    ]) {
      const decision = await check("DSP-001", "does it contain tree nuts?", draft);
      expect(decision.passed, draft).toBe(false);
      expect(decision.reason, draft).toBe("absence_claim");
    }
  });

  it("fails on a product that lists sweet almond oil", async () => {
    const decision = await check("DSP-001", "does it contain tree nuts?", "It does not contain nuts.");
    expect(decision.reason).toBe("absence_claim");
    expect(decision.flaggedTerms).toContain("nuts");
  });

  it("fails a claim that an unlisted ingredient is not in the product", async () => {
    const decision = await check("DSP-022", "does it contain beeswax?", "It does not contain beeswax.");
    expect(decision.passed).toBe(false);
    expect(decision.reason).toBe("absence_claim");
  });

  it("fails even when the record mentions the allergen only in a facility statement", async () => {
    const decision = await check(
      "DSP-021",
      "does it contain tree nuts?",
      "It does not contain tree nuts.",
    );
    expect(decision.reason).toBe("absence_claim");
    expect(decision.flaggedTerms).toContain("does not contain tree nuts");
  });

  it("fails when the record lists the ingredient", async () => {
    const decision = await check(
      "DSP-018",
      "does it contain fragrance?",
      "It does not contain fragrance.",
    );
    expect(decision.reason).toBe("absence_claim");
  });

  it("passes when the record itself states the absence", async () => {
    expect((await check("DSP-014", "does it contain fragrance?", "It does not contain fragrance.")).passed).toBe(true);
    expect((await check("DSP-014", "does it contain fragrance?", "It does not contain essential oils.")).passed).toBe(true);
    expect((await check("DSP-014", "does it contain fragrance?", "It is free from essential oils.")).passed).toBe(true);
    expect((await check("DSP-014", "does it contain fragrance?", "It does not contain nuts.")).reason).toBe(
      "absence_claim",
    );
  });

  it("keeps the not-listed phrasing", async () => {
    for (const draft of [
      "Tree nuts are not listed in the ingredient list.",
      "The ingredient list does not include tree nuts.",
      "The product details do not say whether it contains tree nuts.",
    ]) {
      const decision = await check("DSP-001", "does it contain tree nuts?", draft);
      expect(decision.passed, draft).toBe(true);
    }
  });

  it("keeps statements about a missing allergen statement", async () => {
    for (const draft of [
      "This product does not have an allergen statement.",
      "There is no allergen statement for this product.",
      "The product details do not include an allergen statement.",
    ]) {
      const decision = await check("DSP-001", "does it have an allergen statement?", draft);
      expect(decision.passed, draft).toBe(true);
    }
  });

  it("fails a claim that a size is not available, and keeps the listed size", async () => {
    expect((await check("DSP-009", "do you have it in 60ml?", "We do not have it in 60ml.")).reason).toBe(
      "absence_claim",
    );
    expect(
      (await check("DSP-009", "do you have it in 60ml?", "The size listed is 4.5 g, not 60ml.")).passed,
    ).toBe(true);
  });

  it("allows a negated sentence that is not a claim of absence", async () => {
    for (const draft of [
      "It does not have to be used every day.",
      "You do not need to use it every day.",
      "There is no need to use it every day.",
    ]) {
      const decision = await check("DSP-001", "do I need to use it every day?", draft);
      expect(decision.passed, draft).toBe(true);
    }
  });

  it("replaces a negated instruction the record does not contain", async () => {
    const decision = await check(
      "DSP-001",
      "can I use it on broken skin?",
      "Do not use on broken skin.",
    );
    expect(decision.passed).toBe(false);
    expect(decision.reason).toBe("absence_claim");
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
