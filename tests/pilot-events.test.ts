import { beforeEach, describe, expect, it } from "vitest";
import {
  PILOT_EVENTS,
  POSTHOG_LIBRARY,
  POSTHOG_LIBRARY_VERSION,
  captureEvents,
} from "@/posthog/events";
import type { FetchLike, PostHogConfig } from "@/posthog/feature-flags";

const STORE = "inbox-pilot-dev.myshopify.com";
const CAPTURE_URL = "https://us.i.posthog.com/i/v1/analytics/events";
const LEGACY_URL = "https://us.i.posthog.com/batch/";

/** Fixture keys are deliberately too short to look like real PostHog keys. */
const CONFIG: PostHogConfig = {
  host: "https://us.i.posthog.com",
  appHost: "https://us.posthog.com",
  projectKey: "phc_test_token",
  apiKey: "phx_test_key",
  projectId: null,
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

interface Call {
  url: string;
  init: RequestInit | undefined;
}

function queuedFetch(responses: readonly (Response | Error)[]): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const queue = [...responses];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    const next = queue.shift();
    if (next === undefined) throw new Error(`Unexpected request to ${url}`);
    if (next instanceof Error) throw next;
    return next;
  };
  return { fetch, calls };
}

function headersOf(call: Call): Record<string, string> {
  return call.init?.headers as Record<string, string>;
}

function bodyOf(call: Call): Record<string, unknown> {
  return JSON.parse(String(call.init?.body)) as Record<string, unknown>;
}

function batchOf(call: Call): Record<string, unknown>[] {
  return bodyOf(call).batch as Record<string, unknown>[];
}

let counter = 0;
function testUuid(): string {
  counter += 1;
  return `00000000-0000-4000-8000-${String(counter).padStart(12, "0")}`;
}

beforeEach(() => {
  counter = 0;
});

const NOW = () => new Date("2026-12-05T08:00:00.000Z");

function captureOptions(fetch: FetchLike) {
  return { config: CONFIG, fetch, retryDelayMs: 0, now: NOW, uuid: testUuid };
}

describe("captureEvents", () => {
  it("sends one capture v1 request and reports a stored event", async () => {
    const { fetch, calls } = queuedFetch([json({ results: { "00000000-0000-4000-8000-000000000001": { result: "ok" } } })]);
    const results = await captureEvents(
      [
        {
          event: PILOT_EVENTS.generated,
          distinctId: STORE,
          properties: { question_id: "Q-001", generated_reply: "Yes, it is listed." },
        },
      ],
      captureOptions(fetch),
    );

    expect(results).toEqual([
      { event: PILOT_EVENTS.generated, delivered: true, detail: null, endpoint: "capture-v1" },
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(CAPTURE_URL);
    expect(calls[0]?.init?.method).toBe("POST");

    const headers = headersOf(calls[0]!);
    expect(headers.Authorization).toBe("Bearer phc_test_token");
    expect(headers["Content-Type"]).toBe("application/json");
    expect(headers["PostHog-Sdk-Info"]).toBe(`${POSTHOG_LIBRARY}/${POSTHOG_LIBRARY_VERSION}`);
    expect(headers["PostHog-Attempt"]).toBe("1");
    expect(headers["PostHog-Request-Timestamp"]).toBe("2026-12-05T08:00:00.000Z");
    expect(headers["PostHog-Request-Id"]).toMatch(/^[0-9a-f-]{36}$/);

    const body = bodyOf(calls[0]!);
    expect(body.created_at).toBe("2026-12-05T08:00:00.000Z");
    expect(batchOf(calls[0]!)).toEqual([
      {
        event: PILOT_EVENTS.generated,
        uuid: "00000000-0000-4000-8000-000000000001",
        distinct_id: STORE,
        timestamp: "2026-12-05T08:00:00.000Z",
        options: { process_person_profile: false },
        properties: {
          question_id: "Q-001",
          generated_reply: "Yes, it is listed.",
          $lib: POSTHOG_LIBRARY,
          $lib_version: POSTHOG_LIBRARY_VERSION,
        },
      },
    ]);
  });

  it("keeps an explicit timestamp", async () => {
    const { fetch, calls } = queuedFetch([json({ results: { "00000000-0000-4000-8000-000000000001": { result: "ok" } } })]);
    await captureEvents(
      [{ event: PILOT_EVENTS.passed, distinctId: STORE, timestamp: "2026-12-05T07:59:00.000Z" }],
      captureOptions(fetch),
    );
    expect(batchOf(calls[0]!)[0]?.timestamp).toBe("2026-12-05T07:59:00.000Z");
  });

  it("treats a warning as stored and keeps the detail", async () => {
    const { fetch } = queuedFetch([
      json({
        results: {
          "00000000-0000-4000-8000-000000000001": {
            result: "warning",
            details: "person_processing_disabled",
          },
        },
      }),
    ]);
    const results = await captureEvents(
      [{ event: PILOT_EVENTS.failed, distinctId: STORE }],
      captureOptions(fetch),
    );
    expect(results[0]).toMatchObject({ delivered: true, detail: "person_processing_disabled" });
  });

  it("reports a dropped event", async () => {
    const { fetch } = queuedFetch([
      json({
        results: {
          "00000000-0000-4000-8000-000000000001": { result: "drop", details: "invalid_options" },
        },
      }),
    ]);
    const results = await captureEvents(
      [{ event: PILOT_EVENTS.failed, distinctId: STORE }],
      captureOptions(fetch),
    );
    expect(results[0]).toMatchObject({ delivered: false, detail: "drop: invalid_options" });
  });

  it("resends only the events PostHog asked to retry, with the same UUID", async () => {
    const { fetch, calls } = queuedFetch([
      json({
        results: {
          "00000000-0000-4000-8000-000000000001": { result: "ok" },
          "00000000-0000-4000-8000-000000000002": { result: "retry", details: "not_persisted" },
        },
      }),
      json({ results: { "00000000-0000-4000-8000-000000000002": { result: "ok" } } }),
    ]);
    const results = await captureEvents(
      [
        { event: PILOT_EVENTS.generated, distinctId: STORE },
        { event: PILOT_EVENTS.passed, distinctId: STORE },
      ],
      captureOptions(fetch),
    );

    expect(results.map((result) => result.delivered)).toEqual([true, true]);
    expect(calls).toHaveLength(2);
    expect(batchOf(calls[0]!)).toHaveLength(2);
    expect(batchOf(calls[1]!)).toHaveLength(1);
    expect(batchOf(calls[1]!)[0]).toMatchObject({
      event: PILOT_EVENTS.passed,
      uuid: "00000000-0000-4000-8000-000000000002",
    });
    expect(headersOf(calls[1]!)["PostHog-Attempt"]).toBe("2");
  });

  it("gives up on an event PostHog asks to retry twice", async () => {
    const { fetch, calls } = queuedFetch([
      json({ results: { "00000000-0000-4000-8000-000000000001": { result: "retry" } } }),
      json({
        results: {
          "00000000-0000-4000-8000-000000000001": { result: "retry", details: "not_persisted" },
        },
      }),
    ]);
    const results = await captureEvents(
      [{ event: PILOT_EVENTS.generated, distinctId: STORE }],
      captureOptions(fetch),
    );
    expect(calls).toHaveLength(2);
    expect(results[0]).toMatchObject({ delivered: false, detail: "retry: not_persisted" });
  });

  it("retries a temporary server failure with the same request id", async () => {
    const { fetch, calls } = queuedFetch([
      json({ error: "server_error" }, 503),
      json({ results: { "00000000-0000-4000-8000-000000000001": { result: "ok" } } }),
    ]);
    const results = await captureEvents(
      [{ event: PILOT_EVENTS.generated, distinctId: STORE }],
      captureOptions(fetch),
    );
    expect(results[0]?.delivered).toBe(true);
    expect(calls).toHaveLength(2);
    expect(headersOf(calls[1]!)["PostHog-Request-Id"]).toBe(
      headersOf(calls[0]!)["PostHog-Request-Id"],
    );
    expect(headersOf(calls[1]!)["PostHog-Attempt"]).toBe("2");
  });

  it("falls back to the legacy batch endpoint when capture v1 is not served", async () => {
    const { fetch, calls } = queuedFetch([json({ error: "not_found" }, 404), json({ status: 1 })]);
    const results = await captureEvents(
      [
        {
          event: PILOT_EVENTS.hallucination,
          distinctId: STORE,
          properties: { question_id: "Q-009" },
        },
      ],
      captureOptions(fetch),
    );

    expect(results[0]).toMatchObject({ delivered: true, endpoint: "legacy-batch" });
    expect(calls.map((call) => call.url)).toEqual([CAPTURE_URL, LEGACY_URL]);
    const legacy = bodyOf(calls[1]!);
    expect(legacy.api_key).toBe("phc_test_token");
    expect(legacy.batch).toEqual([
      {
        event: PILOT_EVENTS.hallucination,
        distinct_id: STORE,
        timestamp: "2026-12-05T08:00:00.000Z",
        properties: {
          question_id: "Q-009",
          $lib: POSTHOG_LIBRARY,
          $lib_version: POSTHOG_LIBRARY_VERSION,
          $process_person_profile: false,
        },
      },
    ]);
  });

  it("reports a legacy failure", async () => {
    const { fetch } = queuedFetch([json({}, 404), json({}, 404)]);
    const results = await captureEvents(
      [{ event: PILOT_EVENTS.generated, distinctId: STORE }],
      captureOptions(fetch),
    );
    expect(results[0]).toMatchObject({ delivered: false, detail: "legacy_http_404" });
  });

  it("does not retry a request PostHog refuses", async () => {
    const { fetch, calls } = queuedFetch([json({ error: "invalid_api_token" }, 401)]);
    const results = await captureEvents(
      [{ event: PILOT_EVENTS.generated, distinctId: STORE }],
      captureOptions(fetch),
    );
    expect(calls).toHaveLength(1);
    expect(results[0]).toMatchObject({ delivered: false, detail: "http_401" });
  });

  it("reports a network failure instead of throwing", async () => {
    const { fetch } = queuedFetch([new Error("getaddrinfo ENOTFOUND us.i.posthog.com")]);
    const results = await captureEvents(
      [{ event: PILOT_EVENTS.generated, distinctId: STORE }],
      captureOptions(fetch),
    );
    expect(results[0]).toMatchObject({
      delivered: false,
      endpoint: "capture-v1",
      detail: "request_failed: getaddrinfo ENOTFOUND us.i.posthog.com",
    });
  });

  it("reports an answer without per-event results", async () => {
    const { fetch } = queuedFetch([json({ status: 1 })]);
    const results = await captureEvents(
      [{ event: PILOT_EVENTS.generated, distinctId: STORE }],
      captureOptions(fetch),
    );
    expect(results[0]).toMatchObject({ delivered: false, detail: "no_results" });
  });

  it("removes keys from properties and from the details it reports", async () => {
    const { fetch, calls } = queuedFetch([
      json({
        results: {
          "00000000-0000-4000-8000-000000000001": {
            result: "drop",
            details: "rejected phx_test_key",
          },
        },
      }),
    ]);
    const results = await captureEvents(
      [
        {
          event: PILOT_EVENTS.generated,
          distinctId: STORE,
          properties: { note: "token phc_test_token", nested: { list: ["phx_test_key"] } },
        },
      ],
      captureOptions(fetch),
    );

    const sent = JSON.stringify(bodyOf(calls[0]!));
    expect(sent).not.toContain("phc_test_token");
    expect(sent).not.toContain("phx_test_key");
    expect(sent).toContain("[redacted]");
    expect(results[0]?.detail).toBe("drop: rejected [redacted]");
  });

  it("does not send an event with an unusable id", async () => {
    const { fetch, calls } = queuedFetch([]);
    const results = await captureEvents(
      [
        { event: PILOT_EVENTS.generated, distinctId: "  " },
        { event: PILOT_EVENTS.generated, distinctId: "x".repeat(201) },
      ],
      captureOptions(fetch),
    );
    expect(calls).toHaveLength(0);
    expect(results.map((result) => result.detail)).toEqual([
      "missing_distinct_id",
      "distinct_id_too_large",
    ]);
  });

  it("sends nothing for an empty list", async () => {
    const { fetch, calls } = queuedFetch([]);
    await expect(captureEvents([], captureOptions(fetch))).resolves.toEqual([]);
    expect(calls).toHaveLength(0);
  });
});
