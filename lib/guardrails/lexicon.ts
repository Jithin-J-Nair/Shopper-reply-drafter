/**
 * Word lists used by the guardrails.
 *
 * The grounding check works by asking, for every word in a draft: "where did
 * this come from?" A word is acceptable when it is
 *
 *   - in the product record (any evidence field), or
 *   - a catalog common name for one of the product's listed ingredients, or
 *   - a generic word that carries no product-specific claim, or
 *   - echoed from the shopper's question inside a negated sentence
 *     ("almond oil is not listed").
 *
 * The generic list is deliberately limited to function words, reply structure
 * and ingredient-form words. Body parts, frequencies and property words
 * ("face", "twice", "soothing", "unscented") are NOT generic: they must come
 * from the product record, otherwise a draft could invent usage or benefits.
 */

const FUNCTION_WORDS = [
  "a", "about", "above", "after", "again", "against", "all", "also", "although", "always", "am",
  "among", "an", "and", "any", "anyone", "anything", "are", "around", "as", "at", "be", "because",
  "been", "before", "being", "below", "between", "both", "but", "by", "can", "cannot", "could",
  "did", "do", "does", "doing", "done", "down", "during", "each", "either", "else", "ever",
  "every", "everyone", "everything", "few", "for", "from", "further", "had", "has", "have",
  "having", "he", "her", "here", "hers", "herself", "him", "himself", "his", "how", "however",
  "i", "if", "in", "into", "is", "it", "its", "itself", "just", "me", "might", "mine", "more",
  "most", "much", "must", "my", "myself", "neither", "never", "no", "nor", "not", "nothing",
  "now", "of", "off", "on", "once", "only", "or", "other", "others", "our", "ours", "ourselves",
  "out", "over", "own", "per", "perhaps", "quite", "rather", "really", "same", "she", "should",
  "since", "so", "some", "someone", "something", "still", "such", "than", "that", "the", "their",
  "theirs", "them", "themselves", "then", "there", "these", "they", "this", "those", "though",
  "through", "thus", "to", "too", "under", "until", "up", "upon", "us", "very", "was", "we",
  "were", "what", "whatever", "when", "whenever", "where", "whereas", "wherever", "whether",
  "which", "while", "who", "whoever", "whom", "whose", "why", "will", "with", "within",
  "without", "would", "yes", "yet", "you", "your", "yours", "yourself", "yourselves",
  // contractions and chat shorthand
  "it's", "that's", "there's", "what's", "i'm", "im", "ive", "i've", "id", "i'd", "i'll", "don't",
  "dont", "doesn't", "doesnt", "didn't", "didnt", "isn't", "isnt", "aren't", "arent", "wasn't",
  "wasnt", "weren't", "werent", "can't", "cant", "won't", "wont", "wouldn't", "wouldnt",
  "couldn't", "couldnt", "shouldn't", "shouldnt", "hasn't", "hasnt", "haven't", "havent",
  "hadn't", "hadnt", "mustn't", "mustnt", "let's", "lets", "ok", "okay", "hi", "hey", "hello",
  "please", "thanks", "thank", "thx", "sorry", "lol", "plz", "pls", "btw", "yeah", "yep",
  "nope", "x",
];

const REPLY_WORDS = [
  // talking about the listing
  "list", "lists", "listed", "listing", "listings", "detail", "details", "product", "products",
  "page", "pages", "information", "info", "provide", "provided", "provides", "providing", "show",
  "shows", "shown", "showing", "mention", "mentions", "mentioned", "state", "states", "stated",
  "stating", "say", "says", "said", "specify", "specifies", "specified", "indicate", "indicates",
  "indicated", "describe", "describes", "described", "note", "notes", "noted", "include",
  "includes", "included", "including", "contain", "contains", "containing", "contained", "appear",
  "appears", "appearing", "name", "names", "named", "call", "called", "label", "labels",
  "labeled", "labelled", "claim", "claims", "claimed", "add", "adds", "added", "give", "gives",
  "given", "tell", "tells", "told", "read", "reads", "quote", "quotes", "quoted", "refer",
  "refers", "reference", "referenced", "according", "based", "base", "consist", "consists",
  "comprise", "comprising", "make", "makes", "made", "making", "use", "used", "uses", "using",
  "apply", "applies", "applying", "application", "recommend", "recommends", "recommended",
  "suggest", "suggests", "suggested", "suggestion", "instruction", "instructions", "direction",
  "directions", "usage", "guide", "guidance", "wording",
  // catalog nouns
  "ingredient", "ingredients", "formulation", "formula", "allergen", "allergens", "statement",
  "statements", "description", "title", "type", "types", "category", "vendor", "supplier",
  "brand", "catalog", "catalogue", "data", "record", "records", "field", "fields", "section",
  "part", "parts", "line", "lines", "entry", "entries", "size", "sizes", "price", "prices",
  "pricing", "cost", "costs", "amount", "quantity", "option", "options", "variant", "variants",
  "available", "availability", "offer", "offers", "offered", "sell", "sells", "sold", "purchase",
  "buy", "buying", "order", "orders", "ordered", "item", "items", "unit", "units", "container",
  "packaging", "weight", "volume", "measure", "measurement", "gram", "grams", "milliliter",
  "milliliters", "millilitre", "millilitres", "ounce", "ounces", "percent", "bottle", "jar",
  "tin", "tub", "tube", "stick", "bar", "pouch", "box", "pack", "set", "sets", "piece", "pieces",
  // unit abbreviations: formatting, not claims. The number itself is still checked.
  "ml", "g", "kg", "oz", "lb", "lbs",
  "single", "multiple", "several", "many", "few", "some", "none", "another", "one", "two",
  "three", "four", "five", "six", "seven", "eight", "nine", "ten", "twelve", "twenty", "thirty",
  "forty", "fifty", "hundred", "half", "quarter", "test", "tests", "testing", "inci", "latin",
  "common", "commonly", "known", "sometimes", "usually", "often", "exactly", "specifically",
  "example", "like", "different", "similar", "instead", "via", "etc", "facility", "factory",
  // reply etiquette
  "answer", "answers", "question", "questions", "ask", "asked", "asking", "shopper", "customer",
  "merchant", "team", "store", "shop", "website", "site", "online", "help", "hope", "happy",
  "glad", "welcome", "dear", "appreciate", "apologize", "apologies", "confirm", "confirmed",
  "checking", "check", "checked", "verify", "verified", "look", "looked", "looking", "see",
  "seen", "find", "found", "unable", "able", "sure", "certain", "know", "aware", "understand",
  "let", "feel", "free", "reach", "contact", "message", "reply", "respond", "response", "back",
  "soon", "quickly", "asap", "today", "currently", "right", "moment", "time", "times", "day",
  "days", "week", "weeks", "month", "months", "year", "years", "first", "second", "third",
  "last", "final", "next", "previous", "step", "steps",
  // absence and caution
  "absent", "absence", "lack", "lacks", "lacking", "missing", "unlisted", "unavailable",
  "unknown", "unclear", "uncertain", "unspecified", "need", "needs", "needed", "require",
  "required", "requires", "allergy", "allergies", "allergic", "reaction", "reactions", "react",
  "reacts", "sensitive", "sensitivity", "intolerant", "intolerance", "avoid", "avoiding",
  "condition", "conditions", "skin",
];

const INGREDIENT_FORM_WORDS = [
  "oil", "oils", "extract", "extracts", "seed", "seeds", "flower", "leaf", "leaves", "root",
  "fruit", "kernel", "butter", "wax", "juice", "powder", "acid", "gum", "flour", "bark", "peel",
  "oxide", "oxides", "dioxide", "glucoside", "ester", "esters", "derivative", "derivatives",
  "derived", "source", "sources", "component", "components", "compound", "compounds", "blend",
  "blends", "blended", "form", "forms", "mixture", "mix", "mixes", "mixed",
];

export const GENERIC_WORDS: ReadonlySet<string> = new Set([
  ...FUNCTION_WORDS,
  ...REPLY_WORDS,
  ...INGREDIENT_FORM_WORDS,
]);

/**
 * Words that show a sentence is talking about what the listing or the product
 * record says, rather than about the product itself.
 *
 * A negated sentence may echo the shopper's wording only when one of these is
 * present. That keeps "X is not listed in the product details" and "the
 * product details do not say whether X" supported, while "it does not contain
 * X" and "there are no X in this product" are treated as claims of absence.
 */
export const LISTING_CUES: ReadonlySet<string> = new Set([
  // the record and its fields
  "list", "lists", "listed", "listing", "listings", "label", "labels", "labeled", "labelled",
  "ingredient", "ingredients", "detail", "details", "information", "info", "record", "records",
  "page", "pages", "description", "catalog", "catalogue", "data", "field", "fields", "section",
  "statement", "statements", "instruction", "instructions", "usage", "directions", "size",
  "sizes", "price", "prices",
  // verbs of reporting what the record says
  "appear", "appears", "appearing", "show", "shows", "shown", "showing", "state", "states",
  "stated", "mention", "mentions", "mentioned", "say", "says", "said", "specify", "specifies",
  "specified", "indicate", "indicates", "indicated", "describe", "describes", "described",
  "note", "notes", "noted", "provide", "provides", "provided", "read", "reads", "quote",
  "quotes", "quoted",
]);

/**
 * Words that assert a certification, policy, safety claim or origin. A draft
 * may only use them when the product record itself contains them, so
 * "Yes, it is vegan" or "Yes, we ship to Canada" can never pass, even when the
 * shopper's question used the same word.
 */
export const CLAIM_TERMS: ReadonlySet<string> = new Set([
  // certifications and lifestyle claims
  "vegan", "vegetarian", "cruelty", "organic", "certified", "certification", "certifications",
  "hypoallergenic", "comedogenic", "dermatologist", "clinically", "gluten", "gmo", "halal",
  "kosher", "sustainable", "sustainability", "biodegradable", "reef", "eco",
  // safety and medical
  "safe", "safely", "safety", "unsafe", "pregnancy", "pregnant", "nursing", "breastfeeding",
  "tested",
  // store policies
  "ship", "ships", "shipping", "shipped", "shipment", "delivery", "deliver", "delivered",
  "dispatch", "postage", "courier", "refund", "refunds", "return", "returns", "exchange",
  "exchanges", "stock", "restock", "restocked",
  // shelf life and origin
  "expires", "expire", "expiry", "expiration", "shelf", "country", "origin", "manufactured",
]);

/** Words that negate the sentence they appear in. */
export const NEGATION_CUES: ReadonlySet<string> = new Set([
  "not", "no", "none", "nothing", "neither", "nor", "never", "without", "absent", "absence",
  "lack", "lacks", "lacking", "missing", "unlisted", "unavailable", "unknown", "unclear",
  "uncertain", "unspecified", "cannot", "can't", "cant", "dont", "don't", "doesnt", "doesn't",
  "didnt", "didn't", "isnt", "isn't", "arent", "aren't", "wasnt", "wasn't", "werent", "weren't",
  "hasnt", "hasn't", "havent", "haven't", "hadnt", "hadn't", "wont", "won't", "wouldnt",
  "wouldn't", "shouldnt", "shouldn't", "couldnt", "couldn't", "mustnt", "mustn't",
]);

/** Currency symbols and units. The catalog gives prices without a currency. */
export const CURRENCY_SYMBOL_PATTERN = /[$€£¥₹]/;
export const CURRENCY_WORDS: ReadonlySet<string> = new Set([
  "usd", "eur", "gbp", "jpy", "inr", "cad", "aud", "chf", "dollar", "dollars", "euro", "euros",
  "pound", "pounds", "yen", "rupee", "rupees", "cents", "cent", "pence", "penny",
]);

/** Phrases that are not "X-free" claims even though they end in "free". */
export const FREE_FROM_IGNORE = new Set(["feel free", "for free"]);
