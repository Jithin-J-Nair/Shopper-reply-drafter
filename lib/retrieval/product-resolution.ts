import type { Product } from "@/types/product";
import type { ProductCandidate, ProductMismatch, ProductResolution } from "@/types/draft";
import { normalizeForMatch, tokenForms, tokenize, unique } from "@/lib/text";
import {
  allIngredientTokens,
  prepareQuestionText,
  type AliasIndex,
} from "@/lib/ingredients/alias-index";

/**
 * Determines which product a shopper question is about.
 *
 * Order of precedence:
 *   1. an explicit product id from the caller (Shopify Inbox product context)
 *   2. a product id written in the question ("DSP-004")
 *   3. a product handle written in the question
 *   4. a full product title written in the question
 *   5. a keyword score over titles and product types, accepted only when the
 *      best match is both strong enough and clearly ahead of the runner-up
 *
 * Step 5 is deliberately conservative: when the question does not name a
 * product clearly, the caller gets candidates and no product, because
 * drafting an answer for the wrong product is worse than asking.
 */

const MIN_SCORE = 4;
const MIN_RATIO = 1.4;
const MAX_CANDIDATES = 5;

const NAME_STOPWORDS = new Set(
  [
    "a", "an", "the", "this", "that", "these", "those", "it", "its", "it's", "is", "are", "was",
    "were", "be", "been", "do", "does", "did", "have", "has", "had", "can", "could", "will",
    "would", "should", "may", "might", "i", "you", "we", "they", "he", "she", "my", "your",
    "our", "their", "me", "us", "them", "and", "or", "but", "if", "so", "as", "at", "by", "for",
    "from", "in", "into", "of", "on", "to", "with", "without", "not", "no", "any", "some", "all",
    "each", "every", "other", "what", "which", "who", "how", "when", "where", "why", "there",
    "here", "then", "than", "too", "very", "really", "just", "also", "only", "still", "yet",
    "please", "thanks", "thank", "thx", "hi", "hey", "hello", "ok", "okay", "yes", "im", "i'm",
    "ive", "i've", "id", "i'd", "dont", "don't", "doesnt", "doesn't", "isnt", "isn't", "cant",
    "can't", "wont", "won't", "lol", "plz", "pls", "btw", "x", "one", "ones",
    // generic commerce and usage words that say nothing about which product
    "product", "products", "item", "items", "bottle", "jar", "tin", "tub", "tube", "size",
    "sizes", "price", "cost", "buy", "buying", "order", "ordering", "sold", "stock", "available",
    "use", "used", "using", "apply", "applying", "need", "want", "know", "looking", "look",
    "wondering", "wonder", "question", "quick", "sorry", "think", "tried", "try", "get", "got",
    "put", "take", "make", "made", "contain", "contains", "include", "includes", "list", "listed",
    "ingredient", "ingredients", "page", "details", "information", "info", "label", "formula",
    "back", "right", "now", "today", "soon", "before", "after", "first", "time", "times",
  ].map((word) => word.toLowerCase()),
);

/**
 * Head nouns for product types. Used to warn when the shopper's wording names
 * a different kind of product than the one selected.
 */
const TYPE_HEAD_NOUNS = [
  "balm",
  "serum",
  "cleanser",
  "cream",
  "moisturizer",
  "moisturiser",
  "oil",
  "mask",
  "toner",
  "sunscreen",
  "sunblock",
  "stick",
  "bar",
  "soap",
  "scrub",
  "lotion",
  "butter",
  "gel",
  "mist",
  "spray",
  "paste",
  "salve",
  "ointment",
  "shampoo",
  "conditioner",
  "perfume",
  "cologne",
  "capsule",
  "tablet",
  "gummy",
  "supplement",
  "candle",
  "diffuser",
];

/**
 * Qualifiers that turn a type noun into an ingredient class rather than a
 * product type: "essential oils" and "carrier oil" are ingredients, "face
 * oil" and "body oil" are product types.
 */
const NON_TYPE_QUALIFIERS = new Set([
  "essential",
  "carrier",
  "mineral",
  "vegetable",
  "fragrance",
  "scented",
  "perfumed",
  "flavored",
  "flavoured",
]);

interface IndexedProduct {
  product: Product;
  titleForms: Set<string>;
  typeForms: Set<string>;
  handleForms: Set<string>;
  allForms: Set<string>;
  normalizedTitle: string;
  normalizedType: string;
}

function indexProducts(products: readonly Product[]): IndexedProduct[] {
  return products.map((product) => {
    const titleForms = formSet(product.title);
    const typeForms = formSet(product.productType);
    const handleForms = formSet(product.handle.replace(/-/g, " "));
    return {
      product,
      titleForms,
      typeForms,
      handleForms,
      allForms: new Set([...titleForms, ...typeForms, ...handleForms]),
      normalizedTitle: normalizeForMatch(product.title),
      normalizedType: normalizeForMatch(product.productType),
    };
  });
}

function formSet(text: string): Set<string> {
  const forms = new Set<string>();
  for (const token of tokenize(text)) {
    for (const form of tokenForms(token)) forms.add(form);
  }
  return forms;
}

function toCandidate(entry: IndexedProduct, score: number): ProductCandidate {
  return {
    productId: entry.product.productId,
    title: entry.product.title,
    productType: entry.product.productType,
    score: Math.round(score * 100) / 100,
  };
}

export interface ResolvedProduct {
  product: Product | null;
  resolution: ProductResolution;
}

export function resolveProduct(
  products: readonly Product[],
  request: { productId?: string; question: string },
  index?: AliasIndex,
): ResolvedProduct {
  const entries = indexProducts(products);
  const byId = new Map(entries.map((entry) => [entry.product.productId.toLowerCase(), entry]));
  const prepared = prepareQuestionText(request.question);

  if (request.productId) {
    const explicit = byId.get(request.productId.trim().toLowerCase());
    if (explicit) {
      return {
        product: explicit.product,
        resolution: { source: "explicit", confidence: 1, candidates: [] },
      };
    }
  }

  // "DSP-004" written in the question. The raw text is used because
  // normalization turns the hyphen into a space.
  const idMatch = request.question.toLowerCase().match(/\b([a-z]+-\d+)\b/);
  if (idMatch?.[1]) {
    const mentioned = byId.get(idMatch[1]);
    if (mentioned) {
      return {
        product: mentioned.product,
        resolution: { source: "id_in_question", confidence: 1, candidates: [] },
      };
    }
  }

  // A product handle written in the question, with or without hyphens. Longest
  // handle first, so "calendula-healing-balm-light" wins over the shorter
  // "calendula-healing-balm".
  const byHandleLength = [...entries].sort(
    (a, b) => b.product.handle.length - a.product.handle.length,
  );
  for (const entry of byHandleLength) {
    const handle = entry.product.handle.toLowerCase();
    if (prepared.includes(handle) || prepared.includes(handle.replace(/-/g, " "))) {
      return {
        product: entry.product,
        resolution: { source: "handle_in_question", confidence: 0.98, candidates: [] },
      };
    }
  }

  // A full product title written in the question. Longest title first so that
  // "Calendula Healing Balm Light" wins over "Calendula Healing Balm".
  const byTitleLength = [...entries].sort(
    (a, b) => b.normalizedTitle.length - a.normalizedTitle.length,
  );
  for (const entry of byTitleLength) {
    if (prepared.includes(entry.normalizedTitle)) {
      return {
        product: entry.product,
        resolution: { source: "title_in_question", confidence: 0.98, candidates: [] },
      };
    }
  }

  // Keyword scoring.
  const rawTokens = tokenize(prepared);
  const queryForms = unique(
    rawTokens
      .filter((token) => !NAME_STOPWORDS.has(token) && token.length >= 2)
      .flatMap(tokenForms),
  );
  const ingredientTokens = index ? allIngredientTokens(index) : new Set<string>();

  const documentFrequency = new Map<string, number>();
  for (const entry of entries) {
    for (const form of entry.allForms) {
      documentFrequency.set(form, (documentFrequency.get(form) ?? 0) + 1);
    }
  }
  const idf = (form: string): number => {
    const count = documentFrequency.get(form);
    if (!count) return 0;
    return Math.log((entries.length + 1) / (count + 1)) + 0.5;
  };

  const pairs: string[] = [];
  for (let position = 0; position + 1 < rawTokens.length; position += 1) {
    const first = rawTokens[position];
    const second = rawTokens[position + 1];
    if (!first || !second) continue;
    if (NAME_STOPWORDS.has(first) || NAME_STOPWORDS.has(second)) continue;
    pairs.push(`${first} ${second}`);
  }

  const scored = entries
    .map((entry) => {
      let score = 0;
      for (const form of queryForms) {
        const weight = idf(form);
        if (weight === 0) continue;
        let multiplier = 0;
        if (entry.titleForms.has(form)) multiplier = 1.5;
        else if (entry.typeForms.has(form)) multiplier = 1;
        else if (entry.handleForms.has(form)) multiplier = 1.2;
        if (multiplier === 0) continue;
        // Ingredient words ("almond", "coconut") describe what is inside a
        // product, not which product it is, so they count for much less.
        if (ingredientTokens.has(form)) multiplier *= 0.35;
        score += weight * multiplier;
      }
      for (const pair of pairs) {
        if (entry.normalizedTitle.includes(pair)) score += 2.5;
        else if (entry.normalizedType.includes(pair)) score += 1.5;
      }
      return { entry, score };
    })
    .sort((a, b) => b.score - a.score);

  const top = scored[0];
  const candidates = scored
    .filter((item) => item.score > 0)
    .slice(0, MAX_CANDIDATES)
    .map((item) => toCandidate(item.entry, item.score));

  if (!top || top.score < MIN_SCORE) {
    return { product: null, resolution: { source: "none", confidence: 0, candidates } };
  }

  const runnerUp = scored[1];
  const ratio = runnerUp && runnerUp.score > 0 ? top.score / runnerUp.score : Number.POSITIVE_INFINITY;
  if (ratio < MIN_RATIO) {
    return { product: null, resolution: { source: "ambiguous", confidence: 0.3, candidates } };
  }

  const confidence = Math.min(0.9, Math.round((0.55 + Math.min(ratio - 1, 2) * 0.15) * 100) / 100);
  return {
    product: top.entry.product,
    resolution: {
      source: "keyword",
      confidence,
      candidates: candidates.filter(
        (candidate) => candidate.productId !== top.entry.product.productId,
      ),
    },
  };
}

/**
 * Warns when the shopper's wording names a different kind of product than the
 * one selected, for example "does this hand balm have lanolin" while a
 * cleanser is selected. This is common in the inbox log, where the question
 * text and the product id were written independently.
 */
export function detectProductMismatch(
  question: string,
  product: Product,
  index?: AliasIndex,
): ProductMismatch | null {
  const prepared = prepareQuestionText(question);
  const words = prepared.split(" ").filter((word) => word.length > 0);
  const ingredientTokens = index ? allIngredientTokens(index) : new Set<string>();
  const productForms = formSet(`${product.title} ${product.productType}`);

  const mentioned = new Set<string>();
  words.forEach((word, position) => {
    const headNoun = TYPE_HEAD_NOUNS.find((noun) =>
      tokenForms(word).includes(noun) || tokenForms(noun).includes(word),
    );
    if (!headNoun) return;
    // "almond oil", "shea butter", "tea tree oil": the noun belongs to an
    // ingredient name, not to a product type. "essential oils" is an
    // ingredient class as well.
    const previous = words[position - 1];
    if (previous && NON_TYPE_QUALIFIERS.has(previous)) return;
    if (previous && tokenForms(previous).some((form) => ingredientTokens.has(form))) return;
    if (productForms.has(headNoun) || productForms.has(word)) return;
    mentioned.add(headNoun);
  });

  if (mentioned.size === 0) return null;

  const list = [...mentioned];
  const quoted = list.map((noun) => `"${noun}"`).join(", ");
  return {
    mentionedTypes: list,
    detail: `The shopper's message mentions ${quoted}, but the selected product is a ${product.productType} (${product.title}). Check that the right product is selected.`,
  };
}
