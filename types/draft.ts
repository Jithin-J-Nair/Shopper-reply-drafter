import type { Product, ProductField } from "@/types/product";

export type DraftStatus =
  /** The model produced a reply that passed the grounding check. */
  | "answered"
  /** The reply is the exact fallback sentence (pre-flight guard, model, or grounding check). */
  | "unanswerable"
  /** No product could be determined from the request. */
  | "needs_product"
  /** Prompt and evidence were built but no model call was made. */
  | "dry_run"
  /** Configuration, validation or upstream failure. */
  | "error";

export interface EvidenceItem {
  field: ProductField;
  label: string;
  /** The field value, or a short note when the field is empty. */
  excerpt: string;
  /** Why retrieval selected this field for the question. */
  reason: string;
}

export type ResolutionSource =
  | "explicit"
  | "id_in_question"
  | "handle_in_question"
  | "title_in_question"
  | "keyword"
  | "ambiguous"
  | "none";

export interface ProductCandidate {
  productId: string;
  title: string;
  productType: string;
  score: number;
}

export interface ProductResolution {
  source: ResolutionSource;
  confidence: number;
  candidates: ProductCandidate[];
}

export interface PreflightDecision {
  enabled: boolean;
  triggered: boolean;
  topicId: string | null;
  topicLabel: string | null;
  /** The words in the question that triggered the topic. */
  trigger: string | null;
  detail: string | null;
}

export type GroundingFailureReason =
  | "abstention_phrase"
  | "soft_refusal"
  | "unsupported_claim"
  | "absence_claim"
  | "unsupported_term"
  | "unsupported_free_from"
  | "unsupported_currency";

export interface GroundingDecision {
  enabled: boolean;
  passed: boolean;
  reason: GroundingFailureReason | null;
  flaggedTerms: string[];
  /** Product fields whose wording appears in the draft. */
  supportingFields: ProductField[];
}

export interface ProductMismatch {
  /** Product-type words the shopper used that do not match the selected product. */
  mentionedTypes: string[];
  detail: string;
}

export interface DraftRequest {
  question: string;
  /** Omit to detect the product from the question text. */
  productId?: string;
  /** Build the prompt and run the deterministic guards without calling the model. */
  dryRun?: boolean;
}

export interface DraftError {
  code:
    | "invalid_request"
    | "missing_api_key"
    | "upstream_error"
    | "empty_draft"
    | "unexpected_error";
  message: string;
}

export interface ModelInfo {
  id: string;
  latencyMs: number;
  finishReason: string | null;
  usage: {
    inputTokens: number | null;
    outputTokens: number | null;
    totalTokens: number | null;
  } | null;
}

export interface DraftResponse {
  status: DraftStatus;
  /** Merchant-ready reply, or `null` when no draft could be produced. */
  draft: string | null;
  question: string;
  product: Product | null;
  resolution: ProductResolution;
  evidence: EvidenceItem[];
  guard: {
    preflight: PreflightDecision;
    grounding: GroundingDecision | null;
    mismatch: ProductMismatch | null;
  };
  model: ModelInfo | null;
  prompt: {
    system: string;
    user: string;
    /** True when the optional handling notes are appended to the base template. */
    includesAppendix: boolean;
  } | null;
  error: DraftError | null;
}
