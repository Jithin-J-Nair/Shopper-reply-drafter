import { loadCatalog, loadInboxQuestions } from "@/lib/catalog/catalog-repository";
import { DraftWorkbench } from "@/components/draft-workbench";
import type { ProductOption, SampleQuestion } from "@/components/view-model";

/**
 * The page reads the attached files on the server and hands the workbench a
 * slim view of them. The product facts used for drafting stay on the server;
 * the browser only needs enough to pick a product and a sample question.
 */

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const [catalog, questions] = await Promise.all([loadCatalog(), loadInboxQuestions()]);

  const products: ProductOption[] = catalog.map((product) => ({
    productId: product.productId,
    title: product.title,
    productType: product.productType,
    size: product.size,
    price: product.price,
  }));

  const samples: SampleQuestion[] = questions.map((question) => ({
    questionId: question.questionId,
    productId: question.productId,
    category: question.category,
    shopperFirstName: question.shopperFirstName,
    questionText: question.questionText,
  }));

  return <DraftWorkbench products={products} samples={samples} />;
}
