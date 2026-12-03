import { NextResponse } from "next/server";
import { z } from "zod";
import { createDraft } from "@/lib/draft-service";
import type { DraftError, DraftResponse } from "@/types/draft";

/**
 * POST /api/draft
 *
 * Body: { question: string, productId?: string, dryRun?: boolean }
 *
 * Domain outcomes (answered, unanswerable, needs_product, dry_run) are
 * returned as 200 with a `status` field. Only malformed requests and real
 * failures use error status codes.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RequestSchema = z.object({
  question: z.string().trim().min(1, "Enter a shopper question.").max(2000),
  productId: z.string().trim().min(1).optional(),
  dryRun: z.boolean().optional(),
});

function httpStatusFor(response: DraftResponse): number {
  // A product id the caller sent that is not in the catalog is a bad request,
  // not a question that merely failed to identify a product.
  if (response.status === "needs_product" && response.error?.code === "invalid_request") {
    return 400;
  }
  if (response.status !== "error") return 200;
  switch (response.error?.code) {
    case "invalid_request":
      return 400;
    case "missing_api_key":
      return 503;
    case "upstream_error":
      return 502;
    default:
      return 500;
  }
}

function errorResponse(code: DraftError["code"], message: string, status: number) {
  return NextResponse.json(
    {
      status: "error",
      draft: null,
      question: "",
      product: null,
      resolution: { source: "none", confidence: 0, candidates: [] },
      evidence: [],
      guard: {
        preflight: {
          enabled: false,
          triggered: false,
          topicId: null,
          topicLabel: null,
          trigger: null,
          detail: null,
        },
        grounding: null,
        mismatch: null,
      },
      model: null,
      prompt: null,
      error: { code, message },
    } satisfies DraftResponse,
    { status },
  );
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorResponse("invalid_request", "The request body must be JSON.", 400);
  }

  const parsed = RequestSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return errorResponse("invalid_request", issue?.message ?? "Invalid request.", 400);
  }

  try {
    const response = await createDraft(parsed.data);
    return NextResponse.json(response, { status: httpStatusFor(response) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected server error.";
    return errorResponse("unexpected_error", message, 500);
  }
}
