import { z } from "zod";
import { parseCsvRecords } from "@/lib/csv";
import { PRODUCT_FIELDS, type Product, type ProductField } from "@/types/product";

/**
 * Validation for the attached catalog snapshot.
 *
 * Column names and formats come from the file itself
 * (`data/catalog/product-pages.csv`):
 *
 *   product_id,product_handle,title,product_type,vendor,price,size,description,
 *   ingredient_list,allergen_statement,usage_instructions,page_url,last_updated
 */

export class CatalogParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CatalogParseError";
  }
}

const RawProductRowSchema = z.strictObject({
  product_id: z
    .string()
    .trim()
    .regex(/^[A-Za-z]+-\d+$/, "product_id must look like DSP-001"),
  product_handle: z.string().trim().min(1),
  title: z.string().trim().min(1),
  product_type: z.string().trim().min(1),
  vendor: z.string().trim().min(1),
  price: z
    .string()
    .trim()
    .regex(/^\d+(?:\.\d{1,2})?$/, "price must be a decimal amount such as 18.00"),
  size: z.string().trim().min(1),
  description: z.string().trim().min(1),
  ingredient_list: z.string().trim().min(1),
  // Empty for 6 of the 40 products; an empty cell is valid, a missing column is not.
  allergen_statement: z.string().trim(),
  usage_instructions: z.string().trim().min(1),
  page_url: z.string().trim().min(1),
  last_updated: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "last_updated must be YYYY-MM-DD"),
});

type RawProductRow = z.infer<typeof RawProductRowSchema>;

function toProduct(row: RawProductRow): Product {
  return {
    productId: row.product_id,
    handle: row.product_handle,
    title: row.title,
    productType: row.product_type,
    vendor: row.vendor,
    price: row.price,
    size: row.size,
    description: row.description,
    ingredientList: row.ingredient_list,
    allergenStatement: row.allergen_statement === "" ? null : row.allergen_statement,
    usageInstructions: row.usage_instructions,
    pageUrl: row.page_url,
    lastUpdated: row.last_updated,
  };
}

export function parseCatalog(csvText: string): Product[] {
  const { header, rows } = parseCsvRecords(csvText);

  const missing = PRODUCT_FIELDS.filter((field) => !header.includes(field));
  const unexpected = header.filter((field) => !PRODUCT_FIELDS.includes(field as ProductField));
  if (missing.length > 0 || unexpected.length > 0) {
    const parts: string[] = [];
    if (missing.length > 0) parts.push(`missing columns: ${missing.join(", ")}`);
    if (unexpected.length > 0) parts.push(`unexpected columns: ${unexpected.join(", ")}`);
    throw new CatalogParseError(`Catalog header does not match the expected schema (${parts.join("; ")}).`);
  }

  const products: Product[] = [];
  const seenIds = new Map<string, number>();
  const seenHandles = new Map<string, number>();

  rows.forEach((row, index) => {
    const lineNumber = index + 2; // +1 for the header, +1 for 1-based lines
    const result = RawProductRowSchema.safeParse(row);
    if (!result.success) {
      const issue = result.error.issues[0];
      const column = issue?.path.join(".") || "row";
      throw new CatalogParseError(
        `Catalog line ${lineNumber} (${row.product_id || "unknown product"}): ${column} ${issue?.message ?? "is invalid"}.`,
      );
    }

    const product = toProduct(result.data);
    const duplicateId = seenIds.get(product.productId);
    if (duplicateId !== undefined) {
      throw new CatalogParseError(
        `Catalog line ${lineNumber}: duplicate product_id ${product.productId} (first seen on line ${duplicateId}).`,
      );
    }
    const duplicateHandle = seenHandles.get(product.handle);
    if (duplicateHandle !== undefined) {
      throw new CatalogParseError(
        `Catalog line ${lineNumber}: duplicate product_handle ${product.handle} (first seen on line ${duplicateHandle}).`,
      );
    }
    seenIds.set(product.productId, lineNumber);
    seenHandles.set(product.handle, lineNumber);
    products.push(product);
  });

  if (products.length === 0) {
    throw new CatalogParseError("Catalog has a header but no product rows.");
  }

  return products;
}
