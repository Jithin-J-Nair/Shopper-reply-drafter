import { z } from "zod";

/**
 * Environment configuration.
 *
 * Only `OPENROUTER_API_KEY` is required, and only when a draft is actually
 * generated. Everything else has a safe default so the app can boot (and show
 * prompts, evidence and guard decisions) without a key.
 */

export const DEFAULT_MODEL = "openai/gpt-4o-mini";
export const DEFAULT_BASE_URL = "https://openrouter.ai/api/v1";

const emptyToUndefined = (value: unknown): unknown =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const optionalString = z.preprocess(emptyToUndefined, z.string().trim().min(1).optional());

const toggle = (defaultValue: "on" | "off") =>
  z.preprocess(
    (value) => (typeof value === "string" ? value.trim().toLowerCase() : value),
    z.enum(["on", "off"]).default(defaultValue),
  );

const EnvSchema = z.object({
  OPENROUTER_API_KEY: optionalString,
  OPENROUTER_MODEL: z.preprocess(
    emptyToUndefined,
    z.string().trim().min(1).default(DEFAULT_MODEL),
  ),
  OPENROUTER_BASE_URL: z.preprocess(
    emptyToUndefined,
    z.string().trim().url().default(DEFAULT_BASE_URL),
  ),
  OPENROUTER_APP_TITLE: z.preprocess(
    emptyToUndefined,
    z.string().trim().min(1).default("Shopper Reply Drafter"),
  ),
  OPENROUTER_APP_URL: optionalString,
  PREFLIGHT_GUARD: toggle("on"),
  GROUNDING_CHECK: toggle("on"),
  PROMPT_APPENDIX: toggle("on"),
});

export interface AppConfig {
  openRouterApiKey: string | null;
  openRouterModel: string;
  openRouterBaseUrl: string;
  openRouterAppTitle: string;
  openRouterAppUrl: string | null;
  preflightGuard: boolean;
  groundingCheck: boolean;
  promptAppendix: boolean;
}

export function readConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const key = issue?.path.join(".") || "environment";
    throw new Error(`Invalid environment variable ${key}: ${issue?.message ?? "unknown error"}`);
  }
  const value = parsed.data;
  return {
    openRouterApiKey: value.OPENROUTER_API_KEY ?? null,
    openRouterModel: value.OPENROUTER_MODEL,
    openRouterBaseUrl: value.OPENROUTER_BASE_URL,
    openRouterAppTitle: value.OPENROUTER_APP_TITLE,
    openRouterAppUrl: value.OPENROUTER_APP_URL ?? null,
    preflightGuard: value.PREFLIGHT_GUARD === "on",
    groundingCheck: value.GROUNDING_CHECK === "on",
    promptAppendix: value.PROMPT_APPENDIX === "on",
  };
}

let cached: AppConfig | null = null;

export function getConfig(): AppConfig {
  cached ??= readConfig();
  return cached;
}
