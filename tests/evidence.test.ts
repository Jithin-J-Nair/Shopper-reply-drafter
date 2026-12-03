import { describe, expect, it } from "vitest";
import { formatEvidenceNotes, retrieveEvidence } from "@/lib/retrieval/evidence";
import { getIndex, getProduct } from "@/tests/helpers";

function fields(evidence: { field: string }[]): string[] {
  return evidence.map((item) => item.field);
}

describe("retrieveEvidence", () => {
  it("always identifies the product and explains an absent ingredient", async () => {
    const [index, product] = await Promise.all([getIndex(), getProduct("DSP-022")]);
    const { evidence } = retrieveEvidence(product, "does it contain beeswax?", index);
    expect(fields(evidence)).toEqual(["title", "ingredient_list"]);
    const ingredients = evidence.find((item) => item.field === "ingredient_list");
    expect(ingredients?.reason).toContain('"beeswax" does not appear in the ingredient list');
    expect(ingredients?.excerpt).toBe(product.ingredientList);
  });

  it("names the listed ingredient a common name refers to", async () => {
    const [index, product] = await Promise.all([getIndex(), getProduct("DSP-001")]);
    const { evidence, ingredientTerms } = retrieveEvidence(
      product,
      "does it have vitamin E in it?",
      index,
    );
    expect(ingredientTerms.map((term) => term.term)).toContain("vitamin e");
    const ingredients = evidence.find((item) => item.field === "ingredient_list");
    expect(ingredients?.reason).toContain('"vitamin e" matches the listed ingredient "Tocopherol" (6 of 6)');
  });

  it("includes the allergen statement for cross-contact questions", async () => {
    const [index, product] = await Promise.all([getIndex(), getProduct("DSP-021")]);
    const { evidence } = retrieveEvidence(
      product,
      "is it made in a facility that handles tree nuts?",
      index,
    );
    const allergen = evidence.find((item) => item.field === "allergen_statement");
    expect(allergen?.excerpt).toBe("Made in a facility that also handles tree nuts.");
  });

  it("says so when no allergen statement is provided", async () => {
    const [index, product] = await Promise.all([getIndex(), getProduct("DSP-001")]);
    const { evidence } = retrieveEvidence(product, "is this safe for a nut allergy?", index);
    const allergen = evidence.find((item) => item.field === "allergen_statement");
    expect(allergen?.excerpt).toBe("Not provided");
  });

  it("selects usage instructions for how-to questions", async () => {
    const [index, product] = await Promise.all([getIndex(), getProduct("DSP-001")]);
    const { evidence } = retrieveEvidence(product, "how often should I use it?", index);
    expect(fields(evidence)).toContain("usage_instructions");
    expect(fields(evidence)).not.toContain("price");
  });

  it("selects size and price for size and price questions", async () => {
    const [index, product] = await Promise.all([getIndex(), getProduct("DSP-009")]);
    const { evidence } = retrieveEvidence(product, "how much is the 50ml one?", index);
    expect(fields(evidence)).toContain("size");
    expect(fields(evidence)).toContain("price");
    const price = evidence.find((item) => item.field === "price");
    expect(price?.reason).toContain("no currency unit");
  });

  it("reports an ingredient the catalog never names as not listed", async () => {
    const [index, product] = await Promise.all([getIndex(), getProduct("DSP-006")]);
    const { evidence } = retrieveEvidence(
      product,
      "hi, does this hand cream have argan oil in it?",
      index,
    );
    const ingredients = evidence.find((item) => item.field === "ingredient_list");
    expect(ingredients?.reason).toContain(
      '"argan oil" does not appear in the ingredient list, and the catalog gives no other name for it',
    );
  });
});

describe("formatEvidenceNotes", () => {
  it("writes one line per selected field", async () => {
    const [index, product] = await Promise.all([getIndex(), getProduct("DSP-022")]);
    const { evidence } = retrieveEvidence(product, "does it contain beeswax?", index);
    const notes = formatEvidenceNotes(evidence);
    expect(notes).toContain("Relevant to the shopper's question");
    expect(notes).toContain("Ingredients:");
    expect(notes).toContain(evidence[1]?.reason ?? "");
  });
});
