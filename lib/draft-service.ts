import { getConfig, type AppConfig } from "@/lib/config";
import { loadCatalog } from "@/lib/catalog/catalog-repository";
import { buildAliasIndex, type AliasIndex } from "@/lib/ingredients/alias-index";
import { detectProductMismatch, resolveProduct } from "@/lib/retrieval/product-resolution";
import { retrieveEvidence } from "@/lib/retrieval/evidence";
import { buildDraftPrompt } from "@/lib/prompt/build-prompt";
import { UNANSWERABLE_REPLY } from "@/lib/prompt/template";
import { runPreflight } from "@/lib/guardrails/preflight";
import { checkGrounding } from "@/lib/guardrails/grounding-check";
import {
  createOpenRouterGenerator,
  LlmConfigError,
  LlmUpstreamError,
  type GenerateFn,
  type GenerateResult,
} from "@/lib/llm/openrouter";
import { cleanDraft, sanitizeUserText } from "@/lib/text";
import type { Product } from "@/types/product";
import type {
  DraftError,
  DraftRequest,
  DraftResponse,
  GroundingDecision,
  ModelInfo,
  PreflightDecision,
} from "@/types/draft";

/**
 * Draft orchestration: resolve the product, retrieve evidence, build the
 * prompt, generate, verify, and return a merchant-ready reply.
 *
 * Every step is injectable so the whole pipeline can run offline in tests and
 * evaluations with a stub model.
 */

export const MAX_QUESTION_LENGTH = 2000;

export interface DraftDependencies {
  catalog?: readonly Product[];
  aliasIndex?: AliasIndex;
  generate?: GenerateFn;
  config?: AppConfig;
}

const PREFLIGHT_NOT_RUN: PreflightDecision = {
  enabled: false,
  triggered: false,
  topicId: null,
  topicLabel: null,
  trigger: null,
  detail: null,
};

function toModelInfo(result: GenerateResult): ModelInfo {
  return {
    id: result.modelId,
    latencyMs: result.latencyMs,
    finishReason: result.finishReason,
    usage: result.usage,
  };
}

function toError(error: unknown): DraftError {
  if (error instanceof LlmConfigError) return { code: "missing_api_key", message: error.message };
  if (error instanceof LlmUpstreamError) return { code: "upstream_error", message: error.message };
  if (error instanceof Error) return { code: "unexpected_error", message: error.message };
  return { code: "unexpected_error", message: "Something went wrong while drafting the reply." };
}

export async function createDraft(
  request: DraftRequest,
  dependencies: DraftDependencies = {},
): Promise<DraftResponse> {
  const config = dependencies.config ?? getConfig();
  const question = sanitizeUserText(request.question ?? "");

  if (question.length === 0) {
    return {
      status: "error",
      draft: null,
      question,
      product: null,
      resolution: { source: "none", confidence: 0, candidates: [] },
      evidence: [],
      guard: { preflight: PREFLIGHT_NOT_RUN, grounding: null, mismatch: null },
      model: null,
      prompt: null,
      error: { code: "invalid_request", message: "Enter a shopper question." },
    };
  }
  if (question.length > MAX_QUESTION_LENGTH) {
    return {
      status: "error",
      draft: null,
      question,
      product: null,
      resolution: { source: "none", confidence: 0, candidates: [] },
      evidence: [],
      guard: { preflight: PREFLIGHT_NOT_RUN, grounding: null, mismatch: null },
      model: null,
      prompt: null,
      error: {
        code: "invalid_request",
        message: `The question is too long (${question.length} characters, maximum ${MAX_QUESTION_LENGTH}).`,
      },
    };
  }

  const catalog = dependencies.catalog ?? (await loadCatalog());
  const aliasIndex = dependencies.aliasIndex ?? buildAliasIndex(catalog);

  // 1. Determine the product the question is about.
  const { product, resolution } = resolveProduct(
    catalog,
    { productId: request.productId, question },
    aliasIndex,
  );
  if (!product) {
    return {
      status: "needs_product",
      draft: null,
      question,
      product: null,
      resolution,
      evidence: [],
      guard: { preflight: PREFLIGHT_NOT_RUN, grounding: null, mismatch: null },
      model: null,
      prompt: null,
      error: request.productId
        ? {
            code: "invalid_request",
            message: `Product ${request.productId} is not in the catalog.`,
          }
        : null,
    };
  }

  // 2. Retrieve the fields that matter for this question.
  const { evidence } = retrieveEvidence(product, question, aliasIndex);

  // 3. Build the prompt.
  const prompt = buildDraftPrompt({
    product,
    question,
    evidence,
    includeAppendix: config.promptAppendix,
  });

  const mismatch = detectProductMismatch(question, product, aliasIndex);
  const preflight = runPreflight(question, product, { enabled: config.preflightGuard });

  const base = {
    question,
    product,
    resolution,
    evidence,
    model: null as ModelInfo | null,
    prompt: {
      system: prompt.system,
      user: prompt.user,
      includesAppendix: prompt.includesAppendix,
    },
    error: null as DraftError | null,
  };

  if (request.dryRun) {
    return {
      ...base,
      status: "dry_run",
      draft: preflight.triggered ? UNANSWERABLE_REPLY : null,
      guard: { preflight, grounding: null, mismatch },
    };
  }

  // 4. Pre-flight guard: refuse without a model call when the catalog is silent.
  if (preflight.triggered) {
    return {
      ...base,
      status: "unanswerable",
      draft: UNANSWERABLE_REPLY,
      guard: { preflight, grounding: null, mismatch },
    };
  }

  // 5. Generate.
  let result: GenerateResult;
  try {
    const generate = dependencies.generate ?? createOpenRouterGenerator();
    result = await generate({ system: prompt.system, prompt: prompt.user });
  } catch (error) {
    return {
      ...base,
      status: "error",
      draft: null,
      guard: { preflight, grounding: null, mismatch },
      error: toError(error),
    };
  }

  const cleaned = cleanDraft(result.text);
  if (cleaned.length === 0) {
    return {
      ...base,
      status: "error",
      draft: null,
      guard: { preflight, grounding: null, mismatch },
      model: toModelInfo(result),
      error: { code: "empty_draft", message: "The model returned an empty draft. Try again." },
    };
  }

  // 6. Verify the draft against the product record.
  const checked = checkGrounding({ draft: cleaned, product, question, aliasIndex });
  const grounding: GroundingDecision = config.groundingCheck
    ? checked
    : { ...checked, enabled: false, passed: true, reason: null, flaggedTerms: [] };

  const draft = grounding.enabled && !grounding.passed ? UNANSWERABLE_REPLY : cleaned;
  const status = draft === UNANSWERABLE_REPLY ? "unanswerable" : "answered";

  return {
    ...base,
    status,
    draft,
    guard: { preflight, grounding, mismatch },
    model: toModelInfo(result),
  };
}
