import { describe, expect, it } from "vitest";
import { CatalogParseError, parseCatalog } from "@/lib/catalog/schema";
import { parseInboxQuestions } from "@/lib/catalog/inbox-schema";
import { loadCatalog, loadInboxQuestions } from "@/lib/catalog/catalog-repository";
import { getCatalog, getProduct } from "@/tests/helpers";
import { PRODUCT_FIELDS } from "@/types/product";
import { QUESTION_CATEGORIES } from "@/types/inbox";
import { readFile } from "node:fs/promises";
import { CATALOG_FILE, INBOX_FILE } from "@/lib/catalog/catalog-repository";

const HEADER = PRODUCT_FIELDS.join(",");

const VALID_ROW =
  "TST-001,test-balm,Test Balm,Balm,Test Store,10.00,50 g,A plain balm.,\"Aqua, Glycerin\",,Apply as needed.,/products/test-balm,2026-11-01";

describe("parseCatalog", () => {
  it("maps every column and turns an empty allergen cell into null", () => {
    const [product] = parseCatalog(`${HEADER}\n${VALID_ROW}\n`);
    expect(product).toEqual({
      productId: "TST-001",
      handle: "test-balm",
      title: "Test Balm",
      productType: "Balm",
      vendor: "Test Store",
      price: "10.00",
      size: "50 g",
      description: "A plain balm.",
      ingredientList: "Aqua, Glycerin",
      allergenStatement: null,
      usageInstructions: "Apply as needed.",
      pageUrl: "/products/test-balm",
      lastUpdated: "2026-11-01",
    });
  });

  it("rejects a missing column", () => {
    expect(() => parseCatalog("product_id,title\nTST-001,Test\n")).toThrow(CatalogParseError);
  });

  it("rejects a duplicate product id and names the line", () => {
    expect(() => parseCatalog(`${HEADER}\n${VALID_ROW}\n${VALID_ROW}\n`)).toThrow(
      /line 3: duplicate product_id TST-001/,
    );
  });

  it("rejects a price that is not a plain amount", () => {
    const row = VALID_ROW.replace(",10.00,", ",$10.00,");
    expect(() => parseCatalog(`${HEADER}\n${row}\n`)).toThrow(/line 2 \(TST-001\): price/);
  });
});

describe("the attached catalog snapshot", () => {
  it("has 40 products with the schema the app was built on", async () => {
    const catalog = await getCatalog();
    expect(catalog).toHaveLength(40);
    expect(catalog[0]?.productId).toBe("DSP-001");
    expect(catalog.at(-1)?.productId).toBe("DSP-040");
    expect(catalog.filter((product) => product.allergenStatement === null)).toHaveLength(6);
  });

  it("keeps quoted ingredient lists intact", async () => {
    const product = await getProduct("DSP-001");
    expect(product.ingredientList).toContain("Butyrospermum Parkii (Shea) Butter, ");
    expect(product.ingredientList.split(",").length).toBeGreaterThan(3);
  });

  it("keeps the price as the raw catalog string", async () => {
    const product = await getProduct("DSP-001");
    expect(product.price).toBe("18.00");
  });

  it("is cached between calls", async () => {
    expect(await loadCatalog()).toBe(await loadCatalog());
  });

  it("parses the file from disk identically", async () => {
    const text = await readFile(CATALOG_FILE, "utf8");
    expect(parseCatalog(text)).toHaveLength(40);
  });
});

describe("the attached inbox log", () => {
  it("has 120 questions in the known categories", async () => {
    const questions = await loadInboxQuestions();
    expect(questions).toHaveLength(120);
    for (const question of questions) {
      expect(QUESTION_CATEGORIES).toContain(question.category);
    }
  });

  it("parses the file from disk identically", async () => {
    const text = await readFile(INBOX_FILE, "utf8");
    expect(parseInboxQuestions(text)).toHaveLength(120);
  });
});
