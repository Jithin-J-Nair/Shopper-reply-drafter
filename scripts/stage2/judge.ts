/**
 * Judge model integration.
 *
 * The judge is called through OpenRouter with the Vercel AI SDK, the same
 * client the drafter uses, but with its own key and model so that grading is
 * independent of the model that wrote the replies:
 *
 *   JUDGE_MODEL_API_KEY  key for the judge (falls back to OPENROUTER_API_KEY)
 *   JUDGE_MODEL          judge model id (otherwise the first available candidate)
 *   JUDGE_BASE_URL       OpenAI-compatible base URL (falls back to OPENROUTER_BASE_URL)
 *
 * The pipeline does not trust the judge's own `final_verdict`. It recomputes
 * the verdict from the three criteria and the hallucination flag, so the
 * critical failure rule holds even if the judge contradicts itself.
 */
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { APICallError, generateText, type ModelMessage } from "ai";
import { z } from "zod";
import {
  JUDGE_BATCH_REPAIR_INSTRUCTION,
  JUDGE_REPAIR_INSTRUCTION,
  JUDGE_SYSTEM_PROMPT,
  buildBatchJudgePrompt,
  buildBatchSystemPrompt,
  buildJudgePrompt,
  type JudgeInput,
} from "./rubric";
import { JUDGE_CATEGORIES, type JudgeCategory, type JudgeVerdict, type Verdict } from "./types";

export const DEFAULT_JUDGE_BASE_URL = "https://openrouter.ai/api/v1";

/**
 * Tried in order when JUDGE_MODEL is not set. The drafter writes with
 * `openai/gpt-4o-mini`, so the judge prefers a different model family.
 */
export const JUDGE_MODEL_CANDIDATES = [
  "anthropic/claude-sonnet-4.5",
  "openai/gpt-4.1",
  "openai/gpt-4o",
  "google/gemini-2.5-flash-lite",
] as const;

export const JUDGE_SETTINGS = {
  temperature: 0,
  maxOutputTokens: 400,
  timeoutMs: 60_000,
  /** Extra time per extra reply in a batched call. */
  batchTimeoutMsPerItem: 20_000,
  /** Total attempts for one judge call, including a repair turn after an unparsable answer. */
  maxAttempts: 3,
  /** Wait before retrying a request OpenRouter refused for in-flight credits. */
  inFlightRetryMs: 3_000,
  /** Wait before retrying a per-minute rate limit. It grows with the attempt. */
  rateLimitRetryMs: 20_000,
  /** Wait before retrying a transient network or server failure. */
  retryMs: 3_000,
  /** Output budget of a batched call: every verdict plus the model's own reasoning. */
  batchOutputTokensPerItem: 300,
  batchOutputTokensBase: 600,
  maxBatchOutputTokens: 8_000,
} as const;

export class JudgeConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JudgeConfigError";
  }
}

export class JudgeUpstreamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JudgeUpstreamError";
  }
}

export class JudgeOutputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JudgeOutputError";
  }
}

export interface JudgeConfig {
  apiKey: string;
  /** Explicit model id, or null to pick the first available candidate. */
  model: string | null;
  baseUrl: string;
  appTitle: string;
  appUrl: string | null;
}

export function readJudgeConfig(env: Record<string, string | undefined> = process.env): JudgeConfig {
  const apiKey = env.JUDGE_MODEL_API_KEY?.trim() || env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    throw new JudgeConfigError(
      "JUDGE_MODEL_API_KEY is not set and there is no OPENROUTER_API_KEY to fall back on.",
    );
  }
  return {
    apiKey,
    model: env.JUDGE_MODEL?.trim() || null,
    baseUrl:
      env.JUDGE_BASE_URL?.trim() || env.OPENROUTER_BASE_URL?.trim() || DEFAULT_JUDGE_BASE_URL,
    appTitle: env.JUDGE_APP_TITLE?.trim() || "Shopper Reply Drafter - Stage 2 judge",
    appUrl: env.OPENROUTER_APP_URL?.trim() || null,
  };
}

export type ModelLister = (config: JudgeConfig) => Promise<Set<string>>;

async function listModelIds(config: JudgeConfig): Promise<Set<string>> {
  let response: Response;
  try {
    response = await fetch(`${config.baseUrl}/models`, {
      headers: { Authorization: `Bearer ${config.apiKey}` },
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    throw new JudgeUpstreamError(
      `Could not list models at ${config.baseUrl}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!response.ok) {
    throw new JudgeUpstreamError(`Could not list models at ${config.baseUrl} (HTTP ${response.status}).`);
  }
  const body = (await response.json()) as { data?: { id?: unknown }[] };
  const ids = new Set<string>();
  for (const model of body.data ?? []) {
    if (typeof model.id === "string") ids.add(model.id);
  }
  return ids;
}

let resolvedModel: Promise<string> | null = null;

/** The judge model for this process. Resolved once. */
export function resolveJudgeModel(
  config: JudgeConfig,
  list: ModelLister = listModelIds,
): Promise<string> {
  resolvedModel ??= (async () => {
    if (config.model) return config.model;
    const available = await list(config);
    const chosen = JUDGE_MODEL_CANDIDATES.find((candidate) => available.has(candidate));
    if (!chosen) {
      throw new JudgeConfigError(
        `None of the judge model candidates is available: ${JUDGE_MODEL_CANDIDATES.join(", ")}. Set JUDGE_MODEL to a model your account can use.`,
      );
    }
    return chosen;
  })().catch((error: unknown) => {
    resolvedModel = null;
    throw error;
  });
  return resolvedModel;
}

/** Test helper: forgets the resolved model. */
export function resetJudgeModel(): void {
  resolvedModel = null;
}

const verdictEnum = z
  .string()
  .trim()
  .transform((value) => value.toUpperCase())
  .pipe(z.enum(["PASS", "FAIL"]));

const RawVerdictSchema = z.object({
  groundedness: verdictEnum,
  accuracy: verdictEnum,
  merchant_ready: verdictEnum,
  final_verdict: verdictEnum,
  reason: z.string().trim().min(1).max(600),
  hallucination: z
    .union([z.boolean(), z.enum(["true", "false"])])
    .transform((value) => value === true || value === "true"),
  failure_category: z
    .union([z.string(), z.null()])
    .optional()
    .transform((value) => {
      if (value == null) return null;
      const normalized = value.trim().toLowerCase();
      // An unknown category becomes null here and "other" in normalizeVerdict.
      return isJudgeCategory(normalized) ? normalized : null;
    }),
});

/** Pulls the JSON object out of a model answer that may be fenced or padded. */
function extractJsonObject(text: string): unknown {
  const withoutFence = text.replace(/```(?:json)?/gi, "");
  const start = withoutFence.indexOf("{");
  const end = withoutFence.lastIndexOf("}");
  if (start === -1 || end <= start) {
    throw new JudgeOutputError("The judge answer contains no JSON object.");
  }
  try {
    return JSON.parse(withoutFence.slice(start, end + 1));
  } catch (error) {
    throw new JudgeOutputError(
      `The judge answer is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/** Parses and validates the judge's answer. Throws JudgeOutputError when it is unusable. */
export function parseJudgeOutput(text: string): JudgeVerdict {
  const parsed = RawVerdictSchema.safeParse(extractJsonObject(text));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new JudgeOutputError(
      `The judge answer does not match the required format: ${issue?.path.join(".") || "root"} ${issue?.message ?? "is invalid"}`,
    );
  }
  return parsed.data;
}

/**
 * Parses a batched answer: a JSON array with one verdict object per item.
 * Returns the verdicts that are usable, keyed by 1-based item number. An entry
 * that does not match the format is left out, so the caller can judge that one
 * reply on its own.
 */
export function parseJudgeBatchOutput(text: string, count: number): Map<number, NormalizedVerdict> {
  const withoutFence = text.replace(/```(?:json)?/gi, "");
  const start = withoutFence.indexOf("[");
  const end = withoutFence.lastIndexOf("]");
  if (start === -1 || end <= start) {
    throw new JudgeOutputError("The judge answer contains no JSON array.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(withoutFence.slice(start, end + 1));
  } catch (error) {
    throw new JudgeOutputError(
      `The judge answer is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!Array.isArray(parsed)) {
    throw new JudgeOutputError("The judge answer is not a JSON array.");
  }

  const byItem = new Map<number, NormalizedVerdict>();
  for (const [index, entry] of parsed.entries()) {
    if (typeof entry !== "object" || entry === null) continue;
    const item = (entry as { item?: unknown }).item;
    const position =
      typeof item === "number" && Number.isInteger(item) && item >= 1 && item <= count
        ? item
        : index + 1;
    try {
      byItem.set(position, normalizeVerdict(parseJudgeOutput(JSON.stringify(entry))));
    } catch {
      // An entry in the wrong shape is judged again on its own.
    }
  }
  if (byItem.size === 0) {
    throw new JudgeOutputError("The judge answer has no verdict in the required format.");
  }
  return byItem;
}

export function isJudgeCategory(value: string | null): value is JudgeCategory {
  return value !== null && (JUDGE_CATEGORIES as readonly string[]).includes(value);
}

/** The critical failure rule: any failed criterion or any hallucination is a FAIL. */
export function computeVerdict(
  verdict: Pick<JudgeVerdict, "groundedness" | "accuracy" | "merchant_ready" | "hallucination">,
): Verdict {
  const allPass =
    verdict.groundedness === "PASS" &&
    verdict.accuracy === "PASS" &&
    verdict.merchant_ready === "PASS";
  return allPass && !verdict.hallucination ? "PASS" : "FAIL";
}

export interface NormalizedVerdict extends JudgeVerdict {
  judge_final_verdict: Verdict;
  verdict_overridden: boolean;
}

/** Recomputes the verdict and makes sure a failed reply has a category. */
export function normalizeVerdict(raw: JudgeVerdict): NormalizedVerdict {
  const finalVerdict = computeVerdict(raw);
  const failureCategory =
    finalVerdict === "PASS" ? null : isJudgeCategory(raw.failure_category) ? raw.failure_category : "other";
  return {
    ...raw,
    final_verdict: finalVerdict,
    failure_category: failureCategory,
    judge_final_verdict: raw.final_verdict,
    verdict_overridden: raw.final_verdict !== finalVerdict,
  };
}

/**
 * OpenRouter refuses a request when the reserved cost of the requests in
 * flight exceeds the account's available credits. The refusal clears as soon
 * as the other requests settle, so it is worth one short wait.
 */
export function isInFlightCreditError(error: unknown): boolean {
  if (!(error instanceof APICallError) || error.statusCode !== 402) return false;
  const text = `${error.message} ${typeof error.responseBody === "string" ? error.responseBody : ""}`;
  return /in-flight/i.test(text);
}

/**
 * How long to wait before retrying a failed judge call, or null when retrying
 * cannot help. A per-minute rate limit clears on its own; a daily quota, an
 * empty balance and a malformed request do not.
 */
export function judgeRetryWaitMs(error: unknown, attempt: number): number | null {
  if (!(error instanceof APICallError)) return null;
  const text = `${error.message} ${typeof error.responseBody === "string" ? error.responseBody : ""}`;
  if (error.statusCode === 402) {
    return isInFlightCreditError(error) ? JUDGE_SETTINGS.inFlightRetryMs : null;
  }
  if (error.statusCode === 429) {
    if (/per-day|daily|quota|tomorrow/i.test(text)) return null;
    return JUDGE_SETTINGS.rateLimitRetryMs * attempt;
  }
  if (error.isRetryable) return JUDGE_SETTINGS.retryMs * attempt;
  return null;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Reasoning budget for the judge model, for models that spend their whole
 * answer budget on reasoning unless they are capped.
 *
 *   STAGE2_JUDGE_REASONING_TOKENS  cap on reasoning tokens, e.g. 1200
 *   STAGE2_JUDGE_REASONING_EFFORT  low | medium | high | minimal | none
 */
function readReasoningOptions(): { max_tokens: number } | { effort: string } | undefined {
  const tokens = Number(process.env.STAGE2_JUDGE_REASONING_TOKENS?.trim() || "0");
  if (Number.isInteger(tokens) && tokens > 0) return { max_tokens: tokens };
  const effort = process.env.STAGE2_JUDGE_REASONING_EFFORT?.trim();
  return effort ? { effort } : undefined;
}

/** Overrides the output budget of a judge call, e.g. to fit a reasoning cap plus the verdicts. */
function readMaxOutputTokens(fallback: number): number {
  const configured = Number(process.env.STAGE2_JUDGE_MAX_OUTPUT_TOKENS?.trim() || "0");
  return Number.isInteger(configured) && configured > 0 ? configured : fallback;
}

let lastRequestAt = 0;

/** Spaces judge calls out when STAGE2_JUDGE_MIN_INTERVAL_MS is set, for per-minute limits. */
async function pace(): Promise<void> {
  const configured = Number(process.env.STAGE2_JUDGE_MIN_INTERVAL_MS?.trim() || "0");
  if (!Number.isFinite(configured) || configured <= 0) return;
  const wait = lastRequestAt + configured - Date.now();
  if (wait > 0) await delay(wait);
  lastRequestAt = Date.now();
}

function describeUpstreamError(error: unknown): string {
  if (error instanceof APICallError) {
    const status = error.statusCode ? ` (HTTP ${error.statusCode})` : "";
    const body = typeof error.responseBody === "string" ? error.responseBody.slice(0, 200) : "";
    return `The judge provider rejected the request${status}: ${error.message}${body ? ` ${body}` : ""}`;
  }
  if (error instanceof Error) return `The judge call failed: ${error.message}`;
  return "The judge call failed for an unknown reason.";
}

interface CallOptions {
  system: string;
  messages: ModelMessage[];
  maxOutputTokens: number;
  timeoutMs: number;
}

/**
 * One judge model call with the retry policy above. Retries are handled here
 * rather than by the AI SDK so that a refused request is not repeated straight
 * away: on a free model every attempt counts against the daily quota.
 */
async function callJudgeModel(
  config: JudgeConfig,
  model: string,
  options: CallOptions,
): Promise<string> {
  const provider = createOpenRouter({
    apiKey: config.apiKey,
    baseURL: config.baseUrl,
    appName: config.appTitle,
    appUrl: config.appUrl ?? undefined,
  });

  const reasoning = readReasoningOptions();

  for (let attempt = 1; ; attempt += 1) {
    await pace();
    try {
      const result = await generateText({
        model: provider.chat(model),
        system: options.system,
        messages: options.messages,
        temperature: JUDGE_SETTINGS.temperature,
        maxOutputTokens: options.maxOutputTokens,
        maxRetries: 0,
        timeout: options.timeoutMs,
        ...(reasoning ? { providerOptions: { openrouter: { reasoning } } } : {}),
      });
      return result.text;
    } catch (error) {
      const wait =
        attempt < JUDGE_SETTINGS.maxAttempts ? judgeRetryWaitMs(error, attempt) : null;
      if (wait === null) throw new JudgeUpstreamError(describeUpstreamError(error));
      await delay(wait);
    }
  }
}

export interface JudgeOutcome {
  verdict: NormalizedVerdict;
  model: string;
  latencyMs: number;
  attempts: number;
}

/**
 * Grades one reply. An answer that cannot be parsed is followed by one repair
 * turn per remaining attempt.
 */
export async function judgeDraft(input: JudgeInput, config: JudgeConfig): Promise<JudgeOutcome> {
  const model = await resolveJudgeModel(config);

  // The system prompt travels as the `system` option; `messages` carries the
  // question and, after an unparsable answer, the repair turn.
  const messages: ModelMessage[] = [{ role: "user", content: buildJudgePrompt(input) }];

  let lastError: unknown = null;
  for (let attempt = 1; attempt <= JUDGE_SETTINGS.maxAttempts; attempt += 1) {
    const startedAt = Date.now();
    const text = await callJudgeModel(config, model, {
      system: JUDGE_SYSTEM_PROMPT,
      messages,
      maxOutputTokens: readMaxOutputTokens(JUDGE_SETTINGS.maxOutputTokens),
      timeoutMs: JUDGE_SETTINGS.timeoutMs,
    });

    try {
      const verdict = normalizeVerdict(parseJudgeOutput(text));
      return { verdict, model, latencyMs: Date.now() - startedAt, attempts: attempt };
    } catch (error) {
      lastError = error;
      if (text.trim()) messages.push({ role: "assistant", content: text });
      messages.push({ role: "user", content: JUDGE_REPAIR_INSTRUCTION });
    }
  }

  throw new JudgeOutputError(
    `The judge did not return a usable verdict after ${JUDGE_SETTINGS.maxAttempts} attempts: ${
      lastError instanceof Error ? lastError.message : String(lastError)
    }`,
  );
}

export interface JudgeBatchItem {
  /** The question id the verdict belongs to. */
  id: string;
  input: JudgeInput;
}

export interface JudgeBatchOutcome {
  /** The verdicts the batch answer contained, keyed by question id. */
  verdicts: Map<string, NormalizedVerdict>;
  model: string;
  latencyMs: number;
  attempts: number;
}

/**
 * Grades several replies in one judge call. The rubric is the same; the judge
 * is told to grade every item on its own product data. A reply the batch
 * answer leaves out is not in the map, and the caller judges it on its own.
 */
export async function judgeBatch(
  items: readonly JudgeBatchItem[],
  config: JudgeConfig,
): Promise<JudgeBatchOutcome> {
  const model = await resolveJudgeModel(config);
  if (items.length === 0) {
    return { verdicts: new Map(), model, latencyMs: 0, attempts: 0 };
  }
  const [first] = items;
  if (items.length === 1 && first) {
    const single = await judgeDraft(first.input, config);
    return {
      verdicts: new Map([[first.id, single.verdict]]),
      model: single.model,
      latencyMs: single.latencyMs,
      attempts: single.attempts,
    };
  }

  const messages: ModelMessage[] = [
    { role: "user", content: buildBatchJudgePrompt(items.map((item) => item.input)) },
  ];
  const maxOutputTokens = Math.min(
    JUDGE_SETTINGS.maxBatchOutputTokens,
    JUDGE_SETTINGS.batchOutputTokensBase + JUDGE_SETTINGS.batchOutputTokensPerItem * items.length,
  );
  const timeoutMs = JUDGE_SETTINGS.timeoutMs + JUDGE_SETTINGS.batchTimeoutMsPerItem * (items.length - 1);

  let lastError: unknown = null;
  for (let attempt = 1; attempt <= JUDGE_SETTINGS.maxAttempts; attempt += 1) {
    const startedAt = Date.now();
    const text = await callJudgeModel(config, model, {
      system: buildBatchSystemPrompt(),
      messages,
      maxOutputTokens: readMaxOutputTokens(maxOutputTokens),
      timeoutMs,
    });

    try {
      const byItem = parseJudgeBatchOutput(text, items.length);
      const verdicts = new Map<string, NormalizedVerdict>();
      for (const [index, item] of items.entries()) {
        const verdict = byItem.get(index + 1);
        if (verdict) verdicts.set(item.id, verdict);
      }
      return { verdicts, model, latencyMs: Date.now() - startedAt, attempts: attempt };
    } catch (error) {
      lastError = error;
      if (text.trim()) messages.push({ role: "assistant", content: text });
      messages.push({ role: "user", content: JUDGE_BATCH_REPAIR_INSTRUCTION });
    }
  }

  throw new JudgeOutputError(
    `The judge did not return a usable batch verdict after ${JUDGE_SETTINGS.maxAttempts} attempts: ${
      lastError instanceof Error ? lastError.message : String(lastError)
    }`,
  );
}
