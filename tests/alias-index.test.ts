import { describe, expect, it } from "vitest";
import {
  buildAliasIndex,
  findAskedTerms,
  findIngredientTerms,
  matchIngredientTerm,
  parseIngredientList,
} from "@/lib/ingredients/alias-index";
import { getIndex, getProduct, makeProduct } from "@/tests/helpers";

describe("parseIngredientList", () => {
  it("records positions, INCI keys and catalog common names", () => {
    const entries = parseIngredientList(
      "Butyrospermum Parkii (Shea) Butter, Cera Alba (Beeswax), Tocopherol",
    );
    expect(entries).toHaveLength(3);
    expect(entries[0]).toMatchObject({
      raw: "Butyrospermum Parkii (Shea) Butter",
      inci: "Butyrospermum Parkii Butter",
      key: "butyrospermum parkii butter",
      commonNames: ["shea"],
      position: 1,
    });
    expect(entries[1]).toMatchObject({ key: "cera alba", commonNames: ["beeswax"], position: 2 });
    expect(entries[2]).toMatchObject({ key: "tocopherol", commonNames: [], position: 3 });
  });
});

describe("buildAliasIndex", () => {
  it("derives aliases only from the catalog's parenthetical names", async () => {
    const index = await getIndex();
    const tocopherol = index.groups.get("tocopherol");
    expect(tocopherol?.aliases).toContain("vitamin e");
    const shea = index.groups.get("butyrospermum parkii butter");
    expect(shea?.aliases).toContain("shea");
    // No outside dictionary: a well-known synonym that the catalog never
    // prints stays unknown.
    expect([...index.groups.values()].some((group) => group.aliases.includes("retinol"))).toBe(
      false,
    );
  });

  it("merges spellings of the same substance into one group", () => {
    const index = buildAliasIndex([
      makeProduct({ ingredientList: "Panthenol, Tocopherol" }),
      makeProduct({
        productId: "TST-002",
        ingredientList: "Panthenol (Provitamin B5), Tocopherol (Vitamin E)",
      }),
    ]);
    expect(index.groups.size).toBe(2);
    expect(index.groups.get("panthenol")?.aliases).toEqual(["provitamin b5"]);
    expect(index.groups.get("tocopherol")?.rawListings).toHaveLength(2);
  });
});

describe("matchIngredientTerm", () => {
  it("resolves a catalog common name to the listed ingredient", async () => {
    const index = await getIndex();
    const product = await getProduct("DSP-001");
    const match = matchIngredientTerm(index, product, "vitamin E");
    expect(match.exact).toHaveLength(1);
    expect(match.exact[0]?.entry.raw).toBe("Tocopherol");
    expect(match.exact[0]?.entry.position).toBe(6);
  });

  it("resolves the INCI name itself", async () => {
    const index = await getIndex();
    const product = await getProduct("DSP-001");
    const match = matchIngredientTerm(index, product, "Cera Alba");
    expect(match.exact[0]?.entry.raw).toBe("Cera Alba (Beeswax)");
  });

  it("leaves a name the catalog never uses unresolved", async () => {
    const index = await getIndex();
    const product = await getProduct("DSP-022");
    const match = matchIngredientTerm(index, product, "argan oil");
    expect(match.exact).toHaveLength(0);
    expect(match.partial).toHaveLength(0);
  });

  it("reports a name used elsewhere in the catalog but absent from this product", async () => {
    const index = await getIndex();
    const product = await getProduct("DSP-022");
    const match = matchIngredientTerm(index, product, "beeswax");
    expect(match.exact).toHaveLength(0);
  });
});

describe("findIngredientTerms", () => {
  it("reads a multi-word common name as one term", async () => {
    const index = await getIndex();
    const terms = findIngredientTerms(index, "does it have sweet almond oil in it?");
    expect(terms.map((term) => term.term)).toContain("sweet almond");
    expect(terms.find((term) => term.term === "sweet almond")?.partial).toBe(false);
  });

  it("resolves a wording that ends in a form word", async () => {
    const index = await getIndex();
    const product = await getProduct("DSP-001");
    const match = matchIngredientTerm(index, product, "sweet almond oil");
    expect(match.exact[0]?.entry.raw).toBe("Prunus Amygdalus Dulcis Oil");
  });

  it("never reads the tree nut allergen class as tea tree", async () => {
    const index = await getIndex();
    const terms = findIngredientTerms(index, "does this product contain any tree nuts at all?");
    expect(terms.map((term) => term.term)).not.toContain("tree");
    expect(terms.map((term) => term.term)).not.toContain("tea tree");
  });

  it("expands the abbreviation vit to vitamin", async () => {
    const index = await getIndex();
    const terms = findIngredientTerms(index, "does it have vit e in it?");
    expect(terms.map((term) => term.term)).toContain("vitamin e");
  });

  it("marks ingredient classes the catalog never names", async () => {
    const index = await getIndex();
    const terms = findIngredientTerms(index, "is this paraben free?");
    expect(terms).toContainEqual(
      expect.objectContaining({ term: "parabens", classTerm: true }),
    );
  });
});

describe("findAskedTerms", () => {
  it("reads an ingredient the catalog never names from the question", () => {
    expect(findAskedTerms("hi, does this hand cream have argan oil in it? thanks")).toEqual([
      "argan oil",
    ]);
    expect(findAskedTerms("is there retinol in the night cream and if so how much?")).toEqual([
      "retinol",
    ]);
    expect(findAskedTerms("Does this moisturiser contain glycerin?")).toEqual(["glycerin"]);
    expect(findAskedTerms("hey is vitamin C in this serum?")).toEqual(["vitamin c"]);
  });

  it("ignores broad classes and generic words", () => {
    expect(findAskedTerms("does this product contain any tree nuts at all?")).toEqual([]);
    expect(findAskedTerms("does it have anything in it?")).toEqual([]);
    expect(findAskedTerms("does it come in a pump bottle?")).toEqual([]);
    expect(findAskedTerms("does the balm work in the morning?")).toEqual([]);
    expect(findAskedTerms("is the cream in the set?")).toEqual([]);
  });
});
