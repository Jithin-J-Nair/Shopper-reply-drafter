import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { APICallError, generateText } from "ai";
import { getConfig } from "@/lib/config";

/**
 * LLM service: OpenRouter through the Vercel AI SDK.
 *
 * The rest of the app depends on the small `GenerateFn` interface, not on the
 * SDK, so the model call can be replaced in tests and in offline evaluations.
 */

export class LlmConfigError extends Error {
  readonly code = "missing_api_key" as const;

  constructor(message: string) {
    super(message);
    this.name = "LlmConfigError";
  }
}

export class LlmUpstreamError extends Error {
  readonly code = "upstream_error" as const;

  constructor(message: string) {
    super(message);
    this.name = "LlmUpstreamError";
  }
}

export interface GenerateArgs {
  system: string;
  prompt: string;
}

export interface GenerateResult {
  text: string;
  modelId: string;
  latencyMs: number;
  finishReason: string | null;
  usage: {
    inputTokens: number | null;
    outputTokens: number | null;
    totalTokens: number | null;
  } | null;
}

export type GenerateFn = (args: GenerateArgs) => Promise<GenerateResult>;

/**
 * Generation settings. Temperature 0 keeps drafts reproducible, which matters
 * for evaluation: the same question should give the same draft on every run.
 */
export const GENERATION_SETTINGS = {
  temperature: 0,
  maxOutputTokens: 400,
  maxRetries: 1,
  timeoutMs: 30_000,
} as const;

function describeUpstreamError(error: unknown): string {
  if (error instanceof APICallError) {
    const status = error.statusCode ? ` (HTTP ${error.statusCode})` : "";
    const body = typeof error.responseBody === "string" ? error.responseBody.slice(0, 200) : "";
    return `The model provider rejected the request${status}: ${error.message}${body ? ` ${body}` : ""}`;
  }
  if (error instanceof Error) {
    return `The model call failed: ${error.message}`;
  }
  return "The model call failed for an unknown reason.";
}

export function createOpenRouterGenerator(): GenerateFn {
  const config = getConfig();
  if (!config.openRouterApiKey) {
    throw new LlmConfigError(
      "OPENROUTER_API_KEY is not set. Add your OpenRouter key to .env.local and restart the server.",
    );
  }

  const provider = createOpenRouter({
    apiKey: config.openRouterApiKey,
    baseURL: config.openRouterBaseUrl,
    appName: config.openRouterAppTitle,
    appUrl: config.openRouterAppUrl ?? undefined,
    compatibility: "strict",
  });
  const model = provider.chat(config.openRouterModel);

  return async ({ system, prompt }) => {
    const startedAt = Date.now();
    try {
      const result = await generateText({
        model,
        system,
        prompt,
        temperature: GENERATION_SETTINGS.temperature,
        maxOutputTokens: GENERATION_SETTINGS.maxOutputTokens,
        maxRetries: GENERATION_SETTINGS.maxRetries,
        timeout: GENERATION_SETTINGS.timeoutMs,
      });
      return {
        text: result.text,
        modelId: result.response?.modelId ?? config.openRouterModel,
        latencyMs: Date.now() - startedAt,
        finishReason: result.finishReason ?? null,
        usage: {
          inputTokens: result.usage?.inputTokens ?? null,
          outputTokens: result.usage?.outputTokens ?? null,
          totalTokens: result.usage?.totalTokens ?? null,
        },
      };
    } catch (error) {
      throw new LlmUpstreamError(describeUpstreamError(error));
    }
  };
}
