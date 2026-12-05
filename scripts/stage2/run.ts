/**
 * Stage 2 pipeline.
 *
 *   npm run eval:stage2          draft all 120 replies, judge each one, write the report
 *   npm run eval:stage2:report   rebuild the report from the last promptfoo results
 *   npm run eval:stage2 -- --from-verdicts
 *                                rebuild the report from evals/stage2/verdicts.jsonl alone
 *
 * promptfoo runs the cases (`promptfooconfig.yaml`): its provider calls the
 * Stage 1 drafter and its assertion calls the judge. This script then turns the
 * promptfoo results into `evals/stage2/verdicts.jsonl` and
 * `draft-grading-report.md`.
 *
 * Exit codes: 0 when the recommendation is PASS TO PILOT, 1 when it is
 * DO NOT ADVANCE, 2 when the evaluation is incomplete (a reply was not graded).
 */
import { spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { DEFAULT_MODEL } from "@/lib/config";
import { loadStage2Cases } from "./dataset";
import { readJudgeBatchSize, readJudgeReasoningTokens } from "./grade";
import { loadLocalEnv } from "./env";
import { completeVerdicts, extractVerdicts, renderReport, summarize } from "./report";
import type { Stage2Verdict } from "./types";

const OUT_DIR = path.join("evals", "stage2");
const RESULTS_FILE = path.join(OUT_DIR, "promptfoo-results.json");
const VERDICTS_FILE = path.join(OUT_DIR, "verdicts.jsonl");
const REPORT_FILE = "draft-grading-report.md";

interface Options {
  fromResults: boolean;
  fromVerdicts: boolean;
  concurrency: number;
}

function parseArgs(argv: readonly string[]): Options {
  // One at a time by default: a free-tier OpenRouter account refuses a request
  // when the reserved cost of the requests in flight exceeds its credits.
  // `--concurrency 4` is much faster on an account with credits.
  const options: Options = { fromResults: false, fromVerdicts: false, concurrency: 1 };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = argv[index + 1];
    if (arg === "--from-results") options.fromResults = true;
    else if (arg === "--from-verdicts") options.fromVerdicts = true;
    else if (arg === "--concurrency" && next) {
      options.concurrency = Math.max(1, Number(next));
      index += 1;
    }
  }
  return options;
}

function runPromptfoo(concurrency: number): void {
  const args = [
    "promptfoo",
    "eval",
    "-c",
    "promptfooconfig.yaml",
    "--no-cache",
    "--no-progress-bar",
    "--max-concurrency",
    String(concurrency),
    "--output",
    RESULTS_FILE,
  ];
  const result = spawnSync("npx", args, {
    stdio: "inherit",
    env: { ...process.env, PROMPTFOO_DISABLE_TELEMETRY: "1" },
  });
  if (result.error) throw result.error;
  // A non-zero status is expected when replies fail. The results file decides
  // whether the run produced anything usable.
}

async function readVerdictsFile(): Promise<Stage2Verdict[]> {
  let text: string;
  try {
    text = await readFile(VERDICTS_FILE, "utf8");
  } catch {
    throw new Error(`${VERDICTS_FILE} does not exist. Run \`npm run eval:stage2\` first.`);
  }
  const verdicts: Stage2Verdict[] = [];
  for (const [index, line] of text.split("\n").entries()) {
    if (!line.trim()) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      throw new Error(`${VERDICTS_FILE} line ${index + 1} is not JSON.`);
    }
    if (typeof parsed !== "object" || parsed === null || typeof (parsed as { question_id?: unknown }).question_id !== "string") {
      throw new Error(`${VERDICTS_FILE} line ${index + 1} has no question_id.`);
    }
    verdicts.push(parsed as Stage2Verdict);
  }
  return verdicts;
}

async function readPromptfooVersion(): Promise<string | null> {
  try {
    const text = await readFile(path.join("node_modules", "promptfoo", "package.json"), "utf8");
    const parsed = JSON.parse(text) as { version?: unknown };
    return typeof parsed.version === "string" ? parsed.version : null;
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  loadLocalEnv();
  const options = parseArgs(process.argv.slice(2));
  await mkdir(OUT_DIR, { recursive: true });

  if (options.fromResults && options.fromVerdicts) {
    throw new Error("Use either --from-results or --from-verdicts, not both.");
  }
  if (!options.fromResults && !options.fromVerdicts) {
    runPromptfoo(options.concurrency);
  }

  const cases = await loadStage2Cases();
  let verdicts: Stage2Verdict[];
  if (options.fromVerdicts) {
    verdicts = await readVerdictsFile();
  } else {
    let resultsText: string;
    try {
      resultsText = await readFile(RESULTS_FILE, "utf8");
    } catch {
      throw new Error(
        `promptfoo wrote no results to ${RESULTS_FILE}. Run \`npm run eval:stage2\` and read its output.`,
      );
    }
    verdicts = extractVerdicts(JSON.parse(resultsText)).verdicts;
  }
  if (verdicts.length === 0) {
    throw new Error("The results contain no graded questions.");
  }
  const completed = completeVerdicts(verdicts, cases);

  await writeFile(
    VERDICTS_FILE,
    `${completed.map((verdict) => JSON.stringify(verdict)).join("\n")}\n`,
    "utf8",
  );

  const summary = summarize(completed, cases);
  const replayFile = process.env.STAGE2_DRAFTS_FILE?.trim() || null;
  const judgeModels = [...new Set(completed.map((verdict) => verdict.judge_model).filter(Boolean))];
  const drafterModels = [
    ...new Set(completed.map((verdict) => verdict.drafter_model).filter(Boolean)),
  ];
  const report = renderReport(summary, completed, {
    generatedAt: new Date().toISOString().slice(0, 10),
    drafterModel: drafterModels.join(", ") || DEFAULT_MODEL,
    judgeModel: judgeModels.join(", ") || "unknown",
    mode: replayFile ? "replay" : "live",
    replayFile,
    replayNote: process.env.STAGE2_REPLAY_NOTE?.trim() || null,
    promptfooVersion: await readPromptfooVersion(),
    judgeBatchSize: readJudgeBatchSize(),
    judgeReasoningTokens: readJudgeReasoningTokens(),
  });
  await writeFile(REPORT_FILE, report, "utf8");

  console.log("\nStage 2 draft grading");
  console.log(`  Total replies evaluated : ${summary.total}`);
  console.log(`  Passed                  : ${summary.passed}`);
  console.log(`  Failed                  : ${summary.failed}`);
  console.log(`  Send ready              : ${summary.sendReadyPct}% (bar ${summary.passBar * 100}%)`);
  console.log(`  Hallucinations          : ${summary.hallucinations}`);
  console.log(`  Ungraded                : ${summary.ungraded}`);
  console.log(`  Recommendation          : ${summary.recommendation}`);
  console.log(`\nWrote ${VERDICTS_FILE} and ${REPORT_FILE}`);

  if (summary.ungraded > 0 || summary.total === 0) process.exitCode = 2;
  else if (summary.recommendation === "PASS TO PILOT") process.exitCode = 0;
  else process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
