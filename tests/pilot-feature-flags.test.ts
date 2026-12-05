import { describe, expect, it } from "vitest";
import {
  CANARY_STORE_ID,
  PILOT_FLAG_KEY,
  PilotDisabledError,
  PostHogApiError,
  PostHogConfigError,
  appHostFor,
  assertPilotEnabled,
  checkPilotGate,
  createPilotFlag,
  ensurePilotFlag,
  evaluatePilotFlag,
  findPilotFlag,
  pilotFlagFilters,
  readPostHogConfig,
  resolveProject,
  updatePilotFlag,
  type FetchLike,
  type PostHogConfig,
} from "@/posthog/feature-flags";

const STORE = "inbox-pilot-dev.myshopify.com";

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

function flagsAnswer(enabled: boolean, extra: Record<string, unknown> = {}): Response {
  return json({
    flags: {
      [PILOT_FLAG_KEY]: {
        key: PILOT_FLAG_KEY,
        enabled,
        reason: {
          code: enabled ? "condition_match" : "no_condition_match",
          description: enabled ? "Condition set 1 matched" : "No condition sets matched",
        },
        metadata: { id: 42, version: 7 },
      },
    },
    errorsWhileComputingFlags: false,
    requestId: "req-1",
    ...extra,
  });
}

interface Call {
  url: string;
  init: RequestInit | undefined;
}

function recordingFetch(handler: (url: string, init: RequestInit | undefined) => Response | Promise<Response>): {
  fetch: FetchLike;
  calls: Call[];
} {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  return { fetch, calls };
}

function bodyOf(call: Call): Record<string, unknown> {
  return JSON.parse(String(call.init?.body)) as Record<string, unknown>;
}

describe("readPostHogConfig", () => {
  it("needs the project token", () => {
    expect(() => readPostHogConfig({})).toThrow(PostHogConfigError);
    expect(() => readPostHogConfig({ POSTHOG_PROJECT_KEY: "   " })).toThrow(/POSTHOG_PROJECT_KEY/);
  });

  it("defaults to US Cloud and derives the private API host", () => {
    const config = readPostHogConfig({ POSTHOG_PROJECT_KEY: "phc_test_token" });
    expect(config.host).toBe("https://us.i.posthog.com");
    expect(config.appHost).toBe("https://us.posthog.com");
    expect(config.apiKey).toBeNull();
    expect(config.projectId).toBeNull();
  });

  it("reads EU Cloud, a self-hosted host and the optional keys", () => {
    const eu = readPostHogConfig({
      POSTHOG_PROJECT_KEY: "phc_test_token",
      POSTHOG_HOST: "https://eu.i.posthog.com/",
      POSTHOG_API_KEY: "phx_test_key",
      POSTHOG_PROJECT_ID: "1234",
    });
    expect(eu.host).toBe("https://eu.i.posthog.com");
    expect(eu.appHost).toBe("https://eu.posthog.com");
    expect(eu.apiKey).toBe("phx_test_key");
    expect(eu.projectId).toBe("1234");

    const selfHosted = readPostHogConfig({
      POSTHOG_PROJECT_KEY: "phc_test_token",
      POSTHOG_HOST: "https://posthog.example.com",
    });
    expect(selfHosted.appHost).toBe("https://posthog.example.com");
  });

  it("refuses a host that is not https", () => {
    expect(() =>
      readPostHogConfig({ POSTHOG_PROJECT_KEY: "phc_test_token", POSTHOG_HOST: "http://us.i.posthog.com" }),
    ).toThrow(/https/);
    expect(() =>
      readPostHogConfig({ POSTHOG_PROJECT_KEY: "phc_test_token", POSTHOG_HOST: "us.i.posthog.com" }),
    ).toThrow(PostHogConfigError);
  });

  it("maps the public host to the private API host", () => {
    expect(appHostFor("https://us.i.posthog.com")).toBe("https://us.posthog.com");
    expect(appHostFor("https://eu.i.posthog.com")).toBe("https://eu.posthog.com");
    expect(appHostFor("https://posthog.example.com")).toBe("https://posthog.example.com");
  });
});

describe("evaluatePilotFlag", () => {
  it("asks PostHog for the store and reports an enabled flag", async () => {
    const { fetch, calls } = recordingFetch(() => flagsAnswer(true));
    const evaluation = await evaluatePilotFlag(STORE, { config: CONFIG, fetch });

    expect(evaluation).toMatchObject({
      flagKey: PILOT_FLAG_KEY,
      storeId: STORE,
      enabled: true,
      reason: "condition_match",
      detail: "Condition set 1 matched",
      flagId: 42,
      flagVersion: 7,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://us.i.posthog.com/flags?v=2");
    expect(calls[0]?.init?.method).toBe("POST");
    expect(bodyOf(calls[0]!)).toEqual({
      api_key: "phc_test_token",
      distinct_id: STORE,
      person_properties: { store_id: STORE },
    });
  });

  it("reports a flag PostHog says is off", async () => {
    const { fetch } = recordingFetch(() => flagsAnswer(false));
    const evaluation = await evaluatePilotFlag(STORE, { config: CONFIG, fetch });
    expect(evaluation.enabled).toBe(false);
    expect(evaluation.reason).toBe("no_condition_match");
  });

  it.each([
    ["the flag is missing", json({ flags: {}, errorsWhileComputingFlags: false }), "flag_not_found"],
    [
      "the flag value is not a boolean",
      json({ flags: { [PILOT_FLAG_KEY]: { key: PILOT_FLAG_KEY, enabled: "true" } } }),
      "invalid_flag_value",
    ],
    [
      "PostHog could not compute every flag",
      flagsAnswer(true, { errorsWhileComputingFlags: true }),
      "errors_while_computing_flags",
    ],
    [
      "the flag quota is exhausted",
      json({ flags: {}, quotaLimited: ["feature_flags"] }),
      "quota_limited",
    ],
    ["PostHog refuses the token", json({ detail: "Invalid token" }, 401), "http_401"],
    ["PostHog is unreachable", new Response("bad gateway", { status: 502 }), "http_502"],
  ])("fails closed when %s", async (_case, response, reason) => {
    const { fetch } = recordingFetch(() => response);
    const evaluation = await evaluatePilotFlag(STORE, { config: CONFIG, fetch });
    expect(evaluation.enabled).toBe(false);
    expect(evaluation.reason).toBe(reason);
  });

  it("fails closed when the request throws and redacts the message", async () => {
    const fetch: FetchLike = async () => {
      throw new Error(`connect ECONNREFUSED for phc_test_token`);
    };
    const evaluation = await evaluatePilotFlag(STORE, { config: CONFIG, fetch });
    expect(evaluation.enabled).toBe(false);
    expect(evaluation.reason).toBe("request_failed");
    expect(evaluation.detail).toBe("connect ECONNREFUSED for [redacted]");
  });

  it("fails closed when the answer is not JSON", async () => {
    const { fetch } = recordingFetch(() => new Response("not json", { status: 200 }));
    const evaluation = await evaluatePilotFlag(STORE, { config: CONFIG, fetch });
    expect(evaluation.enabled).toBe(false);
    expect(evaluation.reason).toBe("invalid_response");
  });
});

describe("checkPilotGate", () => {
  it("allows the run when the flag is on for the store and off for another store", async () => {
    const { fetch, calls } = recordingFetch((_url, init) => {
      const body = JSON.parse(String(init?.body)) as { distinct_id: string };
      return flagsAnswer(body.distinct_id === STORE);
    });
    const gate = await checkPilotGate(STORE, { config: CONFIG, fetch });

    expect(gate.allowed).toBe(true);
    expect(gate.store.enabled).toBe(true);
    expect(gate.canary.enabled).toBe(false);
    expect(gate.canary.storeId).toBe(CANARY_STORE_ID);
    expect(calls.map((call) => bodyOf(call).distinct_id)).toEqual([STORE, CANARY_STORE_ID]);
  });

  it("blocks the run when the flag is off for the development store", async () => {
    const { fetch } = recordingFetch(() => flagsAnswer(false));
    const gate = await checkPilotGate(STORE, { config: CONFIG, fetch });
    expect(gate.allowed).toBe(false);
    expect(gate.reason).toContain("not enabled for the development store");
  });

  it("blocks the run when the flag is on for a store that is not the development store", async () => {
    const { fetch } = recordingFetch(() => flagsAnswer(true));
    const gate = await checkPilotGate(STORE, { config: CONFIG, fetch });
    expect(gate.allowed).toBe(false);
    expect(gate.reason).toContain(CANARY_STORE_ID);
  });

  it("blocks the run when PostHog cannot be reached", async () => {
    const fetch: FetchLike = async () => {
      throw new Error("network down");
    };
    const gate = await checkPilotGate(STORE, { config: CONFIG, fetch });
    expect(gate.allowed).toBe(false);
    expect(gate.store.reason).toBe("request_failed");
  });
});

describe("assertPilotEnabled", () => {
  it("returns the evaluation when the flag is enabled", async () => {
    const { fetch } = recordingFetch(() => flagsAnswer(true));
    await expect(assertPilotEnabled(STORE, { config: CONFIG, fetch })).resolves.toMatchObject({
      enabled: true,
    });
  });

  it("throws when the flag is not enabled", async () => {
    const { fetch } = recordingFetch(() => flagsAnswer(false));
    await expect(assertPilotEnabled(STORE, { config: CONFIG, fetch })).rejects.toBeInstanceOf(
      PilotDisabledError,
    );
  });
});

describe("pilotFlagFilters", () => {
  it("enables the development store and disables every other store", () => {
    expect(pilotFlagFilters(STORE)).toEqual({
      groups: [
        {
          properties: [
            { key: "distinct_id", type: "person", operator: "exact", value: [STORE] },
          ],
          rollout_percentage: 100,
        },
        { properties: [], rollout_percentage: 0 },
      ],
    });
  });
});

describe("resolveProject", () => {
  it("uses POSTHOG_PROJECT_ID without calling PostHog", async () => {
    const { fetch, calls } = recordingFetch(() => json({}));
    const project = await resolveProject({
      config: { ...CONFIG, projectId: "77" },
      fetch,
    });
    expect(project).toEqual({ id: "77", name: null });
    expect(calls).toHaveLength(0);
  });

  it("picks the project whose token is POSTHOG_PROJECT_KEY", async () => {
    const { fetch, calls } = recordingFetch(() =>
      json({
        results: [
          { id: 1, name: "Other", api_token: "phc_other_token" },
          { id: 2, name: "Pilot", api_token: "phc_test_token" },
        ],
      }),
    );
    const project = await resolveProject({ config: CONFIG, fetch });
    expect(project).toEqual({ id: "2", name: "Pilot" });
    expect(calls[0]?.url).toBe("https://us.posthog.com/api/projects/");
    expect((calls[0]?.init?.headers as Record<string, string>).Authorization).toBe(
      "Bearer phx_test_key",
    );
  });

  it("uses the only project the key can reach", async () => {
    const { fetch } = recordingFetch(() => json({ results: [{ id: 5, name: "Only" }] }));
    await expect(resolveProject({ config: CONFIG, fetch })).resolves.toEqual({
      id: "5",
      name: "Only",
    });
  });

  it("refuses when the only project has a different token", async () => {
    const { fetch } = recordingFetch(() =>
      json({ results: [{ id: 5, name: "Only", api_token: "phc_other_token" }] }),
    );
    await expect(resolveProject({ config: CONFIG, fetch })).rejects.toBeInstanceOf(
      PostHogConfigError,
    );
  });

  it("asks for POSTHOG_PROJECT_ID when several projects are reachable", async () => {
    const { fetch } = recordingFetch(() =>
      json({
        results: [
          { id: 1, name: "One" },
          { id: 2, name: "Two" },
        ],
      }),
    );
    await expect(resolveProject({ config: CONFIG, fetch })).rejects.toThrow(/POSTHOG_PROJECT_ID/);
  });

  it("needs the personal API key", async () => {
    const { fetch } = recordingFetch(() => json({}));
    await expect(
      resolveProject({ config: { ...CONFIG, apiKey: null }, fetch }),
    ).rejects.toThrow(/POSTHOG_API_KEY/);
  });
});

describe("flag management", () => {
  // A fresh response per call: a body can be read only once.
  const projects = (): Response =>
    json({ results: [{ id: 2, name: "Pilot", api_token: "phc_test_token" }] });
  const existing = {
    id: 42,
    key: PILOT_FLAG_KEY,
    name: "Reply drafter pilot",
    active: true,
    version: 3,
    filters: { groups: [{ properties: [], rollout_percentage: 100 }] },
  };

  it("finds the flag by key", async () => {
    const { fetch, calls } = recordingFetch((url) =>
      url.endsWith("/api/projects/") ? projects() : json({ results: [existing, { id: 9, key: "other" }] }),
    );
    const flag = await findPilotFlag({ config: CONFIG, fetch });
    expect(flag).toEqual(existing);
    expect(calls[1]?.url).toBe(
      `https://us.posthog.com/api/projects/2/feature_flags/?key=${PILOT_FLAG_KEY}`,
    );
  });

  it("returns null when the flag does not exist", async () => {
    const { fetch } = recordingFetch((url) =>
      url.endsWith("/api/projects/") ? projects() : json({ results: [{ id: 9, key: "other" }] }),
    );
    await expect(findPilotFlag({ config: CONFIG, fetch })).resolves.toBeNull();
  });

  it("creates the flag with the development store at 100% and everyone else at 0%", async () => {
    const { fetch, calls } = recordingFetch((url) =>
      url.endsWith("/api/projects/") ? projects() : json({ ...existing, id: 43 }, 201),
    );
    const flag = await createPilotFlag(STORE, { config: CONFIG, fetch });
    expect(flag.id).toBe(43);

    const create = calls[1]!;
    expect(create.url).toBe("https://us.posthog.com/api/projects/2/feature_flags/");
    expect(create.init?.method).toBe("POST");
    expect(bodyOf(create)).toEqual({
      key: PILOT_FLAG_KEY,
      name: "Reply drafter pilot",
      active: true,
      evaluation_runtime: "all",
      filters: pilotFlagFilters(STORE),
    });
  });

  it("replaces the release conditions of an existing flag", async () => {
    const { fetch, calls } = recordingFetch((url) =>
      url.endsWith("/api/projects/") ? projects() : json({ ...existing, version: 4 }),
    );
    const flag = await updatePilotFlag(42, STORE, { config: CONFIG, fetch });
    expect(flag.version).toBe(4);
    expect(calls[1]?.url).toBe("https://us.posthog.com/api/projects/2/feature_flags/42/");
    expect(calls[1]?.init?.method).toBe("PATCH");
    expect(bodyOf(calls[1]!).filters).toEqual(pilotFlagFilters(STORE));
  });

  it("creates the flag only when it is missing", async () => {
    const { fetch, calls } = recordingFetch((url) => {
      if (url.endsWith("/api/projects/")) return projects();
      if (url.includes("/feature_flags/?")) return json({ results: [] });
      return json({ ...existing, id: 43 }, 201);
    });
    const result = await ensurePilotFlag(STORE, { config: CONFIG, fetch });
    expect(result.action).toBe("created");
    expect(result.flag?.id).toBe(43);
    expect(calls.map((call) => call.init?.method ?? "GET")).toEqual(["GET", "GET", "POST"]);
  });

  it("leaves an existing flag alone unless update is asked for", async () => {
    const { fetch, calls } = recordingFetch((url) =>
      url.endsWith("/api/projects/") ? projects() : json({ results: [existing] }),
    );
    const result = await ensurePilotFlag(STORE, { config: CONFIG, fetch });
    expect(result.action).toBe("unchanged");
    expect(result.flag?.filters).toEqual(existing.filters);
    expect(calls.some((call) => call.init?.method === "PATCH")).toBe(false);
    expect(calls.some((call) => call.init?.method === "POST")).toBe(false);
  });

  it("updates an existing flag when asked", async () => {
    const { fetch, calls } = recordingFetch((url) => {
      if (url.endsWith("/api/projects/")) return projects();
      if (url.includes("/feature_flags/?")) return json({ results: [existing] });
      return json({ ...existing, version: 4 });
    });
    const result = await ensurePilotFlag(STORE, { config: CONFIG, fetch, update: true });
    expect(result.action).toBe("updated");
    expect(calls.some((call) => call.init?.method === "PATCH")).toBe(true);
  });

  it("does nothing without a personal API key", async () => {
    const { fetch, calls } = recordingFetch(() => json({}));
    const result = await ensurePilotFlag(STORE, {
      config: { ...CONFIG, apiKey: null },
      fetch,
    });
    expect(result.action).toBe("skipped");
    expect(result.flag).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it("reports an API failure without echoing the key", async () => {
    const { fetch } = recordingFetch((url) =>
      url.endsWith("/api/projects/")
        ? projects()
        : new Response("forbidden for phx_test_key", { status: 403 }),
    );
    const failure = await findPilotFlag({ config: CONFIG, fetch }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(PostHogApiError);
    expect(String(failure)).toContain("HTTP 403");
    expect(String(failure)).not.toContain("phx_test_key");
  });
});
