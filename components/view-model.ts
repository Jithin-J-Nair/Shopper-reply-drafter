import type { QuestionCategory } from "@/types/inbox";

/** What the browser needs to pick a product. */
export interface ProductOption {
  productId: string;
  title: string;
  productType: string;
  size: string;
  price: string;
}

/** A question from the inbox log, used to fill the composer. */
export interface SampleQuestion {
  questionId: string;
  productId: string;
  category: QuestionCategory;
  shopperFirstName: string;
  questionText: string;
}

export const CATEGORY_LABELS: Record<QuestionCategory, string> = {
  allergen: "Allergen",
  ingredient: "Ingredient",
  usage: "Usage",
  size_price: "Size and price",
  other: "Other",
};
