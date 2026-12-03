/**
 * Domain types for the product catalog.
 *
 * The catalog snapshot (`data/catalog/product-pages.csv`) has 13 columns. The
 * `Product` type keeps the same fields in camelCase so the rest of the code
 * never has to think about CSV column names.
 */

export const PRODUCT_FIELDS = [
  "product_id",
  "product_handle",
  "title",
  "product_type",
  "vendor",
  "price",
  "size",
  "description",
  "ingredient_list",
  "allergen_statement",
  "usage_instructions",
  "page_url",
  "last_updated",
] as const;

export type ProductField = (typeof PRODUCT_FIELDS)[number];

/**
 * Fields that carry facts about the product itself.
 *
 * `vendor`, `product_handle`, `page_url`, `product_id` and `last_updated` are
 * store metadata, not product claims, so they are excluded from evidence and
 * grounding checks. For example the vendor "Inbox Pilot Dev Store - Baby &
 * Sensitive" must not count as evidence that a product is suitable for babies.
 */
export const PRODUCT_EVIDENCE_FIELDS = [
  "title",
  "product_type",
  "price",
  "size",
  "description",
  "ingredient_list",
  "allergen_statement",
  "usage_instructions",
] as const satisfies readonly ProductField[];

export type ProductEvidenceField = (typeof PRODUCT_EVIDENCE_FIELDS)[number];

export interface Product {
  productId: string;
  handle: string;
  title: string;
  productType: string;
  vendor: string;
  /** Kept as the raw catalog string (for example "18.00"). The data has no currency unit. */
  price: string;
  size: string;
  description: string;
  ingredientList: string;
  /** `null` when the catalog cell is empty (6 of 40 products). */
  allergenStatement: string | null;
  usageInstructions: string;
  pageUrl: string;
  /** ISO date, YYYY-MM-DD. */
  lastUpdated: string;
}
