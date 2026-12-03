import { loadCatalog } from "@/lib/catalog/catalog-repository";
import { buildAliasIndex, type AliasIndex } from "@/lib/ingredients/alias-index";
import type { GenerateArgs, GenerateFn, GenerateResult } from "@/lib/llm/openrouter";
import type { Product } from "@/types/product";

/**
 * Tests run against the real catalog snapshot, because the behaviour that
 * matters (alias resolution, guard decisions) depends on the actual data.
 */

let catalogPromise: Promise<Product[]> | null = null;
let indexPromise: Promise<AliasIndex> | null = null;

export function getCatalog(): Promise<Product[]> {
  catalogPromise ??= loadCatalog();
  return catalogPromise;
}

export function getIndex(): Promise<AliasIndex> {
  indexPromise ??= getCatalog().then(buildAliasIndex);
  return indexPromise;
}

export async function getProduct(productId: string): Promise<Product> {
  const catalog = await getCatalog();
  const product = catalog.find((item) => item.productId === productId);
  if (!product) throw new Error(`Fixture product ${productId} is not in the catalog.`);
  return product;
}

export function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    productId: "TST-001",
    handle: "test-balm",
    title: "Test Balm",
    productType: "Balm",
    vendor: "Test Store",
    price: "10.00",
    size: "50 g",
    description: "A plain balm for testing.",
    ingredientList: "Butyrospermum Parkii (Shea) Butter, Cera Alba (Beeswax), Tocopherol",
    allergenStatement: null,
    usageInstructions: "Apply as needed.",
    pageUrl: "/products/test-balm",
    lastUpdated: "2026-11-01",
    ...overrides,
  };
}

export interface StubGenerator {
  generate: GenerateFn;
  calls: GenerateArgs[];
}

/** A model that always returns the same text and records its calls. */
export function stubGenerator(text: string): StubGenerator {
  const calls: GenerateArgs[] = [];
  const generate: GenerateFn = async (args) => {
    calls.push(args);
    const result: GenerateResult = {
      text,
      modelId: "stub/model",
      latencyMs: 1,
      finishReason: "stop",
      usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 },
    };
    return result;
  };
  return { generate, calls };
}

/** A model that fails the way an upstream provider failure does. */
export function failingGenerator(error: Error): GenerateFn {
  return async () => {
    throw error;
  };
}
