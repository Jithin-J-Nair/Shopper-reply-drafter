import type { Product } from "@/types/product";
import type { PreflightDecision } from "@/types/draft";
import { productEvidenceText } from "@/lib/catalog/product-format";
import { prepareQuestionText } from "@/lib/ingredients/alias-index";
import { normalizeForMatch, splitSentences, tokenFormSet, tokenForms } from "@/lib/text";

/**
 * Pre-flight guard: a deterministic refusal before the model is called.
 *
 * Some shopper questions ask about things the catalog schema cannot contain:
 * shipping, returns, stock, certifications, pregnancy, shelf life, origin.
 * When the product record has nothing on the topic, the reply is the exact
 * fallback sentence and no model call is made. That removes the chance of a
 * hallucinated policy and saves tokens and latency.
 *
 * Three rules keep the guard from refusing answerable questions:
 *
 *   1. A topic only refuses when the record is silent on it. A page that does
 *      mention the topic ("For children 6 months and older", "Made in a
 *      facility that also handles tree nuts") is passed to the model.
 *   2. The topic word must sit in a sentence that asks something. "My
 *      dermatologist said to avoid them" and "I'm vegan so I need to know"
 *      are context, not questions about the product.
 *   3. A self-description ("I'm vegan", "my dermatologist") in a sentence
 *      without a direct question is ignored.
 *
 * A question that mixes an unanswerable topic with an answerable one is
 * refused as a whole: the brief requires the exact fallback sentence when the
 * answer cannot be found, and a partial answer would leave the merchant to
 * fill in the missing part.
 */

interface Topic {
  id: string;
  label: string;
  /** Global regexes, matched against the normalized question. */
  patterns: RegExp[];
  /** The record counts as evidence when it contains one of these words. */
  evidenceTokens?: string[];
  /** The record counts as evidence when it contains one of these phrases. */
  evidencePhrases?: string[];
  /** Refuse whatever the record says: no catalog field can answer this. */
  alwaysRefuse?: boolean;
  refusalDetail: string;
}

const TOPICS: Topic[] = [
  {
    id: "shipping",
    label: "Shipping and delivery",
    patterns: [
      /\bship(?:s|ping|ped|ment|ments)?\b/g,
      /\bdeliver(?:y|ies|ed|s|ing)?\b/g,
      /\bdispatch(?:ed|es|ing)?\b/g,
      /\bpostage\b/g,
      /\bcourier\b/g,
      /\btracking (?:number|info|information)\b/g,
      /\bhow long (?:does|will|would) (?:it|this|the \w+|shipping|delivery) take\b/g,
      /\bsend (?:it|this|them|the \w+) to\b/g,
      /\bdo you (?:ship|deliver|send)\b/g,
      /\bfree (?:shipping|delivery)\b/g,
    ],
    evidenceTokens: ["ship", "shipping", "delivery", "deliver", "dispatch", "postage"],
    refusalDetail: "The catalog has no shipping or delivery information.",
  },
  {
    id: "returns",
    label: "Returns and refunds",
    patterns: [
      /\brefund(?:s|ed|able)?\b/g,
      /\breturn(?:s|ed|ing)?\b/g,
      /\bexchange(?:s|d)?\b/g,
      /\bmoney back\b/g,
      /\bsend (?:it|the \w+|them) back\b/g,
      /\bwarrant(?:y|ies)\b/g,
      /\barrived? (?:cracked|broken|damaged|leaked|spilled|empty)\b/g,
      /\b(?:cracked|broken|damaged|leaked|spilled)\b[^.?!]{0,60}\b(?:box|package|parcel|shipment|delivery)\b/g,
    ],
    evidenceTokens: ["return", "returns", "refund", "exchange", "warranty"],
    refusalDetail: "The catalog has no returns, refund or warranty information.",
  },
  {
    id: "stock",
    label: "Stock and availability",
    patterns: [
      /\bin stock\b/g,
      /\bout of stock\b/g,
      /\bback in stock\b/g,
      /\brestock(?:ed|ing|s)?\b/g,
      /\bsold out\b/g,
      /\bavailability\b/g,
      /\bavailable (?:right )?now\b/g,
      /\bwhen (?:will|does|is) (?:it|this|the \w+) (?:be )?(?:back|available|restocked|return)\b/g,
      /\bcome back in\b/g,
    ],
    evidenceTokens: ["stock", "available", "availability", "restock"],
    refusalDetail: "The catalog has no inventory or restock information.",
  },
  {
    id: "certification",
    label: "Certifications and lifestyle claims",
    patterns: [
      /\bvegan\b/g,
      /\bvegetarian\b/g,
      /\bcruelty[ -]?free\b/g,
      /\banimal testing\b/g,
      /\btest(?:ed|s) on animals\b/g,
      /\borganic\b/g,
      /\bcertif(?:y|ied|ication|ications|ying)\b/g,
      /\bhypoallergenic\b/g,
      /\bnon[ -]?comedogenic\b/g,
      /\bcomedogenic\b/g,
      /\bdermatologist[- ](?:tested|approved|recommended|developed|formulated)\b/g,
      /\bclinically (?:proven|tested)\b/g,
      /\bgluten[ -]?free\b/g,
      /\bgmo[ -]?free\b/g,
      /\bhalal\b/g,
      /\bkosher\b/g,
      /\bsustainab(?:le|ility)\b/g,
      /\bbiodegradable\b/g,
      /\breef[ -]?safe\b/g,
      /\beco[ -]?friendly\b/g,
      /\bpatented\b/g,
      /\bfda\b/g,
    ],
    evidenceTokens: [
      "vegan",
      "vegetarian",
      "cruelty",
      "organic",
      "certified",
      "hypoallergenic",
      "comedogenic",
      "dermatologist",
      "gluten",
      "gmo",
      "halal",
      "kosher",
      "sustainable",
      "biodegradable",
      "reef",
      "eco",
      "patented",
      "fda",
    ],
    refusalDetail:
      "The catalog has no certification or lifestyle-claim information for this product.",
  },
  {
    id: "pregnancy",
    label: "Pregnancy and nursing",
    patterns: [/\bpregnan(?:t|cy)\b/g, /\bnursing\b/g, /\bbreast[ -]?feeding\b/g],
    evidenceTokens: ["pregnant", "pregnancy", "nursing", "breastfeeding"],
    refusalDetail: "The catalog has no pregnancy or nursing safety information.",
  },
  {
    id: "children",
    label: "Use by children or babies",
    patterns: [
      /\bchild(?:ren)?\b/g,
      /\bkids?\b/g,
      /\bbab(?:y|ies)\b/g,
      /\binfants?\b/g,
      /\bnewborns?\b/g,
      /\btoddlers?\b/g,
      /\b\d+[ -]?(?:month|week|year)s?[ -]old\b/g,
      /\b(?:month|week|year)s? old\b/g,
    ],
    evidenceTokens: [
      "child",
      "children",
      "kid",
      "kids",
      "baby",
      "babies",
      "infant",
      "infants",
      "newborn",
      "newborns",
      "toddler",
      "toddlers",
      "family",
    ],
    evidencePhrases: ["little ones", "whole family"],
    refusalDetail: "The catalog does not say whether this product is for children or babies.",
  },
  {
    id: "shelf_life",
    label: "Shelf life and how long a product lasts",
    patterns: [
      /\bshelf[ -]?life\b/g,
      /\bexpir(?:e|es|ed|y|ation)\b/g,
      /\bbest before\b/g,
      /\bhow long (?:does|will|would|can) (?:it|this|the \w+|a \w+) (?:last|go)\b/g,
      /\bhow many (?:weeks|days|months|uses|applications) (?:per|does|will|in)\b/g,
      /\bhow long is (?:it|this) good for\b/g,
      /\buse within\b/g,
    ],
    evidencePhrases: ["shelf life", "best before", "use within", "expires", "expiry"],
    refusalDetail: "The catalog has no shelf-life or usage-duration information.",
  },
  {
    id: "origin",
    label: "Country of origin",
    patterns: [
      /\bwhere (?:is|are|was|were) (?:it|this|they|the \w+) (?:made|manufactured|produced|grown|sourced)\b/g,
      /\bwhere (?:do|does) (?:you|it|this) (?:make|manufacture|produce|source)\b/g,
      /\bcountry of origin\b/g,
      /\bwhat country\b/g,
      /\bmade in (?:the )?(?:usa|u s|united states|uk|canada|china|india|france|italy|germany|australia|japan|korea|europe|eu)\b/g,
    ],
    alwaysRefuse: true,
    refusalDetail: "The catalog does not say where the product is made.",
  },
  {
    id: "facility",
    label: "Manufacturing facility and cross-contact",
    patterns: [
      /\bfacilit(?:y|ies)\b/g,
      /\bproduction line\b/g,
      /\bsame (?:production |assembly )?line\b/g,
      /\bcross[ -]?contact\b/g,
      /\bmade (?:anywhere )?near\b/g,
      /\bmanufactur(?:ed|ing)\b/g,
    ],
    evidenceTokens: ["facility"],
    evidencePhrases: ["production line", "cross contact"],
    refusalDetail:
      "The catalog has no facility or cross-contact information for this product.",
  },
];

/** Words that make a sentence a direct question about the product. */
const CORE_INTERROGATIVE =
  /\b(is|are|was|were|do|does|did|can|could|will|would|should|has|have|had|what|which|how|when|where|who|why|any)\b/;

/** "I was wondering whether ..." is a question even without an interrogative word. */
const IMPLICIT_QUESTION = /\b(wondering|wonder)\b/;

/** Text right before a match that shows the shopper is describing themselves. */
const SELF_DESCRIPTION_BEFORE = /\b(?:i'm|i am|im|my|we're|we are|our)\s+(?:a\s+)?$/;

function findTrigger(question: string, topic: Topic): string | null {
  for (const rawSentence of splitSentences(question)) {
    const sentence = prepareQuestionText(rawSentence);
    const hasDirectQuestion = rawSentence.includes("?") || CORE_INTERROGATIVE.test(sentence);
    if (!hasDirectQuestion && !IMPLICIT_QUESTION.test(sentence)) continue;

    for (const pattern of topic.patterns) {
      pattern.lastIndex = 0;
      for (const match of sentence.matchAll(pattern)) {
        const index = match.index ?? 0;
        const before = sentence.slice(Math.max(0, index - 24), index);
        if (!hasDirectQuestion && SELF_DESCRIPTION_BEFORE.test(before)) continue;
        return match[0];
      }
    }
  }
  return null;
}

function recordHasEvidence(product: Product, topic: Topic): boolean {
  const text = productEvidenceText(product);
  const forms = tokenFormSet(text);
  const normalized = normalizeForMatch(text);
  const tokenMatch = (topic.evidenceTokens ?? []).some((token) =>
    tokenForms(token).some((form) => forms.has(form)),
  );
  if (tokenMatch) return true;
  return (topic.evidencePhrases ?? []).some((phrase) => normalized.includes(phrase));
}

const NOT_RUN: PreflightDecision = {
  enabled: false,
  triggered: false,
  topicId: null,
  topicLabel: null,
  trigger: null,
  detail: null,
};

export function runPreflight(
  question: string,
  product: Product,
  options: { enabled?: boolean } = {},
): PreflightDecision {
  if (options.enabled === false) return NOT_RUN;

  for (const topic of TOPICS) {
    const trigger = findTrigger(question, topic);
    if (!trigger) continue;
    if (!topic.alwaysRefuse && recordHasEvidence(product, topic)) continue;
    return {
      enabled: true,
      triggered: true,
      topicId: topic.id,
      topicLabel: topic.label,
      trigger,
      detail: topic.refusalDetail,
    };
  }

  return { ...NOT_RUN, enabled: true };
}

/** Topic labels, exposed for tests and documentation. */
export const PREFLIGHT_TOPICS = TOPICS.map((topic) => ({
  id: topic.id,
  label: topic.label,
}));
