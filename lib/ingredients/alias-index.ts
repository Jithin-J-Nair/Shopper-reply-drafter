import type { Product } from "@/types/product";
import { normalizeForMatch, splitSentences, squash, tokenForms, tokenize, unique } from "@/lib/text";

/**
 * Catalog-derived ingredient name index.
 *
 * Shoppers ask about ingredients by common name ("almond oil", "vitamin E",
 * "beeswax") while the catalog lists INCI names ("Prunus Amygdalus Dulcis
 * Oil", "Tocopherol", "Cera Alba"). The catalog itself supplies most of the
 * mapping through parenthetical common names, for example
 * "Butyrospermum Parkii (Shea) Butter" or "Tocopherol (Vitamin E)".
 *
 * This module builds that mapping from the data alone. No outside ingredient
 * dictionary is used, so the index can never claim a name the catalog does
 * not contain. It powers:
 *
 *   - evidence retrieval (which listed ingredient, if any, a question is about)
 *   - the grounding check (which ingredient names a draft may use)
 */

const PARENTHETICAL = /\(([^)]*)\)/g;

/**
 * Words that describe the form of an ingredient rather than the ingredient
 * itself. They are ignored when matching so that "almond oil" and "sweet
 * almond oil" both resolve to the same listed ingredient.
 */
const FORM_WORDS = new Set([
  "oil",
  "oils",
  "extract",
  "extracts",
  "seed",
  "seeds",
  "flower",
  "leaf",
  "leaves",
  "root",
  "fruit",
  "kernel",
  "butter",
  "wax",
  "water",
  "juice",
  "powder",
  "acid",
  "gum",
  "alcohol",
  "flour",
  "bark",
  "peel",
  "oxide",
  "oxides",
  "dioxide",
  "glucoside",
  "ester",
  "esters",
  "derivative",
  "derivatives",
  "based",
  "derived",
  "source",
  "the",
  "and",
  "of",
  "a",
  "an",
]);

/**
 * Words that never form part of an ingredient term in a shopper question:
 * function words, body parts, product-type nouns ("balm", "serum") and
 * commerce words. Product-type nouns stay content words for product matching;
 * they are only ignored here.
 */
const RUN_STOPWORDS = new Set(
  [
    // function words and contractions
    "a", "an", "the", "this", "that", "these", "those", "it", "its", "it's", "is", "are", "was",
    "were", "be", "been", "being", "am", "do", "does", "did", "doing", "done", "have", "has",
    "had", "having", "can", "could", "will", "would", "should", "may", "might", "must", "i",
    "i'm", "im", "ive", "i've", "id", "i'd", "i'll", "you", "your", "we", "our", "they", "their",
    "he", "she", "his", "her", "me", "my", "us", "them", "and", "or", "but", "if", "so", "as",
    "at", "by", "for", "from", "in", "into", "of", "on", "to", "with", "without", "not", "no",
    "nor", "any", "some", "all", "each", "every", "other", "another", "both", "either",
    "neither", "what", "which", "who", "how", "when", "where", "why", "there", "here", "then",
    "than", "too", "very", "really", "just", "also", "only", "still", "yet", "ever", "never",
    "always", "please", "thanks", "thank", "thx", "hi", "hey", "hello", "ok", "okay", "yes",
    "yeah", "yep", "nope", "dont", "don't", "doesnt", "doesn't", "didnt", "didn't", "isnt",
    "isn't", "arent", "aren't", "cant", "can't", "wont", "won't", "wouldnt", "wouldn't",
    "couldnt", "couldn't", "shouldnt", "shouldn't", "thats", "that's", "theres", "there's",
    "whats", "what's", "let", "lets", "know", "think", "thought", "wondering", "wonder", "want",
    "wants", "wanted", "need", "needs", "needed", "looking", "look", "looks", "looked", "tried",
    "try", "trying", "use", "used", "using", "apply", "applying", "put", "putting", "take",
    "takes", "taking", "get", "got", "getting", "buy", "buying", "order", "ordered", "sell",
    "sold", "make", "made", "making", "contain", "contains", "containing", "include",
    "includes", "including", "avoid", "avoiding", "react", "reacts", "reaction", "reactions",
    "allergic", "allergy", "allergies", "sensitive", "sensitivity", "intolerant", "intolerance",
    "condition", "conditions", "free", "unscented", "scent", "scented", "smell", "smells",
    // body parts
    "skin", "face", "body", "hand", "hands", "lip", "lips", "eye", "eyes", "hair", "scalp",
    "neck",
    // commerce and catalog words
    "product", "products", "item", "items", "formula", "formulation", "ingredient",
    "ingredients", "list", "listed", "label", "page", "details", "information", "info",
    "available", "offer", "offered", "size", "price", "cost", "bottle", "jar", "tin", "tub",
    "tube", "stick", "bar", "box", "pouch", "pack", "set", "piece", "pieces",
    // product-type nouns
    "balm", "serum", "cleanser", "cleansing", "lotion", "mask", "toner", "sunscreen", "scrub",
    "soap", "gel", "mist", "spray", "paste", "salve", "ointment", "supplement", "capsule",
    "capsules", "tablet", "tablets", "gummy", "gummies", "candle", "diffuser", "shampoo",
    "conditioner", "perfume", "cologne",
    // allergen class handled as a unit
    "treenut", "treenuts",
  ].map((word) => word.toLowerCase()),
);

/** Words that qualify an ingredient but are not ingredients on their own. */
const WEAK_QUALIFIERS = new Set(["vitamin", "vitamins", "provitamin"]);

/** Phrases that must never be read as an ingredient term. */
const EXCLUDED_TERMS = new Set(["tree nut", "tree nuts", "treenut", "treenuts"]);

/**
 * Ingredient classes shoppers ask about that the catalog never uses as a name.
 * They are reported separately so the model is told the list does not use the
 * class name, without claiming that nothing in the list belongs to the class.
 */
const INGREDIENT_CLASS_TERMS: { match: string; display: string }[] = [
  { match: "paraben", display: "parabens" },
  { match: "parabens", display: "parabens" },
  { match: "sulfate", display: "sulfates" },
  { match: "sulfates", display: "sulfates" },
  { match: "silicone", display: "silicones" },
  { match: "silicones", display: "silicones" },
  { match: "phthalate", display: "phthalates" },
  { match: "phthalates", display: "phthalates" },
  { match: "preservative", display: "preservatives" },
  { match: "preservatives", display: "preservatives" },
  { match: "humectant", display: "humectants" },
  { match: "humectants", display: "humectants" },
  { match: "essential oil", display: "essential oils" },
  { match: "essential oils", display: "essential oils" },
  { match: "retinoid", display: "retinoids" },
  { match: "retinoids", display: "retinoids" },
];

export interface IngredientEntry {
  /** Exactly as listed, for example "Butyrospermum Parkii (Shea) Butter". */
  raw: string;
  /** The listing with parenthetical common names removed. */
  inci: string;
  /** Normalized INCI name; the identity of an ingredient across products. */
  key: string;
  /** Normalized common names found in parentheses. */
  commonNames: string[];
  /** 1-based position in the ingredient list. */
  position: number;
}

export interface AliasGroup {
  key: string;
  /** Distinct INCI spellings seen in the catalog. */
  inciNames: string[];
  /** Distinct common names seen in the catalog, for example "shea". */
  aliases: string[];
  /** Distinct raw listings seen in the catalog. */
  rawListings: string[];
  /** Every token form that identifies this ingredient. */
  tokens: Set<string>;
  /** Squashed key and aliases, for phrase matching. */
  squashed: string[];
}

export interface AliasIndex {
  groups: Map<string, AliasGroup>;
}

export interface IngredientMatch {
  entry: IngredientEntry;
  group: AliasGroup;
}

export interface TermMatch {
  /** The term resolves to a listed ingredient. */
  exact: IngredientMatch[];
  /** The term shares a word with a listed ingredient but is not the same name. */
  partial: IngredientMatch[];
}

export interface DetectedIngredientTerm {
  /** The wording used in the question, for example "almond oil". */
  term: string;
  groups: AliasGroup[];
  /** True when only part of the wording matched a catalog name. */
  partial: boolean;
  /** True for ingredient classes ("parabens") that the catalog never names. */
  classTerm?: boolean;
}

export function parseIngredientList(list: string): IngredientEntry[] {
  return list
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((raw, index) => {
      const commonNames: string[] = [];
      const inci = raw
        .replace(PARENTHETICAL, (_match, inner: string) => {
          const normalized = normalizeForMatch(inner);
          if (normalized) commonNames.push(normalized);
          return " ";
        })
        .replace(/\s+/g, " ")
        .trim();
      return {
        raw,
        inci,
        key: normalizeForMatch(inci),
        commonNames: unique(commonNames),
        position: index + 1,
      };
    });
}

export function buildAliasIndex(products: readonly Product[]): AliasIndex {
  const groups = new Map<string, AliasGroup>();

  for (const product of products) {
    for (const entry of parseIngredientList(product.ingredientList)) {
      let group = groups.get(entry.key);
      if (!group) {
        group = {
          key: entry.key,
          inciNames: [],
          aliases: [],
          rawListings: [],
          tokens: new Set<string>(),
          squashed: [],
        };
        groups.set(entry.key, group);
      }
      if (!group.inciNames.includes(entry.inci)) group.inciNames.push(entry.inci);
      if (!group.rawListings.includes(entry.raw)) group.rawListings.push(entry.raw);
      for (const alias of entry.commonNames) {
        if (!group.aliases.includes(alias)) group.aliases.push(alias);
      }
    }
  }

  for (const group of groups.values()) {
    const sources = [group.key, ...group.aliases];
    for (const source of sources) {
      for (const token of tokenize(source)) {
        for (const form of tokenForms(token)) group.tokens.add(form);
      }
      const squashed = squash(source);
      if (squashed.length >= 3) group.squashed.push(squashed);
    }
    group.squashed = unique(group.squashed);
  }

  return { groups };
}

/**
 * Normalizes question text for matching. "tree nut(s)" is folded into one
 * token so the allergen class is never read as the tea tree ingredient, and
 * "vit" is expanded to "vitamin".
 */
export function prepareQuestionText(text: string): string {
  return normalizeForMatch(text)
    .replace(/\btree\s+nuts?\b/g, "treenut")
    .replace(/\bvit\b/g, "vitamin");
}

interface GroupMatch {
  group: AliasGroup;
  partial: boolean;
}

/**
 * Finds the catalog ingredient groups a wording refers to.
 *
 * Exact: every meaningful word of the term appears in the group's names
 * ("sweet almond oil" -> Prunus Amygdalus Dulcis Oil), or the term is the
 * tail of a catalog alias ("vitamin b5" -> "Provitamin B5").
 *
 * Partial: at least one meaningful word matches while another does not
 * ("colloidal oat" -> Avena Sativa (Oat) Kernel Flour). Single letters never
 * make a match partial, so "vitamin c" does not resolve to "vitamin e".
 */
export function findGroupsForTerm(index: AliasIndex, term: string): GroupMatch[] {
  const tokens = unique(tokenize(term).filter((token) => !FORM_WORDS.has(token)));
  if (tokens.length === 0) return [];

  const strongTokens = tokens.filter((token) => token.length >= 3);
  if (strongTokens.length === 0) return [];

  const squashedTerm = squash(term);
  const matches: GroupMatch[] = [];

  for (const group of index.groups.values()) {
    const present = (token: string) =>
      tokenForms(token).some((form) => group.tokens.has(form));

    const allTokensPresent = tokens.every(present);
    const phraseMatch =
      squashedTerm.length >= 3 &&
      group.squashed.some(
        (candidate) =>
          candidate === squashedTerm ||
          (squashedTerm.length >= 5 && candidate.endsWith(squashedTerm)),
      );

    if (allTokensPresent || phraseMatch) {
      matches.push({ group, partial: false });
      continue;
    }

    const matched = strongTokens.filter(present);
    const unmatched = tokens.filter((token) => !present(token));
    const isPartial =
      tokens.length >= 2 &&
      matched.length >= 1 &&
      unmatched.every((token) => token.length >= 3);
    if (isPartial) matches.push({ group, partial: true });
  }

  return matches;
}

/** Resolves a wording against one product's ingredient list. */
export function matchIngredientTerm(
  index: AliasIndex,
  product: Product,
  term: string,
): TermMatch {
  const entries = parseIngredientList(product.ingredientList);
  const exact: IngredientMatch[] = [];
  const partial: IngredientMatch[] = [];

  for (const { group, partial: isPartial } of findGroupsForTerm(index, term)) {
    for (const entry of entries) {
      if (entry.key !== group.key) continue;
      (isPartial ? partial : exact).push({ entry, group });
    }
  }

  return { exact, partial };
}

/**
 * Finds the ingredient wordings a shopper used.
 *
 * The text is split into runs of content words and each run is matched
 * longest-first, so "sweet almond oil" is read as one term and "coconut oil
 * in this balm" yields "coconut" and "balm" separately.
 */
export function findIngredientTerms(index: AliasIndex, text: string): DetectedIngredientTerm[] {
  const prepared = prepareQuestionText(text);
  const words = prepared.split(" ").filter((word) => word.length > 0);
  // A single letter is only part of a name when it follows "vitamin"
  // ("vitamin e", "provitamin b5"), never on its own.
  const isContent = (word: string, previous: string | undefined) => {
    if (word.length === 1) return previous === "vitamin" || previous === "provitamin";
    return !RUN_STOPWORDS.has(word) && !FORM_WORDS.has(word);
  };

  const runs: number[][] = [];
  let current: number[] = [];
  words.forEach((word, position) => {
    if (isContent(word, words[position - 1])) {
      current.push(position);
    } else if (current.length > 0) {
      runs.push(current);
      current = [];
    }
  });
  if (current.length > 0) runs.push(current);

  const consumed = new Set<number>();
  const detected: DetectedIngredientTerm[] = [];

  for (const run of runs) {
    let found = true;
    while (found) {
      found = false;
      let best: { term: string; positions: number[]; groups: AliasGroup[]; partial: boolean } | null =
        null;

      for (let length = Math.min(3, run.length); length >= 1; length--) {
        for (let start = 0; start + length <= run.length; start++) {
          const positions = run.slice(start, start + length);
          if (positions.some((position) => consumed.has(position))) continue;

          const term = positions.map((position) => words[position]).join(" ");
          if (EXCLUDED_TERMS.has(term)) continue;
          if (length === 1 && WEAK_QUALIFIERS.has(term)) continue;

          const matches = findGroupsForTerm(index, term);
          const exact = matches.filter((match) => !match.partial).map((match) => match.group);
          if (exact.length > 0) {
            if (!detected.some((item) => item.term === term)) {
              detected.push({ term, groups: exact, partial: false });
            }
            positions.forEach((position) => consumed.add(position));
            found = true;
            break;
          }
          const partial = matches.filter((match) => match.partial).map((match) => match.group);
          if (partial.length > 0 && !best) {
            best = { term, positions, groups: partial, partial: true };
          }
        }
        if (best && !best.partial) break;
      }

      if (best && !best.positions.some((position) => consumed.has(position))) {
        // A partial that overlaps a term already matched exactly adds nothing
        // ("vitamin e tocopherol" after "vitamin e").
        best.positions.forEach((position) => consumed.add(position));
        if (!detected.some((item) => item.term === best.term)) {
          detected.push({ term: best.term, groups: best.groups, partial: best.partial });
        }
        found = true;
      }
    }
  }

  for (const { match, display } of INGREDIENT_CLASS_TERMS) {
    if (!new RegExp(`\\b${match}\\b`).test(prepared)) continue;
    if (detected.some((item) => item.term === display)) continue;
    detected.push({ term: display, groups: [], partial: false, classTerm: true });
  }

  return detected;
}

/**
 * Ingredient wordings a shopper asks about that the catalog never names
 * ("argan oil", "retinol", "linalool"). The catalog index cannot find them, so
 * they are read from the question itself: a short run of content words that
 * sits right before "in it / in this / inside" in a sentence with a
 * containment cue ("does it have ...", "is there ...", "contains ...").
 *
 * Broad classes (nuts, oils, fragrance, preservatives) are excluded because
 * "not listed" would invite a claim the record cannot support.
 */
const ASKED_CUES = new Set([
  "is", "are", "was", "were", "does", "do", "did", "can", "could", "would", "will", "should",
  "have", "has", "had", "contain", "contains", "containing", "include", "includes", "including",
]);

const ASKED_CONTAIN_CUES = new Set([
  "contain", "contains", "containing", "include", "includes", "including",
]);

const ASKED_SKIPPABLE = new Set([
  "a", "an", "the", "this", "that", "it", "its", "there", "any", "some", "you", "your", "my",
  "our", "their", "product", "products", "item", "items", "formula", "label", "list", "maybe",
  "actually", "really", "also", "just", "even", "only", "still", "please", "of",
]);

const ASKED_TERMINATORS = new Set(["in", "inside", "within"]);

const ASKED_BLOCKED = new Set([
  // broad classes: "not listed" would not mean "absent"
  "nut", "nuts", "treenut", "treenuts", "tree", "peanut", "peanuts", "dairy", "milk", "soy",
  "soya", "gluten", "wheat", "egg", "eggs", "fish", "shellfish", "sesame",
  "fragrance", "scent", "perfume", "chemical", "chemicals", "natural", "synthetic", "mineral",
  "botanical", "active", "actives", "essential", "paraben", "parabens", "sulfate", "sulfates",
  "silicone", "silicones", "phthalate", "phthalates", "preservative", "preservatives",
  "humectant", "humectants", "retinoid", "retinoids", "ingredient", "ingredients",
  // product forms that are not ingredient names
  "cream", "butter", "cleanser", "moisturizer", "moisturiser", "gift",
  // generic words that are not ingredient names
  "anything", "something", "everything", "nothing", "thing", "things", "stuff", "else", "more",
  "less", "much", "many", "lot", "bit", "kind", "type", "way", "time", "day", "night", "morning",
  "come", "comes", "coming", "go", "goes", "going", "work", "works", "working", "help", "helps",
  "last", "lasts", "stay", "keep", "keeps", "store", "stored", "mix", "layer", "wash", "rinse",
  "look", "feel", "taste", "break", "change", "find", "found", "see", "read", "say", "says",
  "tell", "show", "mean", "means", "test", "tested", "absorb", "suitable", "safe",
  "okay", "fine", "good", "bad", "better", "best", "enough", "common", "people", "person",
  "friend", "family", "doctor", "dermatologist", "brand", "brands", "company", "store", "shop",
  "website", "site", "online", "elsewhere", "now", "today", "recently", "currently", "already",
  "again", "maybe", "perhaps", "probably", "definitely", "sure", "certainly", "literally",
  "basically", "honestly", "obviously", "clearly", "hopefully", "mainly", "mostly", "usually",
  "normally", "often", "sometimes", "weather", "summer", "winter", "heat", "cold", "shower",
  "bath", "pool", "sun", "routine", "regimen", "order", "purchase", "batch", "batches",
  "actually", "really", "just", "also", "only", "still", "even", "please", "quite", "rather",
  "pretty", "very", "well", "alot",
]);

/** Words that only name an ingredient when something follows ("vitamin c"). */
const ASKED_PREFIX_ONLY = new Set(["vitamin", "vitamins", "provitamin"]);

export function findAskedTerms(text: string): string[] {
  const found: string[] = [];

  for (const rawSentence of splitSentences(text)) {
    const words = prepareQuestionText(rawSentence).split(" ").filter((word) => word.length > 0);
    if (words.length === 0) continue;

    const isContent = (position: number): boolean => {
      const word = words[position];
      if (!word) return false;
      if (word.length === 1) {
        const previous = words[position - 1];
        return previous === "vitamin" || previous === "provitamin";
      }
      return !RUN_STOPWORDS.has(word);
    };

    const collect = (position: number, direction: 1 | -1): string[] => {
      const run: string[] = [];
      let cursor = position;
      while (run.length < 3 && isContent(cursor)) {
        const word = words[cursor];
        if (!word) break;
        if (direction === 1) run.push(word);
        else run.unshift(word);
        cursor += direction;
      }
      return run;
    };

    const isValid = (run: string[]): boolean => {
      if (run.length === 0) return false;
      const first = run[0] ?? "";
      if (run.length === 1 && FORM_WORDS.has(first)) return false;
      if (ASKED_PREFIX_ONLY.has(first) && (run[1] ?? "").length !== 1) return false;
      for (let index = 0; index < run.length; index += 1) {
        const word = run[index] ?? "";
        if (ASKED_BLOCKED.has(word)) return false;
        // "argan oil" is a name, "oil" on its own is not, and "nut oil" stays
        // out because the class word is not the last word of the run.
        if (FORM_WORDS.has(word) && index < run.length - 1) return false;
      }
      return true;
    };

    const add = (run: string[]): void => {
      if (!isValid(run)) return;
      const term = run.join(" ");
      if (!found.includes(term)) found.push(term);
    };

    const hasCueBefore = (start: number): boolean => {
      for (let cursor = start - 1, steps = 0; cursor >= 0 && steps < 4; cursor -= 1, steps += 1) {
        const word = words[cursor];
        if (!word) return false;
        if (ASKED_CUES.has(word)) return true;
        if (!ASKED_SKIPPABLE.has(word)) return false;
      }
      return false;
    };

    words.forEach((word, position) => {
      if (ASKED_TERMINATORS.has(word)) {
        const run = collect(position - 1, -1);
        if (run.length > 0 && hasCueBefore(position - run.length)) add(run);
      }
      if (ASKED_CONTAIN_CUES.has(word)) {
        let start = position + 1;
        for (let steps = 0; steps < 4 && ASKED_SKIPPABLE.has(words[start] ?? ""); steps += 1) {
          start += 1;
        }
        add(collect(start, 1));
      }
    });
  }

  return found;
}

/**
 * Every ingredient token a draft may use for this product: the listed names
 * plus the catalog's own common names for them.
 */
export function supportedIngredientTokens(index: AliasIndex, product: Product): Set<string> {
  const tokens = new Set<string>();
  for (const entry of parseIngredientList(product.ingredientList)) {
    for (const token of tokenize(entry.raw)) {
      for (const form of tokenForms(token)) tokens.add(form);
    }
    const group = index.groups.get(entry.key);
    if (group) {
      for (const token of group.tokens) tokens.add(token);
    }
  }
  return tokens;
}

/** Every token that belongs to an ingredient name anywhere in the catalog. */
export function allIngredientTokens(index: AliasIndex): Set<string> {
  const tokens = new Set<string>();
  for (const group of index.groups.values()) {
    for (const token of group.tokens) tokens.add(token);
    for (const listing of group.rawListings) {
      for (const token of tokenize(listing)) {
        for (const form of tokenForms(token)) tokens.add(form);
      }
    }
  }
  return tokens;
}
