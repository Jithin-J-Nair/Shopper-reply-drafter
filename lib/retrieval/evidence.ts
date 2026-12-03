import type { Product } from "@/types/product";
import type { EvidenceItem } from "@/types/draft";
import { FIELD_LABELS } from "@/lib/catalog/product-format";
import {
  matchIngredientTerm,
  parseIngredientList,
  prepareQuestionText,
  findAskedTerms,
  findGroupsForTerm,
  findIngredientTerms,
  type AliasIndex,
  type DetectedIngredientTerm,
  type IngredientMatch,
  type TermMatch,
} from "@/lib/ingredients/alias-index";
import { tokenize, unique } from "@/lib/text";

/**
 * Field-level retrieval.
 *
 * The full product record is always sent to the model, so retrieval can never
 * hide the answer. What this module adds is a short list of the fields that
 * matter for the question, with the reason each one was selected and, for
 * ingredient questions, which listed ingredient (if any) the shopper's wording
 * refers to. That list is used three ways:
 *
 *   - appended to `{productData}` so the model is pointed at the right fields
 *   - shown in the UI so the merchant can verify the source of a reply
 *   - read by the guardrails
 */

const INGREDIENT_CUES =
  /\b(ingredient|ingredients|contain|contains|containing|include|includes|including|formula|formulation|label|listed|list|allergy|allergies|allergic|react|reacts|reaction|reactions|sensitive|sensitivity|avoid|avoiding|intolerant|intolerance|free|vitamin|preservative|preservatives|essential)\b/;

/** Shopper phrasings that ask what is in a product without naming an ingredient. */
const INGREDIENT_QUESTION_CUES =
  /\b(what('s| is| are| does)|which|any)\b[^.?!]{0,40}\b(in it|in this|in there|inside|on the label|on the list|in the list|ingredients?)\b|\b(is there|are there|does (it|this) have|do (they|you) have|have any|has any)\b/;

const ALLERGEN_CUES =
  /\b(allerg\w*|nut|nuts|nut free|treenut|peanut|peanuts|trace|traces|facility|factory|cross contact|crosscontact|contaminat\w*|made near|near nuts|processed)\b/;

const USAGE_CUES =
  /\b(how often|how many|how do|how should|how long should|how to|apply|applying|application|use|using|usage|patch test|rinse|leave it|leave on|before or after|morning|night|every day|daily|twice|once|under my eyes|on my lips|can i|should i|do i|put it|put this|rub|massage|wash|shampoo|shower|bedtime)\b/;

const SIZE_PRICE_CUES =
  /\b(size|sizes|how big|how much is|how much does|how much do|price|prices|pricing|cost|costs|value|ml|grams?|g|oz|ounce|bottle|jar|tin|tub|travel|refill|cheaper|per ml|per gram|bigger|smaller|larger|small|large|big)\b/;

const DESCRIPTION_CUES =
  /\b(scent|smell|texture|feel|finish|skin type|oily|dry|combination|sensitive|what is it|what does it|good for|white cast|makeup|sticky|greasy|absorb|look like|color|colour|tint|suitable|work|works|benefit|benefits|description|described|for skin|help with|helps)\b/;

export interface RetrievalResult {
  evidence: EvidenceItem[];
  ingredientTerms: DetectedIngredientTerm[];
}

function describeMatches(term: string, matches: IngredientMatch[], total: number): string {
  const seen = new Set<string>();
  const uniqueMatches = matches.filter((match) => {
    if (seen.has(match.entry.raw)) return false;
    seen.add(match.entry.raw);
    return true;
  });
  const names = uniqueMatches
    .map((match) => `"${match.entry.raw}" (${match.entry.position} of ${total})`)
    .join(" and ");
  const first = uniqueMatches[0];
  const otherSpellings = first
    ? first.group.rawListings.filter((raw) => raw !== first.entry.raw)
    : [];
  const spellingNote =
    otherSpellings.length > 0
      ? ` The catalog also lists this ingredient as "${otherSpellings[0]}".`
      : "";
  return `"${term}" matches the listed ingredient${uniqueMatches.length > 1 ? "s" : ""} ${names}.${spellingNote}`;
}

export function describeIngredientMatch(
  term: string,
  match: TermMatch,
  total: number,
): string {
  if (match.exact.length > 0) return describeMatches(term, match.exact, total);
  if (match.partial.length > 0) {
    const first = match.partial[0];
    if (first) {
      return `"${term}" partly matches the listed ingredient "${first.entry.raw}" (${first.entry.position} of ${total}).`;
    }
  }
  return `"${term}" does not appear in the ingredient list under that name or any name the catalog uses for it.`;
}

/** One sentence explaining how a detected term relates to the ingredient list. */
export function describeIngredientTerm(
  term: DetectedIngredientTerm,
  product: Product,
  index: AliasIndex,
): string {
  if (term.classTerm) {
    return `"${term.term}" is an ingredient class, not a name used in the ingredient list.`;
  }
  return describeIngredientMatch(
    term.term,
    matchIngredientTerm(index, product, term.term),
    parseIngredientList(product.ingredientList).length,
  );
}

/** One sentence for an ingredient the shopper names that the catalog never uses. */
export function describeAskedTerm(term: string, product: Product, index: AliasIndex): string {
  const match = matchIngredientTerm(index, product, term);
  if (match.exact.length > 0 || match.partial.length > 0) {
    return describeIngredientMatch(term, match, parseIngredientList(product.ingredientList).length);
  }
  return `"${term}" does not appear in the ingredient list, and the catalog gives no other name for it.`;
}

/**
 * Identifies what a detected term resolves to, so two wordings for the same
 * thing ("vitamin e tocopherol" and "vitamin E") produce one note.
 */
function resolutionSignature(
  term: DetectedIngredientTerm,
  product: Product,
  index: AliasIndex,
): string {
  if (term.classTerm) return `class:${term.term}`;
  const match = matchIngredientTerm(index, product, term.term);
  const keys = (matches: IngredientMatch[]) =>
    unique(matches.map((item) => item.group.key)).sort().join(",");
  const names = unique(findGroupsForTerm(index, term.term).map((group) => group.group.key))
    .sort()
    .join(",");
  return `${names}|${keys(match.exact)}|${keys(match.partial)}`;
}

export function retrieveEvidence(
  product: Product,
  question: string,
  index: AliasIndex,
): RetrievalResult {
  const normalized = prepareQuestionText(question);
  const ingredientTerms = findIngredientTerms(index, question);
  const detectedWords = new Set(ingredientTerms.flatMap((term) => tokenize(term.term)));
  const askedTerms = findAskedTerms(question).filter((term) =>
    tokenize(term).every((word) => !detectedWords.has(word)),
  );

  const wantsIngredients =
    ingredientTerms.length > 0 ||
    askedTerms.length > 0 ||
    INGREDIENT_CUES.test(normalized) ||
    INGREDIENT_QUESTION_CUES.test(normalized);
  const wantsAllergens = ALLERGEN_CUES.test(normalized);
  const wantsUsage = USAGE_CUES.test(normalized);
  const wantsSizePrice = SIZE_PRICE_CUES.test(normalized);
  const wantsDescription = DESCRIPTION_CUES.test(normalized);

  const evidence: EvidenceItem[] = [
    {
      field: "title",
      label: FIELD_LABELS.title,
      excerpt: product.title,
      reason: "Identifies the product the reply is about.",
    },
  ];

  if (wantsDescription) {
    evidence.push({
      field: "description",
      label: FIELD_LABELS.description,
      excerpt: product.description,
      reason: "The question asks about product characteristics or stated benefits.",
    });
  }

  if (wantsIngredients) {
    const seen = new Set<string>();
    const reasons: string[] = [];
    for (const term of ingredientTerms) {
      const signature = resolutionSignature(term, product, index);
      if (seen.has(signature)) continue;
      seen.add(signature);
      reasons.push(describeIngredientTerm(term, product, index));
    }
    for (const term of askedTerms) reasons.push(describeAskedTerm(term, product, index));
    const reason =
      reasons.length > 0
        ? unique(reasons).join(" ")
        : "The question is about ingredients, so the full list is included.";
    evidence.push({
      field: "ingredient_list",
      label: FIELD_LABELS.ingredient_list,
      excerpt: product.ingredientList,
      reason,
    });
  }

  if (wantsAllergens) {
    evidence.push({
      field: "allergen_statement",
      label: FIELD_LABELS.allergen_statement,
      excerpt: product.allergenStatement ?? "Not provided",
      reason: product.allergenStatement
        ? "The question raises an allergy or cross-contact concern."
        : "No allergen statement is provided for this product.",
    });
  }

  if (wantsUsage) {
    evidence.push({
      field: "usage_instructions",
      label: FIELD_LABELS.usage_instructions,
      excerpt: product.usageInstructions,
      reason: "The question asks how or how often to use the product.",
    });
  }

  if (wantsSizePrice) {
    evidence.push({
      field: "size",
      label: FIELD_LABELS.size,
      excerpt: product.size,
      reason: "The question asks about size, pack size or value.",
    });
    evidence.push({
      field: "price",
      label: FIELD_LABELS.price,
      excerpt: product.price,
      reason: "The question asks about price. The data gives no currency unit.",
    });
  }

  return { evidence, ingredientTerms };
}

/** Renders the retrieval notes that are appended to `{productData}`. */
export function formatEvidenceNotes(evidence: readonly EvidenceItem[]): string {
  if (evidence.length === 0) return "";
  const lines = evidence.map((item) => `- ${item.label}: ${item.reason}`);
  return [
    "Relevant to the shopper's question (matched from the product data above):",
    ...lines,
  ].join("\n");
}
