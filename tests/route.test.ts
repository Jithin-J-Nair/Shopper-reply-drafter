import { describe, expect, it } from "vitest";
import { POST } from "@/app/api/draft/route";
import { UNANSWERABLE_REPLY } from "@/lib/prompt/template";
import type { DraftResponse } from "@/types/draft";

function post(body: unknown): Promise<Response> {
  return POST(
    new Request("http://localhost/api/draft", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

async function readJson(response: Response): Promise<DraftResponse> {
  return (await response.json()) as DraftResponse;
}

describe("POST /api/draft", () => {
  it("rejects a body that is not JSON", async () => {
    const response = await post("not json");
    expect(response.status).toBe(400);
    expect((await readJson(response)).error?.code).toBe("invalid_request");
  });

  it("rejects an empty question", async () => {
    const response = await post({ question: "   " });
    expect(response.status).toBe(400);
  });

  it("rejects an unknown product id", async () => {
    const response = await post({ question: "does it contain beeswax?", productId: "DSP-999" });
    expect(response.status).toBe(400);
    const body = await readJson(response);
    expect(body.status).toBe("needs_product");
    expect(body.error?.code).toBe("invalid_request");
  });

  it("returns the product, evidence and prompt for a dry run", async () => {
    const response = await post({
      question: "does it contain beeswax?",
      productId: "DSP-022",
      dryRun: true,
    });
    expect(response.status).toBe(200);
    const body = await readJson(response);
    expect(body.status).toBe("dry_run");
    expect(body.product?.title).toBe("Whipped Shea Body Butter");
    expect(body.evidence.map((item) => item.field)).toContain("ingredient_list");
    expect(body.prompt?.system).toContain("You are a Shopify Inbox assistant");
    expect(body.error).toBeNull();
  });

  it("returns the fallback sentence for a topic the catalog cannot answer", async () => {
    const response = await post({
      question: "do you ship to canada?",
      productId: "DSP-022",
      dryRun: true,
    });
    expect(response.status).toBe(200);
    const body = await readJson(response);
    expect(body.draft).toBe(UNANSWERABLE_REPLY);
    expect(body.guard.preflight.topicId).toBe("shipping");
  });

  it("returns 503 when no model is configured", async () => {
    const previous = process.env.OPENROUTER_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    try {
      const response = await post({ question: "does it contain beeswax?", productId: "DSP-022" });
      expect(response.status).toBe(503);
      expect((await readJson(response)).error?.code).toBe("missing_api_key");
    } finally {
      if (previous !== undefined) process.env.OPENROUTER_API_KEY = previous;
    }
  });
});
