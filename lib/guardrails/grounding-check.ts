import type { Product, ProductField } from "@/types/product";
import { PRODUCT_EVIDENCE_FIELDS } from "@/types/product";
import type { GroundingDecision, GroundingFailureReason } from "@/types/draft";
import { getFieldValue, productEvidenceText } from "@/lib/catalog/product-format";
import {
  allIngredientTokens,
  supportedIngredientTokens,
  type AliasIndex,
} from "@/lib/ingredients/alias-index";
import { UNANSWERABLE_REPLY } from "@/lib/prompt/template";
import {
  CLAIM_TERMS,
  CURRENCY_SYMBOL_PATTERN,
  CURRENCY_WORDS,
  FREE_FROM_IGNORE,
  GENERIC_WORDS,
  NEGATION_CUES,
} from "@/lib/guardrails/lexicon";
import {
  countWords,
  extractNumbers,
  isNumericToken,
  normalizeApostrophes,
  normalizeForMatch,
  normalizeWhitespace,
  singularize,
  splitSentences,
  tokenForms,
  tokenFormSet,
  tokenize,
  unique,
} from "@/lib/text";

/**
 * Post-generation grounding check.
 *
 * Every word in the draft must trace back to the product record, to a catalog
 * common name for one of the product's listed ingredients, to the generic
 * reply vocabulary, or to the shopper's own wording inside a negated sentence
 * ("almond oil is not listed"). On top of that:
 *
 *   - claim words (vegan, shipping, refund, safe, ...) must appear in the
 *     record itself, so "Yes, it is vegan" fails even though the shopper asked
 *     about vegan;
 *   - "X-free" statements must be backed by a free-from statement in the
 *     record, so "it is fragrance-free" fails for a product that lists Parfum;
 *   - currency symbols and units fail, because the catalog has no currency.
 *
 * A failed check does not repair the draft. The reply becomes the exact
 * fallback sentence and the flagged words are reported, so a hallucination can
 * never reach the merchant as a sendable reply.
 *
 * The check is lexical, so it catches invented specifics rather than proving
 * semantic correctness. It is a safety net behind the prompt, not a
 * replacement for it.
 */

export interface GroundingCheckInput {
  draft: string;
  product: Product;
  question: string;
  aliasIndex: AliasIndex;
}

interface SupportContext {
  productForms: Set<string>;
  productNumbers: Set<string>;
  questionForms: Set<string>;
  questionNumbers: Set<string>;
  ingredientForms: Set<string>;
  /** A first name the shopper introduced themselves with ("Hi, I'm Sarah"). */
  nameForms: Set<string>;
  negated: boolean;
}

type TokenVerdict = "supported" | "claim" | "unsupported";

const ABSTENTION_NORMALIZED = normalizeForMatch(UNANSWERABLE_REPLY);

const SOFT_REFUSAL_PATTERNS = [
  /\bi(?:'m| am) not (?:sure|certain|able)\b/i,
  /\bi (?:do not|don't) (?:know|have|see|find)\b/i,
  /\bi (?:cannot|can't|could not|couldn't) (?:confirm|determine|find|see|answer|help|tell)\b/i,
  /\bi am unable\b/i,
  /\bi (?:do not|don't) have (?:enough )?information\b/i,
  /\bno information (?:is )?(?:available|provided)\b/i,
];

const FREE_FROM_PATTERNS = [
  // "fragrance-free", "tree nut free"
  /\b([a-z][a-z0-9]*(?:[ -][a-z][a-z0-9]*)?)[ -]free\b/g,
  // "free from fragrance", "free of parabens"
  /\bfree (?:from|of) ([a-z0-9][a-z0-9 -]*?)(?=\s*(?:[.,;:!?)]|\band\b|\bor\b|\bbut\b|$))/g,
  // "without beeswax"
  /\bwithout ([a-z0-9][a-z0-9 -]*?)(?=\s*(?:[.,;:!?)]|\band\b|\bor\b|\bbut\b|$))/g,
];

export function containsAbstentionPhrase(text: string): boolean {
  return normalizeForMatch(text).includes(ABSTENTION_NORMALIZED);
}

function looksLikeSoftRefusal(text: string): boolean {
  if (countWords(text) > 40) return false;
  return SOFT_REFUSAL_PATTERNS.some((pattern) => pattern.test(text));
}

function sentenceIsNegated(sentence: string): boolean {
  return tokenize(sentence).some((token) =>
    tokenForms(token).some((form) => NEGATION_CUES.has(form)),
  );
}

const SELF_INTRODUCTION =
  /\b(?:i(?:'m|’m| am)|im|my name(?:'s| is)|this is)\s+([a-z][a-z'’-]{1,20})\b/gi;

/**
 * A first name the shopper gave in their message. Greeting the shopper by
 * name is personalisation, not a product claim, so the name is allowed in the
 * draft. Only the word right after a self-introduction counts, and words that
 * could be a claim or an ingredient ("I'm pregnant", "I'm allergic") are left
 * out.
 */
function findIntroducedNames(question: string, aliasIndex: AliasIndex): Set<string> {
  const names = new Set<string>();
  const ingredientTokens = allIngredientTokens(aliasIndex);
  for (const match of question.matchAll(SELF_INTRODUCTION)) {
    const candidate = match[1]?.toLowerCase();
    if (!candidate) continue;
    if (GENERIC_WORDS.has(candidate) || CLAIM_TERMS.has(candidate)) continue;
    if (tokenForms(candidate).some((form) => ingredientTokens.has(form))) continue;
    names.add(candidate);
  }
  return names;
}

function classifyToken(token: string, context: SupportContext): TokenVerdict {
  const forms = tokenForms(token);
  const inSet = (set: Set<string>) => forms.some((form) => set.has(form));

  if (inSet(GENERIC_WORDS as Set<string>)) return "supported";
  if (inSet(context.productForms)) return "supported";
  if (inSet(context.ingredientForms)) return "supported";
  if (inSet(context.nameForms)) return "supported";

  if (isNumericToken(token)) {
    if (context.productNumbers.has(token)) return "supported";
    if (context.negated && context.questionNumbers.has(token)) return "supported";
    return "unsupported";
  }

  // "50ml", "30g": the number must be supported and the unit must be a unit.
  const compound = token.match(/^(\d+(?:\.\d+)?)([a-z]{1,12})$/);
  if (compound?.[1] && compound[2]) {
    const number = compound[1];
    const unitForms = tokenForms(compound[2]);
    const numberOk =
      context.productNumbers.has(number) ||
      (context.negated && context.questionNumbers.has(number));
    const unitOk = unitForms.some(
      (form) => context.productForms.has(form) || GENERIC_WORDS.has(form),
    );
    return numberOk && unitOk ? "supported" : "unsupported";
  }

  // "2nd ingredient"
  const ordinal = token.match(/^(\d+)(?:st|nd|rd|th)$/);
  if (ordinal?.[1]) {
    return context.productNumbers.has(ordinal[1]) ? "supported" : "unsupported";
  }

  if (inSet(CLAIM_TERMS as Set<string>)) return "claim";
  if (context.negated && inSet(context.questionForms)) return "supported";
  return "unsupported";
}

function recordSupportsFreeFrom(recordTokens: string[], term: string): boolean {
  const tokens = tokenize(term).map(singularize);
  if (tokens.length === 0 || tokens.length > 3) return false;
  const phrase = tokens.join(" ");
  const record = recordTokens.join(" ");
  return [
    `${phrase} free`,
    `free from ${phrase}`,
    `free of ${phrase}`,
    `without ${phrase}`,
    `no ${phrase}`,
    `zero ${phrase}`,
  ].some((candidate) => record.includes(candidate));
}

function findUnsupportedFreeFrom(draft: string, recordTokens: string[]): string[] {
  const flagged: string[] = [];

  for (const sentence of splitSentences(draft)) {
    if (sentenceIsNegated(sentence)) continue;
    for (const pattern of FREE_FROM_PATTERNS) {
      pattern.lastIndex = 0;
      for (const match of sentence.matchAll(pattern)) {
        const whole = normalizeForMatch(match[0]);
        if (FREE_FROM_IGNORE.has(whole)) continue;
        const captured = match[1] ?? "";
        const words = captured.split(/[ -]/).filter(Boolean);
        const candidates = [captured, ...words];
        const supported = candidates.some((candidate) =>
          recordSupportsFreeFrom(recordTokens, candidate),
        );
        if (!supported && !flagged.includes(whole)) flagged.push(whole);
      }
    }
  }

  return flagged;
}

function findUnsupportedCurrency(draft: string, productForms: Set<string>): string[] {
  const flagged: string[] = [];
  const symbol = draft.match(CURRENCY_SYMBOL_PATTERN);
  if (symbol?.[0]) flagged.push(symbol[0]);
  for (const token of tokenize(draft)) {
    if (!CURRENCY_WORDS.has(token)) continue;
    if (tokenForms(token).some((form) => productForms.has(form))) continue;
    if (!flagged.includes(token)) flagged.push(token);
  }
  return flagged;
}

function findSupportingFields(
  draft: string,
  product: Product,
  questionForms: Set<string>,
  ingredientForms: Set<string>,
): ProductField[] {
  const substantive = unique(tokenize(draft).flatMap(tokenForms)).filter(
    (form) => !GENERIC_WORDS.has(form) && !questionForms.has(form),
  );
  if (substantive.length === 0) return [];

  return PRODUCT_EVIDENCE_FIELDS.filter((field) => {
    const value = getFieldValue(product, field);
    const forms =
      field === "ingredient_list"
        ? new Set([...tokenFormSet(value), ...ingredientForms])
        : tokenFormSet(value);
    return substantive.some((form) => forms.has(form));
  });
}

export function checkGrounding({
  draft,
  product,
  question,
  aliasIndex,
}: GroundingCheckInput): GroundingDecision {
  const normalized = normalizeWhitespace(normalizeApostrophes(draft));
  const evidenceText = productEvidenceText(product);
  const productForms = tokenFormSet(evidenceText);
  const ingredientForms = supportedIngredientTokens(aliasIndex, product);
  const questionForms = tokenFormSet(question);
  const supportingFields = findSupportingFields(
    normalized,
    product,
    questionForms,
    ingredientForms,
  );

  const fail = (reason: GroundingFailureReason, flaggedTerms: string[]): GroundingDecision => ({
    enabled: true,
    passed: false,
    reason,
    flaggedTerms,
    supportingFields,
  });

  if (containsAbstentionPhrase(normalized)) return fail("abstention_phrase", []);
  if (looksLikeSoftRefusal(normalized)) return fail("soft_refusal", []);

  const context: SupportContext = {
    productForms,
    productNumbers: extractNumbers(evidenceText),
    questionForms,
    questionNumbers: extractNumbers(question),
    ingredientForms,
    nameForms: findIntroducedNames(question, aliasIndex),
    negated: false,
  };

  const claims = new Set<string>();
  const terms = new Set<string>();
  for (const sentence of splitSentences(normalized)) {
    context.negated = sentenceIsNegated(sentence);
    for (const token of tokenize(sentence)) {
      const verdict = classifyToken(token, context);
      if (verdict === "claim") claims.add(token);
      else if (verdict === "unsupported") terms.add(token);
    }
  }

  if (claims.size > 0) return fail("unsupported_claim", [...claims, ...terms]);

  const freeFrom = findUnsupportedFreeFrom(normalized, tokenize(evidenceText).map(singularize));
  if (freeFrom.length > 0) return fail("unsupported_free_from", freeFrom);

  const currency = findUnsupportedCurrency(normalized, productForms);
  if (currency.length > 0) return fail("unsupported_currency", currency);

  if (terms.size > 0) return fail("unsupported_term", [...terms]);

  return { enabled: true, passed: true, reason: null, flaggedTerms: [], supportingFields };
}
