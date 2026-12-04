/**
 * Temporary diagnostic: sends the real batched judge prompt for the first
 * replies to the judge model with a plain HTTP call and prints what comes
 * back, so a missing JSON array can be explained.
 */
import { loadCatalog } from "@/lib/catalog/catalog-repository";
import { buildAliasIndex } from "@/lib/ingredients/alias-index";
import { loadStage2Cases } from "@/scripts/stage2/dataset";
import { getDraftOutcome } from "@/scripts/stage2/drafter";
import { buildProductData, mismatchNote } from "@/scripts/stage2/grade";
import { buildBatchJudgePrompt, buildBatchSystemPrompt } from "@/scripts/stage2/rubric";
import type { JudgeInput } from "@/scripts/stage2/rubric";

interface ChatResponse {
  choices?: {
    finish_reason?: string;
    message?: { content?: string | null; reasoning?: string | null; reasoning_content?: string | null };
  }[];
  usage?: unknown;
  error?: unknown;
  provider?: string;
}

async function main(): Promise<void> {
  process.env.STAGE2_DRAFTS_FILE ??= "evals/stage2/replay/stage1-live-2026-12-04.jsonl";
  const all = await loadStage2Cases();
  const ids = process.env.DIAG_IDS?.split(",").map((id) => id.trim()).filter(Boolean);
  const cases = ids?.length
    ? ids.map((id) => {
        const found = all.find((item) => item.questionId === id);
        if (!found) throw new Error(`Unknown question id ${id}.`);
        return found;
      })
    : all.slice(0, Number(process.env.DIAG_BATCH_SIZE ?? "6"));
  const catalog = await loadCatalog();
  const aliasIndex = buildAliasIndex(catalog);
  const inputs: JudgeInput[] = [];
  for (const testCase of cases) {
    const outcome = await getDraftOutcome(testCase);
    inputs.push({
      productData: await buildProductData(testCase),
      question: testCase.question,
      draft: outcome.draft ?? "",
      mismatchNote: mismatchNote(testCase, aliasIndex),
    });
  }

  const system = buildBatchSystemPrompt();
  const user = buildBatchJudgePrompt(inputs);
  const reasoningTokens = Number(process.env.DIAG_REASONING_TOKENS ?? "0");
  const maxTokens = Number(process.env.DIAG_MAX_TOKENS ?? "2400");
  const body: Record<string, unknown> = {
    model: process.env.JUDGE_MODEL,
    temperature: 0,
    max_tokens: maxTokens,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
  };
  if (reasoningTokens > 0) body.reasoning = { max_tokens: reasoningTokens };
  if (process.env.DIAG_REASONING_EFFORT) body.reasoning = { effort: process.env.DIAG_REASONING_EFFORT };
  if (process.env.DIAG_RESPONSE_FORMAT) body.response_format = { type: process.env.DIAG_RESPONSE_FORMAT };

  const startedAt = Date.now();
  const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(240_000),
  });
  const json = (await response.json()) as ChatResponse;
  const choice = json.choices?.[0];
  console.log(`label: ${process.env.DIAG_LABEL ?? "-"}`);
  console.log(`request: system ${system.length} chars, user ${user.length} chars, max_tokens ${maxTokens}, reasoning ${reasoningTokens || "default"}`);
  console.log(`status: ${response.status} in ${Date.now() - startedAt} ms, provider ${json.provider ?? "-"}`);
  console.log(`finish_reason: ${choice?.finish_reason ?? "-"}`);
  console.log(`usage: ${JSON.stringify(json.usage)}`);
  if (json.error) console.log(`error: ${JSON.stringify(json.error).slice(0, 600)}`);
  const content = choice?.message?.content ?? null;
  console.log(`content (${content?.length ?? 0} chars): ${JSON.stringify(content).slice(0, 1800)}`);
  if (content) {
    try {
      const parsed = JSON.parse(content.slice(content.indexOf("["), content.lastIndexOf("]") + 1)) as Record<string, unknown>[];
      for (const [index, item] of cases.entries()) {
        const verdict = parsed.find((entry) => entry.item === index + 1) ?? parsed[index];
        console.log(
          `  ${item.questionId} ${verdict?.final_verdict ?? "?"} [${verdict?.failure_category ?? "-"}] G=${verdict?.groundedness} A=${verdict?.accuracy} M=${verdict?.merchant_ready} :: ${String(verdict?.reason ?? "").slice(0, 150)}`,
        );
      }
    } catch (error) {
      console.log(`  (content is not a JSON array: ${error instanceof Error ? error.message : String(error)})`);
    }
  }
  const reasoning = choice?.message?.reasoning ?? choice?.message?.reasoning_content ?? null;
  console.log(`reasoning (${reasoning?.length ?? 0} chars): ${JSON.stringify(reasoning).slice(0, 500)}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
