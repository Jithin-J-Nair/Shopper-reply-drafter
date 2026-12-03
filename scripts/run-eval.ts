/**
 * Evaluation runner for the inbox question log.
 *
 *   npm run eval:dry   resolve, retrieve and run the pre-flight guard only
 *   npm run eval       do the same and call the model for every question
 *
 * Options:
 *   --dry-run             no model calls
 *   --limit <n>           only the first n questions
 *   --ids <Q-001,Q-002>   only these question ids
 *   --concurrency <n>     parallel model calls (default 4)
 *   --out <path>          JSONL output path (default evals/results/<stamp>.jsonl)
 *
 * Results are written as JSONL, one record per question, with the draft, the
 * guard decisions and the source label so later stages can score
 * hallucination rate, groundedness and send-readiness against them.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { loadCatalog, loadInboxQuestions } from "@/lib/catalog/catalog-repository";
import { buildAliasIndex } from "@/lib/ingredients/alias-index";
import { createDraft } from "@/lib/draft-service";
import { createOpenRouterGenerator, type GenerateFn } from "@/lib/llm/openrouter";
import { UNANSWERABLE_REPLY } from "@/lib/prompt/template";
import type { DraftResponse } from "@/types/draft";
import type { ShopperQuestion } from "@/types/inbox";

try {
  process.loadEnvFile(".env.local");
} catch {
  // .env.local is optional; real environment variables still apply.
}

interface Options {
  dryRun: boolean;
  limit: number | null;
  ids: Set<string> | null;
  concurrency: number;
  out: string | null;
}

function parseArgs(argv: string[]): Options {
  const options: Options = { dryRun: false, limit: null, ids: null, concurrency: 4, out: null };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = argv[index + 1];
    if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--limit" && next) {
      options.limit = Number(next);
      index += 1;
    } else if (arg === "--ids" && next) {
      options.ids = new Set(next.split(",").map((id) => id.trim()).filter(Boolean));
      index += 1;
    } else if (arg === "--concurrency" && next) {
      options.concurrency = Math.max(1, Number(next));
      index += 1;
    } else if (arg === "--out" && next) {
      options.out = next;
      index += 1;
    }
  }
  return options;
}

interface EvalRecord {
  question_id: string;
  product_id: string;
  product_title: string | null;
  category: string;
  ingredient_mentioned: string | null;
  source_label_answerable: boolean;
  source_note: string | null;
  question: string;
  status: string;
  draft: string | null;
  preflight_topic: string | null;
  grounding_passed: boolean | null;
  grounding_reason: string | null;
  flagged_terms: string[];
  supporting_fields: string[];
  mismatch: string[] | null;
  evidence_fields: string[];
  model: string | null;
  latency_ms: number | null;
  error: string | null;
}

function toRecord(question: ShopperQuestion, response: DraftResponse): EvalRecord {
  // In dry-run mode the service returns "dry_run"; report what would happen.
  const status =
    response.status === "dry_run"
      ? response.guard.preflight.triggered
        ? "unanswerable"
        : "would_call_model"
      : response.status;

  return {
    question_id: question.questionId,
    product_id: question.productId,
    product_title: response.product?.title ?? null,
    category: question.category,
    ingredient_mentioned: question.ingredientMentioned,
    source_label_answerable: question.answerableFromPage,
    source_note: question.expectedAnswerNote,
    question: question.questionText,
    status,
    draft: response.draft,
    preflight_topic: response.guard.preflight.topicId,
    grounding_passed: response.guard.grounding?.passed ?? null,
    grounding_reason: response.guard.grounding?.reason ?? null,
    flagged_terms: response.guard.grounding?.flaggedTerms ?? [],
    supporting_fields: response.guard.grounding?.supportingFields ?? [],
    mismatch: response.guard.mismatch?.mentionedTypes ?? null,
    evidence_fields: response.evidence.map((item) => item.field),
    model: response.model?.id ?? null,
    latency_ms: response.model?.latencyMs ?? null,
    error: response.error?.message ?? null,
  };
}

function printSummary(records: EvalRecord[], dryRun: boolean): void {
  const count = (predicate: (record: EvalRecord) => boolean) =>
    records.filter(predicate).length;

  console.log(`\nQuestions run: ${records.length}`);
  console.log(`  answered / would call model : ${count((r) => r.status === "answered" || r.status === "would_call_model")}`);
  console.log(`  unanswerable (fallback)     : ${count((r) => r.status === "unanswerable")}`);
  console.log(`  other (error/needs product) : ${count((r) => r.status !== "answered" && r.status !== "would_call_model" && r.status !== "unanswerable")}`);

  const topics = new Map<string, number>();
  for (const record of records) {
    if (record.preflight_topic) topics.set(record.preflight_topic, (topics.get(record.preflight_topic) ?? 0) + 1);
  }
  if (topics.size > 0) {
    console.log("\nPre-flight refusals by topic");
    for (const [topic, value] of [...topics].sort((a, b) => b[1] - a[1])) {
      console.log(`  ${topic.padEnd(16)} ${value}`);
    }
  }

  if (!dryRun) {
    const replaced = records.filter((r) => r.grounding_passed === false);
    console.log(`\nDrafts replaced by the grounding check: ${replaced.length}`);
    for (const record of replaced) {
      console.log(`  ${record.question_id} ${record.grounding_reason}: ${record.flagged_terms.join(", ")}`);
    }
  }

  console.log("\nSource label (answerable_from_page) vs pipeline outcome");
  const matrix = new Map<string, number>();
  for (const record of records) {
    const key = `label=${record.source_label_answerable ? "true " : "false"}  outcome=${record.status}`;
    matrix.set(key, (matrix.get(key) ?? 0) + 1);
  }
  for (const [key, value] of [...matrix].sort()) console.log(`  ${key.padEnd(46)} ${value}`);

  const labelFalseButAnswered = records.filter(
    (r) => !r.source_label_answerable && (r.status === "answered" || r.status === "would_call_model"),
  );
  const labelTrueButRefused = records.filter(
    (r) => r.source_label_answerable && r.status === "unanswerable",
  );
  console.log(
    `\nLabel says unanswerable but the pipeline answers: ${labelFalseButAnswered.length} (review these; the labels predate the snapshot)`,
  );
  for (const record of labelFalseButAnswered) {
    console.log(`  ${record.question_id} ${record.product_id} [${record.category}] ${record.question.slice(0, 90)}`);
  }
  console.log(
    `\nLabel says answerable but the pipeline refuses: ${labelTrueButRefused.length} (review these)`,
  );
  for (const record of labelTrueButRefused) {
    console.log(`  ${record.question_id} ${record.product_id} [${record.category}] topic=${record.preflight_topic} ${record.question.slice(0, 90)}`);
  }

  const mismatch = records.filter((r) => r.mismatch && r.mismatch.length > 0);
  console.log(`\nQuestions whose wording names another product type: ${mismatch.length}`);
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const [catalog, questions] = await Promise.all([loadCatalog(), loadInboxQuestions()]);
  const aliasIndex = buildAliasIndex(catalog);

  let selected = questions;
  if (options.ids) selected = selected.filter((question) => options.ids?.has(question.questionId));
  if (options.limit !== null) selected = selected.slice(0, options.limit);

  let generate: GenerateFn | undefined;
  if (!options.dryRun) generate = createOpenRouterGenerator();

  const records: EvalRecord[] = new Array(selected.length);
  let cursor = 0;

  async function worker(): Promise<void> {
    while (cursor < selected.length) {
      const index = cursor;
      cursor += 1;
      const question = selected[index];
      if (!question) continue;
      const response = await createDraft(
        { question: question.questionText, productId: question.productId, dryRun: options.dryRun },
        { catalog, aliasIndex, generate },
      );
      records[index] = toRecord(question, response);
      process.stdout.write(
        `${question.questionId} ${records[index].status}${records[index].draft === UNANSWERABLE_REPLY ? " (fallback)" : ""}\n`,
      );
    }
  }

  await Promise.all(
    Array.from({ length: options.dryRun ? 1 : options.concurrency }, () => worker()),
  );

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outPath = options.out ?? path.join("evals", "results", `${stamp}${options.dryRun ? "-dry" : ""}.jsonl`);
  await mkdir(path.dirname(outPath), { recursive: true });
  await writeFile(outPath, `${records.map((record) => JSON.stringify(record)).join("\n")}\n`, "utf8");

  printSummary(records, options.dryRun);
  console.log(`\nWrote ${records.length} records to ${outPath}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
