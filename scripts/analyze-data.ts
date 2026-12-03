/**
 * Dataset analysis for the two attached files.
 *
 * Run with `npm run analyze:data`. It prints the schema facts the application
 * is built on and the conflicts between the inbox log's labels and the
 * catalog snapshot, so the README numbers can be reproduced.
 */
import { loadCatalog, loadInboxQuestions } from "@/lib/catalog/catalog-repository";
import {
  buildAliasIndex,
  matchIngredientTerm,
  parseIngredientList,
} from "@/lib/ingredients/alias-index";
import { detectProductMismatch } from "@/lib/retrieval/product-resolution";
import { normalizeForMatch } from "@/lib/text";

function countBy<T>(items: readonly T[], key: (item: T) => string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) {
    const value = key(item);
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return counts;
}

function printCounts(title: string, counts: Map<string, number>): void {
  console.log(`\n${title}`);
  for (const [key, count] of [...counts].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${key.padEnd(42)} ${count}`);
  }
}

async function main(): Promise<void> {
  const [catalog, questions] = await Promise.all([loadCatalog(), loadInboxQuestions()]);
  const index = buildAliasIndex(catalog);

  console.log("=== Catalog: data/catalog/product-pages.csv ===");
  console.log(`Products: ${catalog.length}`);
  printCounts("Product types", countBy(catalog, (product) => product.productType));
  printCounts("Vendors", countBy(catalog, (product) => product.vendor));

  const prices = catalog.map((product) => Number(product.price));
  console.log(
    `\nPrice: min ${Math.min(...prices).toFixed(2)}, max ${Math.max(...prices).toFixed(2)} (no currency column)`,
  );
  console.log(
    `Sizes: ${[...new Set(catalog.map((product) => product.size))].sort().join(" | ")}`,
  );
  console.log(
    `Missing allergen statement: ${catalog.filter((product) => product.allergenStatement === null).length} of ${catalog.length}`,
  );
  console.log(
    `Last updated: ${[...catalog.map((product) => product.lastUpdated)].sort()[0]} to ${[...catalog.map((product) => product.lastUpdated)].sort().at(-1)}`,
  );

  const rawIngredients = new Set<string>();
  const inciKeys = new Set<string>();
  for (const product of catalog) {
    for (const entry of parseIngredientList(product.ingredientList)) {
      rawIngredients.add(entry.raw);
      inciKeys.add(entry.key);
    }
  }
  console.log(
    `\nIngredients: ${rawIngredients.size} distinct listings, ${inciKeys.size} distinct INCI names, ${index.groups.size} alias groups`,
  );
  const withAliases = [...index.groups.values()].filter((group) => group.aliases.length > 0);
  console.log(`Alias groups with a catalog common name: ${withAliases.length}`);
  for (const group of withAliases) {
    console.log(`  ${group.key.padEnd(40)} <- ${group.aliases.join(", ")}`);
  }

  console.log("\n=== Inbox log: data/inbox/shopper-questions.csv ===");
  console.log(`Questions: ${questions.length}`);
  printCounts("Categories", countBy(questions, (question) => question.category));
  printCounts(
    "answerable_from_page (source label)",
    countBy(questions, (question) => String(question.answerableFromPage)),
  );
  printCounts(
    "ingredient_mentioned (source label)",
    countBy(questions, (question) => question.ingredientMentioned ?? "(empty)"),
  );

  const catalogIds = new Set(catalog.map((product) => product.productId));
  const unknownIds = questions.filter((question) => !catalogIds.has(question.productId));
  const covered = new Set(questions.map((question) => question.productId));
  console.log(`\nQuestion product ids missing from the catalog: ${unknownIds.length}`);
  console.log(
    `Catalog products with no question: ${catalog
      .filter((product) => !covered.has(product.productId))
      .map((product) => product.productId)
      .join(", ")}`,
  );

  console.log("\n=== Conflicts between the source labels and the snapshot ===");

  const byId = new Map(catalog.map((product) => [product.productId, product]));

  const mismatchedType = questions.filter((question) => {
    const product = byId.get(question.productId);
    return product ? detectProductMismatch(question.questionText, product, index) !== null : false;
  });
  console.log(
    `\nQuestions whose wording names a different product type than their product_id: ${mismatchedType.length}`,
  );
  for (const question of mismatchedType.slice(0, 12)) {
    const product = byId.get(question.productId);
    const mismatch = product ? detectProductMismatch(question.questionText, product, index) : null;
    console.log(
      `  ${question.questionId} ${question.productId} ${product?.title} <- mentions ${mismatch?.mentionedTypes.join(", ")}`,
    );
  }

  const ingredientConflicts: string[] = [];
  for (const question of questions) {
    if (!question.ingredientMentioned) continue;
    const product = byId.get(question.productId);
    if (!product) continue;
    const match = matchIngredientTerm(index, product, question.ingredientMentioned);
    if (match.exact.length === 0) {
      ingredientConflicts.push(
        `  ${question.questionId} ${question.productId} ${product.title}: "${question.ingredientMentioned}" is not in the ingredient list (label answerable=${question.answerableFromPage})`,
      );
    }
  }
  console.log(
    `\nQuestions whose ingredient_mentioned is not in the product's ingredient list: ${ingredientConflicts.length}`,
  );
  ingredientConflicts.forEach((line) => console.log(line));

  const sizeConflicts: string[] = [];
  const priceConflicts: string[] = [];
  const usageConflicts: string[] = [];
  for (const question of questions) {
    const product = byId.get(question.productId);
    const note = question.expectedAnswerNote ?? "";
    if (!product) continue;

    const noteSizes = new Set(
      (note.toLowerCase().match(/\b\d+(?:\.\d+)?\s?(?:ml|g)\b/g) ?? []).map((size) =>
        size.replace(/\s+/g, ""),
      ),
    );
    const realSizes = new Set(
      (product.size.toLowerCase().match(/\b\d+(?:\.\d+)?\s?(?:ml|g)\b/g) ?? []).map((size) =>
        size.replace(/\s+/g, ""),
      ),
    );
    if (noteSizes.size > 0 && [...noteSizes].every((size) => !realSizes.has(size))) {
      sizeConflicts.push(
        `  ${question.questionId} ${question.productId}: note says ${[...noteSizes].join(", ")}; size field is "${product.size}"`,
      );
    }

    const notePrices: string[] = note.match(/\b\d+\.\d{2}\b/g) ?? [];
    if (notePrices.length > 0 && !notePrices.includes(product.price)) {
      priceConflicts.push(
        `  ${question.questionId} ${question.productId}: note says ${notePrices.join(", ")}; price field is ${product.price}`,
      );
    }

    const usage = normalizeForMatch(product.usageInstructions);
    const claims: [string, RegExp][] = [
      ["twice daily", /\btwice\b/],
      ["patch test", /\bpatch test\b/],
      ["two pumps", /\bpump/],
      ["paraben-free", /\bparaben\b/],
    ];
    for (const [label, pattern] of claims) {
      if (note.toLowerCase().includes(label) && !pattern.test(`${usage} ${normalizeForMatch(product.description)} ${normalizeForMatch(product.allergenStatement ?? "")}`)) {
        usageConflicts.push(
          `  ${question.questionId} ${question.productId}: note claims "${label}"; the record does not contain it`,
        );
      }
    }
  }
  console.log(`\nNotes citing a size the size field does not have: ${sizeConflicts.length}`);
  sizeConflicts.forEach((line) => console.log(line));
  console.log(`\nNotes citing a price the price field does not have: ${priceConflicts.length}`);
  priceConflicts.forEach((line) => console.log(line));
  console.log(`\nNotes claiming usage or free-from text the record does not contain: ${usageConflicts.length}`);
  usageConflicts.forEach((line) => console.log(line));
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
