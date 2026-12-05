/**
 * Sends the pilot's events to PostHog.
 *
 * Capture v1 (`POST /i/v1/analytics/events`) is the current API. It answers
 * with one result per event, so the pilot log can record whether PostHog
 * stored each event. An instance that does not serve capture v1 answers 404;
 * the same events are then sent to the legacy `/batch` endpoint, which every
 * instance serves.
 *
 * Events are sent personless (`process_person_profile: false`): the distinct
 * id is a store, not a person, so no person profile is created for it.
 *
 * Nothing here decides whether the pilot may run. That is the feature flag
 * check in `posthog/feature-flags.ts`.
 */
import { randomUUID } from "node:crypto";
import { redactSecrets, redactValue } from "@/lib/secrets";
import {
  POSTHOG_USER_AGENT,
  readPostHogConfig,
  type FetchLike,
  type PostHogConfig,
} from "./feature-flags";

export const POSTHOG_LIBRARY = "shopper-reply-drafter-pilot";
export const POSTHOG_LIBRARY_VERSION = "1.0.0";

/** The events the pilot sends. The first five are the ones the brief requires. */
export const PILOT_EVENTS = {
  generated: "reply_draft_generated",
  passed: "reply_draft_passed",
  failed: "reply_draft_failed",
  hallucination: "hallucination_detected",
  completed: "pilot_run_completed",
  /** PostHog's own event for "this code checked this flag". */
  flagCalled: "$feature_flag_called",
} as const;

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_RETRY_DELAY_MS = 2_000;
const MAX_ID_BYTES = 200;

export interface PostHogEventInput {
  event: string;
  distinctId: string;
  properties?: Record<string, unknown>;
  /** RFC 3339. Defaults to the time the event is sent. */
  timestamp?: string;
}

export interface PostHogEventResult {
  event: string;
  /** True when PostHog answered that it stored the event. */
  delivered: boolean;
  detail: string | null;
  endpoint: "capture-v1" | "legacy-batch" | null;
}

export interface CaptureOptions {
  config?: PostHogConfig;
  fetch?: FetchLike;
  timeoutMs?: number;
  retryDelayMs?: number;
  now?: () => Date;
  uuid?: () => string;
}

interface PreparedEvent {
  event: string;
  uuid: string;
  distinctId: string;
  timestamp: string;
  properties: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function result(
  event: PreparedEvent,
  delivered: boolean,
  detail: string | null,
  endpoint: PostHogEventResult["endpoint"],
  secrets: readonly string[],
): PostHogEventResult {
  return {
    event: event.event,
    delivered,
    detail: detail === null ? null : redactSecrets(detail, secrets),
    endpoint,
  };
}

type SendOutcome =
  | { kind: "network"; message: string }
  | { kind: "http"; status: number; response: Response };

/**
 * Sends one batch to capture v1. A request that has to be retried keeps its
 * `PostHog-Request-Id` and event UUIDs, as the API requires.
 */
async function sendV1(
  batch: readonly PreparedEvent[],
  attempt: number,
  requestId: string,
  config: PostHogConfig,
  options: CaptureOptions,
): Promise<SendOutcome> {
  const fetchImpl = options.fetch ?? fetch;
  const now = options.now ?? (() => new Date());
  try {
    const response = await fetchImpl(`${config.host}/i/v1/analytics/events`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.projectKey}`,
        "Content-Type": "application/json",
        "User-Agent": POSTHOG_USER_AGENT,
        "PostHog-Sdk-Info": `${POSTHOG_LIBRARY}/${POSTHOG_LIBRARY_VERSION}`,
        "PostHog-Request-Id": requestId,
        "PostHog-Attempt": String(attempt),
        "PostHog-Request-Timestamp": now().toISOString(),
      },
      body: JSON.stringify({
        created_at: now().toISOString(),
        batch: batch.map((event) => ({
          event: event.event,
          uuid: event.uuid,
          distinct_id: event.distinctId,
          timestamp: event.timestamp,
          options: { process_person_profile: false },
          properties: event.properties,
        })),
      }),
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
    return { kind: "http", status: response.status, response };
  } catch (error) {
    return { kind: "network", message: errorMessage(error) };
  }
}

/** The legacy endpoint, for an instance that answers 404 for capture v1. */
async function sendLegacy(
  batch: readonly PreparedEvent[],
  config: PostHogConfig,
  options: CaptureOptions,
  secrets: readonly string[],
): Promise<Map<string, PostHogEventResult>> {
  const fetchImpl = options.fetch ?? fetch;
  const results = new Map<string, PostHogEventResult>();
  const fail = (detail: string): void => {
    for (const event of batch) {
      results.set(event.uuid, result(event, false, detail, "legacy-batch", secrets));
    }
  };

  let response: Response;
  try {
    response = await fetchImpl(`${config.host}/batch/`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": POSTHOG_USER_AGENT,
      },
      body: JSON.stringify({
        api_key: config.projectKey,
        batch: batch.map((event) => ({
          event: event.event,
          distinct_id: event.distinctId,
          timestamp: event.timestamp,
          properties: { ...event.properties, $process_person_profile: false },
        })),
      }),
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
  } catch (error) {
    fail(`legacy_request_failed: ${errorMessage(error)}`);
    return results;
  }
  if (!response.ok) {
    fail(`legacy_http_${response.status}`);
    return results;
  }
  for (const event of batch) {
    results.set(
      event.uuid,
      result(
        event,
        true,
        "Sent through the legacy /batch endpoint: this instance does not serve capture v1.",
        "legacy-batch",
        secrets,
      ),
    );
  }
  return results;
}

/**
 * Sends events and reports what happened to each one. It never throws: a
 * failure to reach PostHog is a result, because the pilot log has to be
 * written whether or not PostHog accepted the events.
 */
export async function captureEvents(
  events: readonly PostHogEventInput[],
  options: CaptureOptions = {},
): Promise<PostHogEventResult[]> {
  if (events.length === 0) return [];
  const config = options.config ?? readPostHogConfig();
  const now = options.now ?? (() => new Date());
  const uuid = options.uuid ?? (() => randomUUID());
  const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  const secrets = [config.projectKey, config.apiKey ?? ""];

  const prepared: PreparedEvent[] = events.map((event) => ({
    event: event.event,
    uuid: uuid(),
    distinctId: event.distinctId,
    timestamp: event.timestamp ?? now().toISOString(),
    properties: {
      ...redactValue(event.properties ?? {}, secrets),
      $lib: POSTHOG_LIBRARY,
      $lib_version: POSTHOG_LIBRARY_VERSION,
    },
  }));

  const results = new Map<string, PostHogEventResult>();
  const invalid = (event: PreparedEvent): PostHogEventResult | null => {
    if (event.event.length === 0) return result(event, false, "missing_event_name", null, secrets);
    if (Buffer.byteLength(event.event, "utf8") > MAX_ID_BYTES) {
      return result(event, false, "event_name_too_long", null, secrets);
    }
    if (event.distinctId.trim().length === 0) {
      return result(event, false, "missing_distinct_id", null, secrets);
    }
    if (Buffer.byteLength(event.distinctId, "utf8") > MAX_ID_BYTES) {
      return result(event, false, "distinct_id_too_large", null, secrets);
    }
    return null;
  };

  let pending: PreparedEvent[] = [];
  for (const event of prepared) {
    const problem = invalid(event);
    if (problem) results.set(event.uuid, problem);
    else pending.push(event);
  }

  let requestId = uuid();
  for (let attempt = 1; attempt <= 2 && pending.length > 0; attempt += 1) {
    const outcome = await sendV1(pending, attempt, requestId, config, options);

    if (outcome.kind === "network") {
      for (const event of pending) {
        results.set(
          event.uuid,
          result(event, false, `request_failed: ${outcome.message}`, "capture-v1", secrets),
        );
      }
      pending = [];
      break;
    }

    if (outcome.status === 404) {
      // Nothing was stored. This instance predates capture v1.
      const legacy = await sendLegacy(pending, config, options, secrets);
      for (const [id, outcomeResult] of legacy) results.set(id, outcomeResult);
      pending = [];
      break;
    }

    const retryable =
      outcome.status === 408 || outcome.status === 429 || outcome.status >= 500;
    if (retryable && attempt === 1) {
      await delay(retryDelayMs);
      continue;
    }
    if (!outcome.response.ok) {
      for (const event of pending) {
        results.set(event.uuid, result(event, false, `http_${outcome.status}`, "capture-v1", secrets));
      }
      pending = [];
      break;
    }

    let payload: unknown;
    try {
      payload = await outcome.response.json();
    } catch (error) {
      for (const event of pending) {
        results.set(
          event.uuid,
          result(event, false, `invalid_response: ${errorMessage(error)}`, "capture-v1", secrets),
        );
      }
      pending = [];
      break;
    }
    const perEvent = isRecord(payload) && isRecord(payload.results) ? payload.results : null;
    if (!perEvent) {
      for (const event of pending) {
        results.set(event.uuid, result(event, false, "no_results", "capture-v1", secrets));
      }
      pending = [];
      break;
    }

    const retry: PreparedEvent[] = [];
    for (const event of pending) {
      const entry = perEvent[event.uuid.toLowerCase()];
      const status = isRecord(entry) ? entry.result : undefined;
      const details = isRecord(entry) && typeof entry.details === "string" ? entry.details : null;
      if (status === "ok") {
        results.set(event.uuid, result(event, true, details, "capture-v1", secrets));
      } else if (status === "warning") {
        results.set(event.uuid, result(event, true, details, "capture-v1", secrets));
      } else if (status === "retry" && attempt === 1) {
        retry.push(event);
      } else {
        const label = typeof status === "string" ? status : "unexpected_result";
        results.set(
          event.uuid,
          result(event, false, details ? `${label}: ${details}` : label, "capture-v1", secrets),
        );
      }
    }
    pending = retry;
    if (retry.length > 0) {
      await delay(retryDelayMs);
      requestId = uuid();
    }
  }

  return prepared.map(
    (event) => results.get(event.uuid) ?? result(event, false, "not_sent", null, secrets),
  );
}
