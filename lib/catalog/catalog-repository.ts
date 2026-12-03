import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseCatalog } from "@/lib/catalog/schema";
import { parseInboxQuestions } from "@/lib/catalog/inbox-schema";
import type { Product } from "@/types/product";
import type { ShopperQuestion } from "@/types/inbox";

/**
 * Reads the attached data files from `data/` and caches the parsed result for
 * the lifetime of the server process.
 *
 * The files are read at request time (not bundled), so replacing the snapshot
 * only needs a server restart. `outputFileTracingIncludes` in `next.config.ts`
 * keeps the CSVs in serverless bundles.
 */

const DATA_DIR = path.join(process.cwd(), "data");

export const CATALOG_FILE = path.join(DATA_DIR, "catalog", "product-pages.csv");
export const INBOX_FILE = path.join(DATA_DIR, "inbox", "shopper-questions.csv");

let catalogCache: Promise<Product[]> | null = null;
let inboxCache: Promise<ShopperQuestion[]> | null = null;

function readAndParse<T>(
  file: string,
  parse: (text: string) => T,
  label: string,
): Promise<T> {
  return readFile(file, "utf8").then(parse, (error: unknown) => {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not read the ${label} at ${file}: ${reason}`);
  });
}

export function loadCatalog(): Promise<Product[]> {
  catalogCache ??= readAndParse(CATALOG_FILE, parseCatalog, "product catalog").catch(
    (error: unknown) => {
      catalogCache = null;
      throw error;
    },
  );
  return catalogCache;
}

export function loadInboxQuestions(): Promise<ShopperQuestion[]> {
  inboxCache ??= readAndParse(INBOX_FILE, parseInboxQuestions, "inbox question log").catch(
    (error: unknown) => {
      inboxCache = null;
      throw error;
    },
  );
  return inboxCache;
}

export async function getProductById(productId: string): Promise<Product | undefined> {
  const catalog = await loadCatalog();
  return catalog.find((product) => product.productId === productId);
}

/** Test helper: clears the in-process caches. */
export function resetCatalogCache(): void {
  catalogCache = null;
  inboxCache = null;
}
