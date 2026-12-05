/**
 * Temporary probe, not part of the pipeline.
 *
 * Grades a few question ids with the rubric and judge input on the branch, in
 * batches of STAGE2_JUDGE_BATCH_SIZE, and prints the verdicts as JSON on
 * stdout. The replies come from `evals/stage2/verdicts.jsonl`, so the probe
 * grades the same drafts the last run graded.
 */
import { readFile } from "node:fs/promises";
import { loadStage2Cases } from "./dataset";
import { judgeInputFor, readJudgeBatchSize } from "./grade";
import { judgeBatch, readJudgeConfig, type JudgeBatchItem } from "./judge";
import type { Stage2Verdict } from "./types";

async function main(): Promise<void> {
  const ids = (process.env.PROBE_IDS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  if (ids.length === 0) throw new Error("PROBE_IDS is empty.");

  const drafts = new Map<string, string>();
  const text = await readFile("evals/stage2/verdicts.jsonl", "utf8");
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    const verdict = JSON.parse(line) as Stage2Verdict;
    if (verdict.draft !== null) drafts.set(verdict.question_id, verdict.draft);
  }

  const cases = (await loadStage2Cases()).filter((testCase) => ids.includes(testCase.questionId));
  const items: JudgeBatchItem[] = [];
  for (const testCase of cases) {
    const draft = drafts.get(testCase.questionId);
    if (draft === undefined) throw new Error(`No draft for ${testCase.questionId}.`);
    items.push({ id: testCase.questionId, input: await judgeInputFor(testCase, draft) });
  }
  if (items.length !== ids.length) throw new Error(`Found ${items.length} of ${ids.length} ids.`);

  const config = readJudgeConfig();
  const batchSize = readJudgeBatchSize();
  const results: unknown[] = [];
  let model = "unknown";
  for (let start = 0; start < items.length; start += batchSize) {
    const batch = items.slice(start, start + batchSize);
    try {
      const judged = await judgeBatch(batch, config);
      model = judged.model;
      for (const item of batch) {
        const verdict = judged.verdicts.get(item.id);
        results.push({
          question_id: item.id,
          verdict: verdict?.final_verdict ?? null,
          groundedness: verdict?.groundedness ?? null,
          accuracy: verdict?.accuracy ?? null,
          merchant_ready: verdict?.merchant_ready ?? null,
          failure_category: verdict?.failure_category ?? null,
          hallucination: verdict?.hallucination ?? null,
          reason: verdict?.reason ?? "the batch answer left this item out",
        });
      }
    } catch (error) {
      for (const item of batch) {
        results.push({
          question_id: item.id,
          verdict: null,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }
  const notes = items.map((item) => ({
    question_id: item.id,
    reviewer_note: item.input.reviewerNote ?? null,
    parts: item.input.reviewerNoteParts ?? [],
  }));
  process.stdout.write(`${JSON.stringify({ model, notes, results }, null, 2)}\n`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
