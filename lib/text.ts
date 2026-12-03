/**
 * Small text helpers shared by retrieval, ingredient matching and the
 * guardrails. Everything here is deterministic and locale-agnostic.
 */

const TOKEN_PATTERN = /[a-z0-9]+(?:[.'\u2019][a-z0-9]+)*/gi;

export function normalizeApostrophes(input: string): string {
  return input.replace(/[\u2018\u2019\u02bc\uff07]/g, "'");
}

export function normalizeWhitespace(input: string): string {
  return input.replace(/\s+/g, " ").trim();
}

/** Lowercase, apostrophes normalised, every other non-alphanumeric run becomes a space. */
export function normalizeForMatch(input: string): string {
  return normalizeWhitespace(
    normalizeApostrophes(input)
      .toLowerCase()
      .replace(/[^a-z0-9']+/g, " "),
  );
}

/**
 * Splits text into lowercase word tokens. Decimals ("18.00", "4.5") and
 * contractions ("can't") stay in one piece; hyphens split words.
 */
export function tokenize(input: string): string[] {
  const matches = normalizeApostrophes(input).toLowerCase().match(TOKEN_PATTERN);
  if (!matches) return [];
  const tokens: string[] = [];
  for (const match of matches) {
    const token = match.replace(/^'+|'+$/g, "");
    if (token) tokens.push(token);
  }
  return tokens;
}

/** Lowercase alphanumerics only: "Sweet Almond" -> "sweetalmond". */
export function squash(input: string): string {
  return normalizeApostrophes(input).toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function stripPossessive(token: string): string {
  return token.endsWith("'s") ? token.slice(0, -2) : token;
}

export function singularize(token: string): string {
  if (token.length <= 3) return token;
  if (token.endsWith("ies")) return `${token.slice(0, -3)}y`;
  if (/(ses|xes|zes|ches|shes)$/.test(token)) return token.slice(0, -2);
  if (
    token.endsWith("s") &&
    !token.endsWith("ss") &&
    !token.endsWith("us") &&
    !token.endsWith("is")
  ) {
    return token.slice(0, -1);
  }
  return token;
}

export function unique<T>(items: Iterable<T>): T[] {
  return [...new Set(items)];
}

/** Every surface form accepted as "the same word" when checking support. */
export function tokenForms(token: string): string[] {
  const base = stripPossessive(token);
  return unique([token, base, singularize(base)]);
}

/** Tokenizes text and expands every token into its accepted forms. */
export function tokenFormSet(input: string): Set<string> {
  const set = new Set<string>();
  for (const token of tokenize(input)) {
    for (const form of tokenForms(token)) set.add(form);
  }
  return set;
}

export function isNumericToken(token: string): boolean {
  return /^\d+(?:\.\d+)?$/.test(token);
}

/**
 * Every number that appears in the text, plus the integer part of decimals so
 * that "18" is supported when the record says "18.00".
 */
export function extractNumbers(input: string): Set<string> {
  const numbers = new Set<string>();
  for (const match of input.match(/\d+(?:\.\d+)?/g) ?? []) {
    numbers.add(match);
    const [integer] = match.split(".");
    if (integer) numbers.add(integer);
  }
  return numbers;
}

export function splitSentences(input: string): string[] {
  return input
    .split(/(?<=[.!?])\s+|\n+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

export function countWords(input: string): number {
  return tokenize(input).length;
}

/** Removes control characters and collapses whitespace for user-supplied text. */
export function sanitizeUserText(input: string): string {
  return input.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
}

/** Normalises a model draft into plain reply text. */
export function cleanDraft(raw: string): string {
  let text = normalizeApostrophes(raw).trim();
  text = text.replace(/^draft\s*reply\s*:\s*/i, "");
  text = text.replace(/^["\u201c\u201d']+/, "").replace(/["\u201c\u201d']+$/, "");
  text = text.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n");
  return text.trim();
}
