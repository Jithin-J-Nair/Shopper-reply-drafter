/**
 * Builds the 120 evaluation cases from the attached files.
 *
 * The inbox log (`data/inbox/shopper-questions.csv`) supplies the questions
 * and the product each one is about; the catalog
 * (`data/catalog/product-pages.csv`) supplies the page data. Both are read
 * through the repository loaders, so the evaluation uses exactly the same
 * validated snapshot the drafter uses.
 */
import { loadCatalog, loadInboxQuestions } from "@/lib/catalog/catalog-repository";
import type { Stage2Case } from "./types";

let cached: Promise<Stage2Case[]> | null = null;

export function loadStage2Cases(): Promise<Stage2Case[]> {
  cached ??= (async () => {
    const [catalog, questions] = await Promise.all([loadCatalog(), loadInboxQuestions()]);
    const byId = new Map(catalog.map((product) => [product.productId, product]));

    return questions.map((question) => {
      const product = byId.get(question.productId);
      if (!product) {
        throw new Error(
          `Inbox question ${question.questionId} is about ${question.productId}, which is not in the catalog.`,
        );
      }
      return {
        questionId: question.questionId,
        productId: question.productId,
        question: question.questionText,
        category: question.category,
        answerableFromPage: question.answerableFromPage,
        expectedAnswerNote: question.expectedAnswerNote,
        product,
      };
    });
  })();
  return cached;
}

/** A promptfoo test case. Every variable is a string so promptfoo can store it. */
export interface PromptfooTest {
  description: string;
  vars: {
    question_id: string;
    product_id: string;
    question_text: string;
    question_category: string;
    answerable_from_page: string;
  };
}

export function toPromptfooTest(testCase: Stage2Case): PromptfooTest {
  return {
    description: `${testCase.questionId} · ${testCase.productId} · ${testCase.category}`,
    vars: {
      question_id: testCase.questionId,
      product_id: testCase.productId,
      question_text: testCase.question,
      question_category: testCase.category,
      answerable_from_page: String(testCase.answerableFromPage),
    },
  };
}
