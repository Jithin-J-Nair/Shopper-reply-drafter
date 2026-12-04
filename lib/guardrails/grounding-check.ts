import type { Product, ProductField } from "@/types/product";
import { PRODUCT_EVIDENCE_FIELDS } from "@/types/product";
import type { GroundingDecision, GroundingFailureReason } from "@/types/draft";
import { getFieldValue, productEvidenceText } from "@/lib/catalog/product-format";
import {
  allIngredientTokens,
  supportedIngredientTokens,
  type AliasIndex,
} from "@/lib/ingredients/alias-index";
import { UNANSWERABLE_OPENING, UNANSWERABLE_REPLY } from "@/lib/prompt/template";
import {
  CLAIM_TERMS,
  CURRENCY_SYMBOL_PATTERN,
  CURRENCY_WORDS,
  FREE_FROM_IGNORE,
  GENERIC_WORDS,
  LISTING_CUES,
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
 * that is about the listing ("almond oil is not listed"). On top of that:
 *
 *   - claim words (vegan, shipping, refund, safe, ...) must appear in the
 *     record itself, so "Yes, it is vegan" fails even though the shopper asked
 *     about vegan;
 *   - "X-free" statements must be backed by a free-from statement in the
 *     record, so "it is fragrance-free" fails for a product that lists Parfum;
 *   - a negated sentence that is not about the listing is read as a claim of
 *     absence, so "it does not contain nuts" and "there are no tree nuts in
 *     this product" fail while "tree nuts are not listed in the ingredient
 *     list" passes. Saying that something is absent is an inference the
 *     record cannot support, and on a product that lists sweet almond oil it
 *     is simply wrong;
 *   - currency symbols and units fail, because the catalog has no currency.
 *
 * A failed check does not repair the draft. The reply becomes the exact
 * fixed reply, deferral to the merchant included, and the flagged words are
 * reported, so a hallucination can never reach the merchant as a sendable
 * reply.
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
  /**
   * The negated sentence may echo the shopper's wording: it is about what the
   * listing says, or it is a modal ("it does not have to be used every day").
   */
  negatedListing: boolean;
}

type TokenVerdict = "supported" | "claim" | "absence" | "unsupported";

const ABSTENTION_NORMALIZED = normalizeForMatch(UNANSWERABLE_REPLY);
/** The opening on its own is an abstention too; the reply is then the fixed one, deferral included. */
const ABSTENTION_OPENING_NORMALIZED = normalizeForMatch(UNANSWERABLE_OPENING);

const SOFT_REFUSAL_PATTERNS = [
  /\bi(?:'m| am) not (?:sure|certain|able)\b/i,
  /\bi (?:do not|don't) (?:know|have|see|find)\b/i,
  /\bi (?:cannot|can't|could not|couldn't) (?:confirm|determine|find|see|answer|help|tell)\b/i,
  /\bi am unable\b/i,
  /\bi (?:do not|don't) have (?:enough )?information\b/i,
  /\bno information (?:is )?(?:available|provided)\b/i,
];

const FREE_FROM_PATTERNS = [
  // "fragrance-free", "tree nut free". "free from" and "free of" are left to
  // the next pattern, so the linking verb in "it is free from fragrance" is
  // not read as the thing that is free.
  /\b([a-z][a-z0-9]*(?:[ -][a-z][a-z0-9]*)?)[ -]free\b(?!\s+(?:from|of)\b)/g,
  // "free from fragrance", "free of parabens"
  /\bfree (?:from|of) ([a-z0-9][a-z0-9 -]*?)(?=\s*(?:[.,;:!?)]|\band\b|\bor\b|\bbut\b|$))/g,
  // "without beeswax"
  /\bwithout ([a-z0-9][a-z0-9 -]*?)(?=\s*(?:[.,;:!?)]|\band\b|\bor\b|\bbut\b|$))/g,
];

export function containsAbstentionPhrase(text: string): boolean {
  const normalized = normalizeForMatch(text);
  return (
    normalized.includes(ABSTENTION_NORMALIZED) ||
    normalized.includes(ABSTENTION_OPENING_NORMALIZED)
  );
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

/** True when the sentence is about what the listing or the record says. */
function sentenceIsAboutListing(sentence: string): boolean {
  return tokenize(sentence).some((token) =>
    tokenForms(token).some((form) => LISTING_CUES.has(form)),
  );
}

/**
 * "It does not have to be used every day" and "there is no need to use it
 * every day" negate an obligation, not the presence of something, so they are
 * not claims of absence.
 */
const MODAL_NEGATION =
  /\b(?:does|do|did|doesn't|don't|didn't)\s+not\s+(?:have|need)\s+to\b|\b(?:doesn't|don't)\s+(?:have|need)\s+to\b|\bno need to\b/i;

/**
 * Ways of saying that something is not in the product. The capture group is
 * the thing said to be absent. Only sentences that are not about the listing
 * reach this, so "the product details do not contain an allergen statement"
 * is never matched here. "use" is left out so that "do not use on broken
 * skin" stays a usage instruction.
 */
const ABSENCE_CLAIM_PATTERNS = [
  /\b(?:does|do|did|doesn't|don't|didn't)\s+(?:not\s+)?(?:contain|have|include|carry|feature)\b(?!\s+to\b)\s+([^.,;!?]*)/gi,
  /\b(?:there\s+(?:is|are|was|were)|there's)\s+no\s+([^.,;!?]*)/gi,
  /\b(?:has|have|had)\s+no\s+([^.,;!?]*)/gi,
  /\b(?:is|are|was|were|isn't|aren't|wasn't|weren't)\s+not\s+(?:in|inside|within|part of)\s+(?:it|this|them|there)\b/gi,
  /\bnot\s+present\b/gi,
  /\babsent\s+from\s+(?:it|this|the product)\b/gi,
];

interface RecordBacking {
  /** Every record token, singularized, joined with spaces. */
  text: string;
  /** The same, one string per record sentence. */
  sentences: string[];
}

function buildRecordBacking(evidenceText: string): RecordBacking {
  return {
    text: tokenize(evidenceText).map(singularize).join(" "),
    sentences: splitSentences(evidenceText).map((sentence) =>
      tokenize(sentence).map(singularize).join(" "),
    ),
  };
}

/**
 * True when the record itself states that the term is absent: "fragrance
 * free", "free from fragrance", "without fragrance", "no fragrance", or a
 * list such as "Free from fragrance and essential oils".
 */
function recordSupportsFreeFrom(backing: RecordBacking, term: string): boolean {
  const tokens = tokenize(term).map(singularize);
  if (tokens.length === 0 || tokens.length > 3) return false;
  const phrase = tokens.join(" ");
  const direct = [
    `${phrase} free`,
    `free from ${phrase}`,
    `free of ${phrase}`,
    `without ${phrase}`,
    `no ${phrase}`,
    `zero ${phrase}`,
  ].some((candidate) => backing.text.includes(candidate));
  if (direct) return true;

  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const listPattern = new RegExp(`\\b(?:free (?:from|of)|without|no|zero)\\b.*?\\b${escaped}\\b`);
  return backing.sentences.some((sentence) => listPattern.test(sentence));
}

/**
 * Sentences that assert the absence of something from the product without the
 * record stating it. This catches wording the word check cannot: "it does not
 * contain tree nuts" passes the word check when the record mentions tree nuts
 * in a facility statement, and "it does not contain fragrance" when the
 * record lists Parfum. An absence the record does state ("Free from fragrance
 * and essential oils.") is allowed.
 */
function findUnsupportedAbsenceClaims(sentence: string, backing: RecordBacking): string[] {
  const flagged: string[] = [];
  for (const pattern of ABSENCE_CLAIM_PATTERNS) {
    pattern.lastIndex = 0;
    for (const match of sentence.matchAll(pattern)) {
      const whole = normalizeForMatch(match[0]);
      const object = match[1] ?? "";
      const candidates = [object, ...object.split(/[ -]/).filter(Boolean)];
      const backed =
        object.length > 0 &&
        candidates.some((candidate) => recordSupportsFreeFrom(backing, candidate));
      if (!backed && !flagged.includes(whole)) flagged.push(whole);
    }
  }
  return flagged;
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
    if (context.questionNumbers.has(token)) {
      if (!context.negated) return "unsupported";
      return context.negatedListing ? "supported" : "absence";
    }
    return "unsupported";
  }

  // "50ml", "30g": the number must be supported and the unit must be a unit.
  const compound = token.match(/^(\d+(?:\.\d+)?)([a-z]{1,12})$/);
  if (compound?.[1] && compound[2]) {
    const number = compound[1];
    const unitForms = tokenForms(compound[2]);
    const unitOk = unitForms.some(
      (form) => context.productForms.has(form) || GENERIC_WORDS.has(form),
    );
    if (!unitOk) return "unsupported";
    if (context.productNumbers.has(number)) return "supported";
    if (context.questionNumbers.has(number)) {
      if (!context.negated) return "unsupported";
      return context.negatedListing ? "supported" : "absence";
    }
    return "unsupported";
  }

  // "2nd ingredient"
  const ordinal = token.match(/^(\d+)(?:st|nd|rd|th)$/);
  if (ordinal?.[1]) {
    return context.productNumbers.has(ordinal[1]) ? "supported" : "unsupported";
  }

  if (inSet(CLAIM_TERMS as Set<string>)) return "claim";
  if (context.negated && inSet(context.questionForms)) {
    return context.negatedListing ? "supported" : "absence";
  }
  return "unsupported";
}

function findUnsupportedFreeFrom(draft: string, backing: RecordBacking): string[] {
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
          recordSupportsFreeFrom(backing, candidate),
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

  const backing = buildRecordBacking(evidenceText);
  const context: SupportContext = {
    productForms,
    productNumbers: extractNumbers(evidenceText),
    questionForms,
    questionNumbers: extractNumbers(question),
    ingredientForms,
    nameForms: findIntroducedNames(question, aliasIndex),
    negated: false,
    negatedListing: false,
  };

  const claims = new Set<string>();
  const absences = new Set<string>();
  const terms = new Set<string>();
  for (const sentence of splitSentences(normalized)) {
    context.negated = sentenceIsNegated(sentence);
    context.negatedListing =
      context.negated && (sentenceIsAboutListing(sentence) || MODAL_NEGATION.test(sentence));
    for (const token of tokenize(sentence)) {
      const verdict = classifyToken(token, context);
      if (verdict === "claim") claims.add(token);
      else if (verdict === "absence") absences.add(token);
      else if (verdict === "unsupported") terms.add(token);
    }
    if (context.negated && !context.negatedListing) {
      for (const phrase of findUnsupportedAbsenceClaims(sentence, backing)) {
        absences.add(phrase);
      }
    }
  }

  if (claims.size > 0) return fail("unsupported_claim", [...claims, ...absences, ...terms]);

  if (absences.size > 0) return fail("absence_claim", [...absences, ...terms]);

  const freeFrom = findUnsupportedFreeFrom(normalized, backing);
  if (freeFrom.length > 0) return fail("unsupported_free_from", freeFrom);

  const currency = findUnsupportedCurrency(normalized, productForms);
  if (currency.length > 0) return fail("unsupported_currency", currency);

  if (terms.size > 0) return fail("unsupported_term", [...terms]);

  return { enabled: true, passed: true, reason: null, flaggedTerms: [], supportingFields };
}
