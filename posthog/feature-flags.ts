/**
 * The PostHog feature flag that gates the reply drafter pilot.
 *
 * The pilot runs only when the flag `reply_drafter_pilot` is enabled for the
 * development store. The flag is evaluated by PostHog itself through the
 * public `/flags` endpoint, so the decision is the one PostHog would give any
 * other server-side caller.
 *
 * The check fails closed. A missing key, a network failure, a non-2xx answer,
 * an unparsable body, a flag PostHog did not return, a quota-limited answer
 * and `errorsWhileComputingFlags` all mean "not enabled", and the drafter is
 * not called.
 *
 * The store is the unit of the gate: the store identifier is sent as the
 * `distinct_id` and as the person property `store_id`, so a flag can target
 * either one. The setup helper creates a flag that matches `distinct_id`.
 */
import { redactSecrets } from "@/lib/secrets";

export const PILOT_FLAG_KEY = "reply_drafter_pilot";
export const PILOT_FLAG_NAME = "Reply drafter pilot";

/** Public PostHog host for flag evaluation and event capture (US Cloud). */
export const DEFAULT_POSTHOG_HOST = "https://us.i.posthog.com";

/**
 * A store that is not the development store. The pilot evaluates the flag for
 * it before drafting anything: if PostHog enables the flag for this id, the
 * flag is not limited to the development store and the run stops.
 */
export const CANARY_STORE_ID = "reply-drafter-pilot-canary-store";

export const POSTHOG_USER_AGENT = "shopper-reply-drafter-pilot/1.0.0";

const DEFAULT_TIMEOUT_MS = 15_000;

export class PostHogConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PostHogConfigError";
  }
}

export class PostHogApiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PostHogApiError";
  }
}

/** The flag is not enabled for the store, so the drafter must not run. */
export class PilotDisabledError extends Error {
  readonly evaluation: FlagEvaluation;

  constructor(evaluation: FlagEvaluation) {
    super(
      `The flag ${PILOT_FLAG_KEY} is not enabled for ${evaluation.storeId} (${evaluation.reason}${
        evaluation.detail ? `: ${evaluation.detail}` : ""
      }).`,
    );
    this.name = "PilotDisabledError";
    this.evaluation = evaluation;
  }
}

export interface PostHogConfig {
  /** Public host, for example `https://us.i.posthog.com`. */
  host: string;
  /** Private API host, for example `https://us.posthog.com`. */
  appHost: string;
  /** Project token (`phc_...`). Never logged, never committed. */
  projectKey: string;
  /** Personal API key (`phx_...`), only for the private API. */
  apiKey: string | null;
  /** Numeric project id, when it is known. */
  projectId: string | null;
}

/** The private API host for a public host: `us.i.posthog.com` -> `us.posthog.com`. */
export function appHostFor(host: string): string {
  const url = new URL(host);
  if (/^(us|eu)\.i\.posthog\.com$/i.test(url.hostname)) {
    url.hostname = url.hostname.replace(".i.", ".");
  }
  return url.origin;
}

export function readPostHogConfig(
  env: Record<string, string | undefined> = process.env,
): PostHogConfig {
  const projectKey = env.POSTHOG_PROJECT_KEY?.trim();
  if (!projectKey) {
    throw new PostHogConfigError(
      "POSTHOG_PROJECT_KEY is not set. Add the PostHog project token (phc_...) to .env.local or to the environment.",
    );
  }
  const host = (env.POSTHOG_HOST?.trim() || DEFAULT_POSTHOG_HOST).replace(/\/+$/, "");
  let parsed: URL;
  try {
    parsed = new URL(host);
  } catch {
    throw new PostHogConfigError(`POSTHOG_HOST is not a URL: ${host}`);
  }
  if (parsed.protocol !== "https:") {
    throw new PostHogConfigError(`POSTHOG_HOST must use https: ${host}`);
  }
  const appHost = (env.POSTHOG_APP_HOST?.trim() || appHostFor(host)).replace(/\/+$/, "");
  return {
    host,
    appHost,
    projectKey,
    apiKey: env.POSTHOG_API_KEY?.trim() || null,
    projectId: env.POSTHOG_PROJECT_ID?.trim() || null,
  };
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface FlagEvaluation {
  flagKey: string;
  storeId: string;
  /** True only when PostHog answered that the flag is enabled for this store. */
  enabled: boolean;
  /** PostHog's reason code, or the local reason the check failed. */
  reason: string;
  /** PostHog's reason description, or the redacted failure message. */
  detail: string | null;
  flagId: number | null;
  flagVersion: number | null;
  evaluatedAt: string;
}

export interface FlagOptions {
  config?: PostHogConfig;
  fetch?: FetchLike;
  timeoutMs?: number;
  now?: () => Date;
}

interface FlagsResponse {
  flags?: Record<string, unknown>;
  errorsWhileComputingFlags?: unknown;
  quotaLimited?: unknown;
}

interface FlagPayload {
  enabled?: unknown;
  reason?: { code?: unknown; description?: unknown } | null;
  metadata?: { id?: unknown; version?: unknown } | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Asks PostHog whether `reply_drafter_pilot` is enabled for one store.
 * Never throws and never returns `enabled: true` on a failure.
 */
export async function evaluatePilotFlag(
  storeId: string,
  options: FlagOptions = {},
): Promise<FlagEvaluation> {
  const config = options.config ?? readPostHogConfig();
  const fetchImpl = options.fetch ?? fetch;
  const now = options.now ?? (() => new Date());
  const secrets = [config.projectKey, config.apiKey ?? ""];

  const base: FlagEvaluation = {
    flagKey: PILOT_FLAG_KEY,
    storeId,
    enabled: false,
    reason: "not_evaluated",
    detail: null,
    flagId: null,
    flagVersion: null,
    evaluatedAt: now().toISOString(),
  };
  const disabled = (reason: string, detail: string | null = null): FlagEvaluation => ({
    ...base,
    reason,
    detail: detail === null ? null : redactSecrets(detail, secrets),
  });

  let response: Response;
  try {
    response = await fetchImpl(`${config.host}/flags?v=2`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": POSTHOG_USER_AGENT,
      },
      body: JSON.stringify({
        api_key: config.projectKey,
        distinct_id: storeId,
        person_properties: { store_id: storeId },
      }),
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
  } catch (error) {
    return disabled("request_failed", errorMessage(error));
  }

  if (!response.ok) return disabled(`http_${response.status}`);

  let payload: FlagsResponse;
  try {
    payload = (await response.json()) as FlagsResponse;
  } catch (error) {
    return disabled("invalid_response", errorMessage(error));
  }
  if (!isRecord(payload)) return disabled("invalid_response", "The answer is not an object.");
  if (payload.errorsWhileComputingFlags === true) {
    return disabled("errors_while_computing_flags");
  }
  if (Array.isArray(payload.quotaLimited) && payload.quotaLimited.includes("feature_flags")) {
    return disabled("quota_limited");
  }

  const raw = isRecord(payload.flags) ? payload.flags[PILOT_FLAG_KEY] : undefined;
  if (!isRecord(raw)) return disabled("flag_not_found");
  const flag = raw as FlagPayload;
  if (typeof flag.enabled !== "boolean") return disabled("invalid_flag_value");

  const metadata = isRecord(flag.metadata) ? flag.metadata : null;
  const reason = isRecord(flag.reason) ? flag.reason : null;
  return {
    ...base,
    enabled: flag.enabled,
    reason: typeof reason?.code === "string" ? reason.code : "unknown",
    detail: typeof reason?.description === "string" ? reason.description : null,
    flagId: typeof metadata?.id === "number" ? metadata.id : null,
    flagVersion: typeof metadata?.version === "number" ? metadata.version : null,
  };
}

export interface PilotGate {
  /** True only when the flag is on for the development store and off elsewhere. */
  allowed: boolean;
  reason: string;
  store: FlagEvaluation;
  canary: FlagEvaluation;
}

/**
 * The check the pilot makes before it drafts anything: the flag has to be
 * enabled for the development store and disabled for a store that is not the
 * development store.
 */
export async function checkPilotGate(
  storeId: string,
  options: FlagOptions = {},
): Promise<PilotGate> {
  const store = await evaluatePilotFlag(storeId, options);
  const canary = await evaluatePilotFlag(CANARY_STORE_ID, options);

  if (!store.enabled) {
    return {
      allowed: false,
      reason: `The flag ${PILOT_FLAG_KEY} is not enabled for the development store ${storeId} (${store.reason}${
        store.detail ? `: ${store.detail}` : ""
      }).`,
      store,
      canary,
    };
  }
  if (canary.enabled) {
    return {
      allowed: false,
      reason: `The flag ${PILOT_FLAG_KEY} is enabled for ${CANARY_STORE_ID}, which is not the development store. The flag has to be limited to ${storeId}.`,
      store,
      canary,
    };
  }
  return {
    allowed: true,
    reason: `The flag ${PILOT_FLAG_KEY} is enabled for ${storeId} and disabled for ${CANARY_STORE_ID}.`,
    store,
    canary,
  };
}

/** The check at the drafter call site. Throws `PilotDisabledError` when off. */
export async function assertPilotEnabled(
  storeId: string,
  options: FlagOptions = {},
): Promise<FlagEvaluation> {
  const evaluation = await evaluatePilotFlag(storeId, options);
  if (!evaluation.enabled) throw new PilotDisabledError(evaluation);
  return evaluation;
}

/* ------------------------------------------------------------------------- */
/* Private API: reading and creating the flag. Setup only, never the gate.    */
/* ------------------------------------------------------------------------- */

export interface PilotFlagDefinition {
  id: number;
  key: string;
  name: string;
  active: boolean;
  version: number | null;
  filters: unknown;
}

export interface PostHogProject {
  id: string;
  name: string | null;
}

export interface ManagementOptions {
  config?: PostHogConfig;
  fetch?: FetchLike;
  timeoutMs?: number;
}

/**
 * The release conditions for the pilot: the development store at 100%, every
 * other store at 0%. Condition sets are read top to bottom and the first one
 * that matches decides, so a store that is not the development store falls
 * into the second set.
 */
export function pilotFlagFilters(storeId: string): Record<string, unknown> {
  return {
    groups: [
      {
        properties: [
          { key: "distinct_id", type: "person", operator: "exact", value: [storeId] },
        ],
        rollout_percentage: 100,
      },
      { properties: [], rollout_percentage: 0 },
    ],
  };
}

async function privateJson<T>(
  config: PostHogConfig,
  path: string,
  method: "GET" | "POST" | "PATCH",
  body: unknown,
  options: ManagementOptions,
): Promise<T> {
  if (!config.apiKey) {
    throw new PostHogConfigError(
      "POSTHOG_API_KEY is not set. Add a PostHog personal API key (phx_...) with the feature_flag:read and feature_flag:write scopes.",
    );
  }
  const fetchImpl = options.fetch ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(`${config.appHost}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
        "User-Agent": POSTHOG_USER_AGENT,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
  } catch (error) {
    throw new PostHogApiError(`PostHog API ${method} ${path} failed: ${errorMessage(error)}`);
  }
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    const detail = redactSecrets(text.slice(0, 200), [config.apiKey, config.projectKey]);
    throw new PostHogApiError(
      `PostHog API ${method} ${path} failed (HTTP ${response.status})${detail ? `: ${detail}` : ""}`,
    );
  }
  return (await response.json()) as T;
}

/** The project the keys belong to: `POSTHOG_PROJECT_ID`, or the one the API key can reach. */
export async function resolveProject(options: ManagementOptions = {}): Promise<PostHogProject> {
  const config = options.config ?? readPostHogConfig();
  if (config.projectId) return { id: config.projectId, name: null };

  const body = await privateJson<{ results?: unknown[] }>(
    config,
    "/api/projects/",
    "GET",
    undefined,
    options,
  );
  const projects = (Array.isArray(body.results) ? body.results : [])
    .filter(isRecord)
    .map((item) => ({
      id: typeof item.id === "number" || typeof item.id === "string" ? String(item.id) : null,
      name: typeof item.name === "string" ? item.name : null,
      apiToken: typeof item.api_token === "string" ? item.api_token : null,
    }))
    .filter((item): item is { id: string; name: string | null; apiToken: string | null } =>
      Boolean(item.id),
    );

  if (projects.length === 0) {
    throw new PostHogApiError("The PostHog API key cannot reach any project.");
  }
  const byToken = projects.find((project) => project.apiToken === config.projectKey);
  if (byToken) return { id: byToken.id, name: byToken.name };

  const only = projects.length === 1 ? projects[0] : undefined;
  if (only) {
    if (only.apiToken && only.apiToken !== config.projectKey) {
      throw new PostHogConfigError(
        `POSTHOG_PROJECT_KEY is not the project token of ${only.name ?? `project ${only.id}`}, the only project POSTHOG_API_KEY can reach.`,
      );
    }
    return { id: only.id, name: only.name };
  }
  const names = projects.map((project) => `${project.name ?? "unnamed"} (${project.id})`).join(", ");
  throw new PostHogConfigError(
    `POSTHOG_API_KEY can reach ${projects.length} projects: ${names}. Set POSTHOG_PROJECT_ID to the project that owns POSTHOG_PROJECT_KEY.`,
  );
}

function toDefinition(raw: Record<string, unknown>): PilotFlagDefinition {
  return {
    id: Number(raw.id),
    key: String(raw.key ?? ""),
    name: typeof raw.name === "string" ? raw.name : "",
    active: raw.active === true,
    version: typeof raw.version === "number" ? raw.version : null,
    filters: raw.filters ?? null,
  };
}

async function findFlagInProject(
  config: PostHogConfig,
  project: PostHogProject,
  options: ManagementOptions,
): Promise<PilotFlagDefinition | null> {
  const body = await privateJson<{ results?: unknown[] }>(
    config,
    `/api/projects/${project.id}/feature_flags/?key=${encodeURIComponent(PILOT_FLAG_KEY)}`,
    "GET",
    undefined,
    options,
  );
  const raw = (Array.isArray(body.results) ? body.results : []).find(
    (item): item is Record<string, unknown> => isRecord(item) && item.key === PILOT_FLAG_KEY,
  );
  return raw ? toDefinition(raw) : null;
}

export async function findPilotFlag(
  options: ManagementOptions = {},
): Promise<PilotFlagDefinition | null> {
  const config = options.config ?? readPostHogConfig();
  const project = await resolveProject({ ...options, config });
  return findFlagInProject(config, project, options);
}

async function createFlagInProject(
  config: PostHogConfig,
  project: PostHogProject,
  storeId: string,
  options: ManagementOptions,
): Promise<PilotFlagDefinition> {
  const created = await privateJson<Record<string, unknown>>(
    config,
    `/api/projects/${project.id}/feature_flags/`,
    "POST",
    {
      key: PILOT_FLAG_KEY,
      name: PILOT_FLAG_NAME,
      active: true,
      evaluation_runtime: "all",
      filters: pilotFlagFilters(storeId),
    },
    options,
  );
  return toDefinition(created);
}

export async function createPilotFlag(
  storeId: string,
  options: ManagementOptions = {},
): Promise<PilotFlagDefinition> {
  const config = options.config ?? readPostHogConfig();
  const project = await resolveProject({ ...options, config });
  return createFlagInProject(config, project, storeId, options);
}

async function updateFlagInProject(
  config: PostHogConfig,
  project: PostHogProject,
  flagId: number,
  storeId: string,
  options: ManagementOptions,
): Promise<PilotFlagDefinition> {
  const updated = await privateJson<Record<string, unknown>>(
    config,
    `/api/projects/${project.id}/feature_flags/${flagId}/`,
    "PATCH",
    {
      name: PILOT_FLAG_NAME,
      active: true,
      evaluation_runtime: "all",
      filters: pilotFlagFilters(storeId),
    },
    options,
  );
  return toDefinition(updated);
}

/** Replaces the release conditions of the flag. It overwrites what is there. */
export async function updatePilotFlag(
  flagId: number,
  storeId: string,
  options: ManagementOptions = {},
): Promise<PilotFlagDefinition> {
  const config = options.config ?? readPostHogConfig();
  const project = await resolveProject({ ...options, config });
  return updateFlagInProject(config, project, flagId, storeId, options);
}

export interface EnsureFlagResult {
  action: "created" | "updated" | "unchanged" | "skipped";
  flag: PilotFlagDefinition | null;
  project: PostHogProject | null;
  note: string;
}

/**
 * Makes sure the flag exists. A flag that already exists is left exactly as
 * it is unless `update` is set, because the PATCH endpoint replaces the
 * release conditions instead of adding to them.
 */
export async function ensurePilotFlag(
  storeId: string,
  options: ManagementOptions & { update?: boolean } = {},
): Promise<EnsureFlagResult> {
  const config = options.config ?? readPostHogConfig();
  if (!config.apiKey) {
    return {
      action: "skipped",
      flag: null,
      project: null,
      note: "POSTHOG_API_KEY is not set, so the flag was neither read nor created. Create it in PostHog as docs/pilot-setup.md describes; the pilot checks it through the project token.",
    };
  }
  const project = await resolveProject({ ...options, config });
  const existing = await findFlagInProject(config, project, options);
  if (!existing) {
    const flag = await createFlagInProject(config, project, storeId, options);
    return {
      action: "created",
      flag,
      project,
      note: `Created ${PILOT_FLAG_KEY} with ${storeId} at 100% and every other store at 0%.`,
    };
  }
  if (options.update) {
    const flag = await updateFlagInProject(config, project, existing.id, storeId, options);
    return {
      action: "updated",
      flag,
      project,
      note: `Replaced the release conditions of ${PILOT_FLAG_KEY} with ${storeId} at 100% and every other store at 0%.`,
    };
  }
  return {
    action: "unchanged",
    flag: existing,
    project,
    note: `${PILOT_FLAG_KEY} already exists, so its release conditions were left as they are. Pass --update to replace them with ${storeId} at 100% and every other store at 0%.`,
  };
}
