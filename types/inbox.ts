/**
 * Types for the Shopify Inbox shopper question log
 * (`data/inbox/shopper-questions.csv`).
 *
 * The log is used for realistic sample questions only. Its
 * `answerable_from_page` flag and `expected_answer_note` were written against
 * a different catalog than the 16 Nov 2026 snapshot, so they are carried as
 * unverified source labels and are never used as ground truth. See the
 * "Dataset analysis" section of the README.
 */

export const QUESTION_CATEGORIES = [
  "allergen",
  "ingredient",
  "usage",
  "size_price",
  "other",
] as const;

export type QuestionCategory = (typeof QUESTION_CATEGORIES)[number];

export interface ShopperQuestion {
  questionId: string;
  productId: string;
  /** ISO 8601 timestamp, for example 2026-10-21T19:42:10Z. */
  receivedAt: string;
  shopperFirstName: string;
  questionText: string;
  category: QuestionCategory;
  ingredientMentioned: string | null;
  /** Source label. Unverified against the catalog snapshot. */
  answerableFromPage: boolean;
  /** Source note. Unverified against the catalog snapshot. */
  expectedAnswerNote: string | null;
}
