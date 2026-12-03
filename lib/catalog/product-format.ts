import { PRODUCT_EVIDENCE_FIELDS, type Product, type ProductField } from "@/types/product";

/** Human labels for the catalog columns, used in the UI and in prompts. */
export const FIELD_LABELS: Record<ProductField, string> = {
  product_id: "Product ID",
  product_handle: "Handle",
  title: "Title",
  product_type: "Product type",
  vendor: "Vendor",
  price: "Price",
  size: "Size",
  description: "Description",
  ingredient_list: "Ingredients",
  allergen_statement: "Allergen statement",
  usage_instructions: "Usage instructions",
  page_url: "Product page",
  last_updated: "Last updated",
};

export function getFieldValue(product: Product, field: ProductField): string {
  switch (field) {
    case "product_id":
      return product.productId;
    case "product_handle":
      return product.handle;
    case "title":
      return product.title;
    case "product_type":
      return product.productType;
    case "vendor":
      return product.vendor;
    case "price":
      return product.price;
    case "size":
      return product.size;
    case "description":
      return product.description;
    case "ingredient_list":
      return product.ingredientList;
    case "allergen_statement":
      return product.allergenStatement ?? "";
    case "usage_instructions":
      return product.usageInstructions;
    case "page_url":
      return product.pageUrl;
    case "last_updated":
      return product.lastUpdated;
  }
}

/**
 * The text that counts as evidence about a product. Used by the guardrails to
 * decide whether the catalog says anything about a topic, and which terms a
 * draft is allowed to use.
 */
export function productEvidenceText(product: Product): string {
  return PRODUCT_EVIDENCE_FIELDS.map((field) => getFieldValue(product, field))
    .filter((value) => value.length > 0)
    .join(" \n ");
}

/**
 * The product record exactly as it is handed to the model inside
 * `{productData}`. Every column is included; empty fields say so explicitly
 * so the model never has to guess whether a value is missing.
 */
export function serializeProductRecord(product: Product): string {
  return [
    `Title: ${product.title}`,
    `Product ID: ${product.productId}`,
    `Product type: ${product.productType}`,
    `Vendor: ${product.vendor}`,
    `Price: ${product.price} (the data gives no currency unit)`,
    `Size: ${product.size}`,
    `Description: ${product.description}`,
    `Ingredients: ${product.ingredientList}`,
    `Allergen statement: ${product.allergenStatement ?? "Not provided"}`,
    `Usage instructions: ${product.usageInstructions}`,
    `Product page: ${product.pageUrl}`,
    `Last updated: ${product.lastUpdated}`,
  ].join("\n");
}

/** Lowercased text used by the product picker search box. */
export function productSearchText(product: Product): string {
  return [
    product.productId,
    product.handle,
    product.title,
    product.productType,
    product.vendor,
    product.size,
    product.description,
    product.ingredientList,
    product.allergenStatement ?? "",
  ]
    .join(" ")
    .toLowerCase();
}
