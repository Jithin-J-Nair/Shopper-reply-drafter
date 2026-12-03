import { describe, expect, it } from "vitest";
import { detectProductMismatch, resolveProduct } from "@/lib/retrieval/product-resolution";
import { getCatalog, getIndex, getProduct } from "@/tests/helpers";

describe("resolveProduct", () => {
  it("uses an explicit product id first", async () => {
    const [catalog, index] = await Promise.all([getCatalog(), getIndex()]);
    const { product, resolution } = resolveProduct(
      catalog,
      { productId: "DSP-012", question: "is the DSP-004 balm nut free?" },
      index,
    );
    expect(product?.productId).toBe("DSP-012");
    expect(resolution.source).toBe("explicit");
  });

  it("finds a product id written in the question", async () => {
    const [catalog, index] = await Promise.all([getCatalog(), getIndex()]);
    const { product, resolution } = resolveProduct(
      catalog,
      { question: "is the DSP-012 balm nut free??" },
      index,
    );
    expect(product?.productId).toBe("DSP-012");
    expect(resolution.source).toBe("id_in_question");
  });

  it("prefers the longest matching name", async () => {
    const [catalog, index] = await Promise.all([getCatalog(), getIndex()]);
    const { product, resolution } = resolveProduct(
      catalog,
      { question: "Does the Calendula Healing Balm Light have coconut oil in it?" },
      index,
    );
    // "Calendula Healing Balm" is also a product, so the shorter name must
    // not win.
    expect(product?.productId).toBe("DSP-004");
    // Every handle in this catalog is its title, so the handle lookup is the
    // one that fires.
    expect(resolution.source).toBe("handle_in_question");
  });

  it("matches a title whose words differ from the handle", async () => {
    const [index] = await Promise.all([getIndex()]);
    const catalog = [
      {
        ...(await getProduct("DSP-001")),
        productId: "TST-001",
        handle: "winter-hand-balm",
      },
    ];
    const { product, resolution } = resolveProduct(
      catalog,
      { question: "is the Calendula Healing Balm good for winter hands?" },
      index,
    );
    expect(product?.productId).toBe("TST-001");
    expect(resolution.source).toBe("title_in_question");
  });

  it("falls back to keywords when the match is clear", async () => {
    const [catalog, index] = await Promise.all([getCatalog(), getIndex()]);
    const { product, resolution } = resolveProduct(
      catalog,
      { question: "how much is the niacinamide serum?" },
      index,
    );
    expect(product?.productId).toBe("DSP-014");
    expect(resolution.source).toBe("keyword");
    expect(resolution.confidence).toBeGreaterThan(0);
  });

  it("returns candidates instead of guessing", async () => {
    const [catalog, index] = await Promise.all([getCatalog(), getIndex()]);
    const { product, resolution } = resolveProduct(
      catalog,
      { question: "hi, can you help me with my order?" },
      index,
    );
    expect(product).toBeNull();
    expect(resolution.source).toBe("none");
  });

  it("does not resolve an unknown explicit id", async () => {
    const [catalog, index] = await Promise.all([getCatalog(), getIndex()]);
    const { product } = resolveProduct(catalog, { productId: "DSP-999", question: "hello" }, index);
    expect(product).toBeNull();
  });
});

describe("detectProductMismatch", () => {
  it("warns when the shopper names another kind of product", async () => {
    const [index, product] = await Promise.all([getIndex(), getProduct("DSP-018")]);
    const mismatch = detectProductMismatch("does this hand balm have lanolin in it?", product, index);
    expect(mismatch?.mentionedTypes).toEqual(["balm"]);
  });

  it("does not warn when the type word belongs to the selected product", async () => {
    const [index, product] = await Promise.all([getIndex(), getProduct("DSP-001")]);
    expect(detectProductMismatch("is there almond oil in this balm?", product, index)).toBeNull();
  });

  it("does not read an ingredient name as a product type", async () => {
    const [index, product] = await Promise.all([getIndex(), getProduct("DSP-017")]);
    expect(
      detectProductMismatch("what essential oils are actually in the scent?", product, index),
    ).toBeNull();
    const sheaProduct = await getProduct("DSP-022");
    expect(detectProductMismatch("does the shea butter have beeswax?", sheaProduct, index)).toBeNull();
  });

  it("warns for a product type the selected product is not", async () => {
    const [index, product] = await Promise.all([getIndex(), getProduct("DSP-031")]);
    const mismatch = detectProductMismatch("does the body scrub have linalool?", product, index);
    expect(mismatch?.mentionedTypes).toEqual(["scrub"]);
  });
});
