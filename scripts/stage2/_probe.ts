/**
 * Temporary probe, not part of the pipeline.
 *
 * Grades a few question ids with the current rubric, in batches of
 * STAGE2_JUDGE_BATCH_SIZE, and prints the verdicts as JSON on stdout. The
 * replies come from `evals/stage2/verdicts.jsonl`, so the probe grades the
 * same drafts the last run graded.
 */
import { readFile } from "node:fs/promises";
import { loadStage2Cases } from "./dataset";
import { judgeInputFor, readJudgeBatchSize } from "./grade";
import { judgeBatch, readJudgeConfig, type JudgeBatchItem } from "./judge";
import type { Stage2Verdict } from "./types";

/** Page parts a note can name, and the words that name them. */
const FIELD_WORDS = [
  ["size", "size"],
  ["price", "price"],
  ["ingredient", "ingredient list"],
  ["allergen", "allergen statement"],
  ["usage", "usage instructions"],
  ["description", "description"],
] as const;

/**
 * The parts of the page the reviewer's note names, with none of its claims.
 * With PROBE_POINTERS=1 the judge is given this instead of the note text.
 */
function pointerFor(note: string | null): string {
  const text = (note ?? "").toLowerCase();
  const fields = FIELD_WORDS.filter(([word]) => text.includes(word)).map(([, label]) => label);
  return fields.length > 0
    ? `The reviewer expected the answer in these parts of the page: ${fields.join(", ")}.`
    : "The reviewer did not name a part of the page for this question.";
}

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
    const input = await judgeInputFor(testCase, draft);
    if (process.env.PROBE_POINTERS === "1") input.reviewerNote = pointerFor(testCase.expectedAnswerNote);
    items.push({ id: testCase.questionId, input });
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
  const notes = items.map((item) => ({ question_id: item.id, reviewer_note: item.input.reviewerNote ?? null }));
  process.stdout.write(`${JSON.stringify({ model, notes, results }, null, 2)}\n`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
