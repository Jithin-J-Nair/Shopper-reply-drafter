import { z } from "zod";
import { parseCsvRecords } from "@/lib/csv";
import { QUESTION_CATEGORIES, type ShopperQuestion } from "@/types/inbox";

/**
 * Validation for the Shopify Inbox question log
 * (`data/inbox/shopper-questions.csv`).
 *
 * Columns, from the file itself:
 *
 *   question_id,product_id,chat_received_at,shopper_first_name,question_text,
 *   question_category,ingredient_mentioned,answerable_from_page,expected_answer_note
 */

export class InboxParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InboxParseError";
  }
}

const INBOX_FIELDS = [
  "question_id",
  "product_id",
  "chat_received_at",
  "shopper_first_name",
  "question_text",
  "question_category",
  "ingredient_mentioned",
  "answerable_from_page",
  "expected_answer_note",
] as const;

const RawQuestionRowSchema = z.strictObject({
  question_id: z.string().trim().min(1),
  product_id: z.string().trim().min(1),
  chat_received_at: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/, "chat_received_at must be an ISO 8601 timestamp"),
  shopper_first_name: z.string().trim().min(1),
  question_text: z.string().trim().min(1),
  question_category: z.enum(QUESTION_CATEGORIES),
  ingredient_mentioned: z.string().trim(),
  answerable_from_page: z.enum(["true", "false"]),
  expected_answer_note: z.string().trim(),
});

export function parseInboxQuestions(csvText: string): ShopperQuestion[] {
  const { header, rows } = parseCsvRecords(csvText);

  const missing = INBOX_FIELDS.filter((field) => !header.includes(field));
  const unexpected = header.filter(
    (field) => !INBOX_FIELDS.includes(field as (typeof INBOX_FIELDS)[number]),
  );
  if (missing.length > 0 || unexpected.length > 0) {
    const parts: string[] = [];
    if (missing.length > 0) parts.push(`missing columns: ${missing.join(", ")}`);
    if (unexpected.length > 0) parts.push(`unexpected columns: ${unexpected.join(", ")}`);
    throw new InboxParseError(`Inbox log header does not match the expected schema (${parts.join("; ")}).`);
  }

  const seen = new Set<string>();
  return rows.map((row, index) => {
    const lineNumber = index + 2;
    const result = RawQuestionRowSchema.safeParse(row);
    if (!result.success) {
      const issue = result.error.issues[0];
      const column = issue?.path.join(".") || "row";
      throw new InboxParseError(
        `Inbox log line ${lineNumber} (${row.question_id || "unknown question"}): ${column} ${issue?.message ?? "is invalid"}.`,
      );
    }
    const value = result.data;
    if (seen.has(value.question_id)) {
      throw new InboxParseError(`Inbox log line ${lineNumber}: duplicate question_id ${value.question_id}.`);
    }
    seen.add(value.question_id);
    return {
      questionId: value.question_id,
      productId: value.product_id,
      receivedAt: value.chat_received_at,
      shopperFirstName: value.shopper_first_name,
      questionText: value.question_text,
      category: value.question_category,
      ingredientMentioned: value.ingredient_mentioned === "" ? null : value.ingredient_mentioned,
      answerableFromPage: value.answerable_from_page === "true",
      expectedAnswerNote: value.expected_answer_note === "" ? null : value.expected_answer_note,
    };
  });
}
