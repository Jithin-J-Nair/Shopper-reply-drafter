/**
 * The pilot summary: the seven numbers the brief asks for, the failure
 * reasons behind them, and the evidence that the run was gated by the flag.
 *
 * Everything here is pure: the same log always produces the same report.
 */
import {
  ALLOWED_HALLUCINATION_RATE,
  CATEGORY_LABELS,
  PASS_BAR,
  SOURCE_LABELS,
} from "@/scripts/stage2/report";
import type { DraftSource, FailureCategory } from "@/scripts/stage2/types";
import { PILOT_EVENTS } from "@/posthog/events";
import type { PilotEventRecord, PilotRunMeta } from "./types";

export interface PilotSummary {
  totalQuestions: number;
  draftsGenerated: number;
  passed: number;
  failed: number;
  /** Passed as a share of the questions, 0-100 with one decimal. */
  sendReadyPct: number;
  hallucinations: number;
  ungraded: number;
  criteria: { criterion: "groundedness" | "accuracy" | "merchant_ready"; label: string; pass: number; fail: number }[];
  failureReasons: {
    reason: FailureCategory;
    label: string;
    count: number;
    shareOfFailures: number;
  }[];
  bySource: { source: DraftSource; label: string; total: number; passed: number; failed: number }[];
  byCategory: {
    category: string;
    total: number;
    passed: number;
    failed: number;
    sendReadyPct: number;
  }[];
  passBar: number;
  passBarCount: number;
  meetsSendReadyBar: boolean;
  allowedHallucinations: number;
  meetsHallucinationBar: boolean;
}

const CRITERIA = [
  ["groundedness", "groundedness_result"],
  ["accuracy", "accuracy_result"],
  ["merchant_ready", "merchant_ready_result"],
] as const;

const CATEGORY_ORDER = ["allergen", "ingredient", "usage", "size_price", "other"] as const;
const SOURCE_ORDER = ["model", "model_fallback", "preflight", "guard_replaced", "error"] as const;

function percent(part: number, whole: number): number {
  if (whole === 0) return 0;
  return Math.round((part / whole) * 1000) / 10;
}

export function summarizePilot(events: readonly PilotEventRecord[]): PilotSummary {
  const totalQuestions = events.length;
  const passed = events.filter((event) => event.final_verdict === "PASS").length;
  const failed = totalQuestions - passed;
  const failures = events.filter((event) => event.final_verdict === "FAIL");
  const ungraded = events.filter((event) => !event.graded).length;

  const reasonCounts = new Map<FailureCategory, number>();
  for (const event of failures) {
    const reason = event.failure_reason ?? "other";
    reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1);
  }
  const failureReasons = [...reasonCounts.entries()]
    .map(([reason, count]) => ({
      reason,
      label: CATEGORY_LABELS[reason],
      count,
      shareOfFailures: percent(count, failures.length),
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

  const group = <T extends string>(
    keys: readonly T[],
    keyOf: (event: PilotEventRecord) => T,
    labelOf: (key: T) => string,
  ) =>
    keys
      .map((key) => {
        const members = events.filter((event) => keyOf(event) === key);
        const groupPassed = members.filter((event) => event.final_verdict === "PASS").length;
        return {
          key,
          label: labelOf(key),
          total: members.length,
          passed: groupPassed,
          failed: members.length - groupPassed,
        };
      })
      .filter((item) => item.total > 0);

  const passBarCount = Math.ceil(PASS_BAR * totalQuestions);
  const allowedHallucinations = Math.floor(ALLOWED_HALLUCINATION_RATE * totalQuestions);
  const hallucinations = events.filter((event) => event.hallucination).length;

  return {
    totalQuestions,
    draftsGenerated: events.filter((event) => event.generated_reply !== null).length,
    passed,
    failed,
    sendReadyPct: percent(passed, totalQuestions),
    hallucinations,
    ungraded,
    criteria: CRITERIA.map(([criterion, field]) => {
      const pass = events.filter((event) => event[field] === "PASS").length;
      return { criterion, label: criterion.replace("_", " "), pass, fail: totalQuestions - pass };
    }),
    failureReasons,
    bySource: group(SOURCE_ORDER, (event) => event.draft_source, (key) => SOURCE_LABELS[key]).map(
      ({ key, label, total, passed: groupPassed, failed: groupFailed }) => ({
        source: key,
        label,
        total,
        passed: groupPassed,
        failed: groupFailed,
      }),
    ),
    byCategory: group(
      CATEGORY_ORDER,
      (event) => event.question_category,
      (key) => key,
    ).map(({ key, total, passed: groupPassed, failed: groupFailed }) => ({
      category: key,
      total,
      passed: groupPassed,
      failed: groupFailed,
      sendReadyPct: percent(groupPassed, total),
    })),
    passBar: PASS_BAR,
    passBarCount,
    meetsSendReadyBar: totalQuestions > 0 && ungraded === 0 && passed >= passBarCount,
    allowedHallucinations,
    meetsHallucinationBar: hallucinations <= allowedHallucinations,
  };
}

function table(header: readonly string[], rows: readonly (readonly string[])[]): string[] {
  return [
    `| ${header.join(" | ")} |`,
    `| ${header.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.join(" | ")} |`),
  ];
}

function onOff(value: boolean): string {
  return value ? "enabled" : "disabled";
}

/** The markdown report written to `reports/pilot-summary.md`. */
export function renderPilotSummary(summary: PilotSummary, run: PilotRunMeta): string {
  const date = (run.completed_at ?? run.started_at).slice(0, 10);
  const lines: string[] = [
    "# Reply drafter pilot: summary",
    "",
    `Run \`${run.run_id}\` · store \`${run.store_id}\` · flag \`${run.flag.key}\` · ${date}`,
    "",
  ];

  if (!run.completed) {
    lines.push(
      `> **Incomplete run.** It stopped before every question was replayed: ${run.stopped_reason ?? "unknown reason"}. The numbers below cover the ${summary.totalQuestions} of ${run.questions} questions that were replayed.`,
      "",
    );
  }

  lines.push(
    "## Results",
    "",
    ...table(
      ["Metric", "Value"],
      [
        ["Total Questions", String(summary.totalQuestions)],
        ["Total Drafts Generated", String(summary.draftsGenerated)],
        ["Passed", String(summary.passed)],
        ["Failed", String(summary.failed)],
        ["Send Ready %", `${summary.sendReadyPct}%`],
        ["Hallucination Count", String(summary.hallucinations)],
      ],
    ),
    "",
    "`Passed` counts the replies a merchant could send as they are. `Send Ready %` is `Passed` divided by `Total Questions`. A reply that could not be graded counts as failed.",
    "",
    "## Most Common Failure Reasons",
    "",
  );

  if (summary.failureReasons.length === 0) {
    lines.push("No reply failed.", "");
  } else {
    const top = summary.failureReasons.slice(0, 3);
    lines.push(
      ...table(
        ["Reason", "Failures", "Share of failures"],
        top.map((item) => [item.label, String(item.count), `${item.shareOfFailures}%`]),
      ),
      "",
    );
    if (summary.failureReasons.length > top.length) {
      lines.push(
        "All failure reasons:",
        "",
        ...table(
          ["Reason", "Failures", "Share of failures"],
          summary.failureReasons.map((item) => [
            item.label,
            String(item.count),
            `${item.shareOfFailures}%`,
          ]),
        ),
        "",
      );
    }
  }

  const definition = run.flag.definition;
  lines.push(
    "## Flag gate",
    "",
    ...table(
      ["Check", "Result"],
      [
        [
          `\`${run.flag.key}\` for the development store \`${run.store_id}\``,
          `${onOff(run.flag.enabled_for_store)} (\`${run.flag.store_reason}\`)`,
        ],
        [
          `\`${run.flag.key}\` for \`${run.flag.canary_store_id}\`, which is not the development store`,
          `${onOff(run.flag.enabled_for_canary)} (\`${run.flag.canary_reason}\`)`,
        ],
        [
          "Flag definition read from PostHog",
          definition
            ? `id ${definition.id}, version ${definition.version ?? "unknown"}, ${definition.active ? "active" : "inactive"}`
            : "not read (POSTHOG_API_KEY is not set or cannot read the flag)",
        ],
      ],
    ),
    "",
    "The drafter is called only after PostHog answers that the flag is enabled for the development store, and the flag is checked again before every question. A failed check, a missing key or an unreachable PostHog all mean the drafter does not run.",
    "",
    "## How the replies were produced",
    "",
    ...table(
      ["Source", "Replies", "Passed", "Failed"],
      summary.bySource.map((item) => [
        item.label,
        String(item.total),
        String(item.passed),
        String(item.failed),
      ]),
    ),
    "",
    "## Results by question category",
    "",
    ...table(
      ["Category", "Questions", "Passed", "Failed", "Send ready"],
      summary.byCategory.map((item) => [
        item.category,
        String(item.total),
        String(item.passed),
        String(item.failed),
        `${item.sendReadyPct}%`,
      ]),
    ),
    "",
    "## Evaluation",
    "",
    `- Drafter model: \`${run.drafter_model}\``,
    `- Judge model: ${run.judge.model ? `\`${run.judge.model}\`` : "not recorded"}`,
    `- Replies per judge call: ${run.judge.batch_size}`,
    `- Judge reasoning cap: ${run.judge.reasoning_tokens > 0 ? `${run.judge.reasoning_tokens} tokens` : "none"}`,
    `- Criteria passed: ${summary.criteria.map((item) => `${item.label} ${item.pass} of ${summary.totalQuestions}`).join(", ")}`,
    `- Replies that could not be graded: ${summary.ungraded}`,
    "",
    "## PostHog events",
    "",
  );

  const byEvent = [...run.posthog.by_event].sort((a, b) => {
    const order = Object.values(PILOT_EVENTS) as string[];
    const left = order.indexOf(a.event);
    const right = order.indexOf(b.event);
    return (left === -1 ? order.length : left) - (right === -1 ? order.length : right);
  });
  if (byEvent.length === 0) {
    lines.push("No event was sent.", "");
  } else {
    lines.push(
      ...table(
        ["Event", "Sent", "Stored by PostHog"],
        byEvent.map((item) => [item.event, String(item.sent), String(item.delivered)]),
      ),
      "",
    );
  }
  if (run.posthog.events_delivered < run.posthog.events_sent) {
    const first = run.posthog.failed[0];
    lines.push(
      `${run.posthog.events_sent - run.posthog.events_delivered} of ${run.posthog.events_sent} events were not stored${first ? `; the first failure was \`${first.event}\` (${first.detail ?? "no detail"})` : ""}. The event log in \`logs/pilot-events.json\` is the record of the run either way.`,
      "",
    );
  }

  lines.push(
    "## Stage 4 inputs",
    "",
    `- Stage 2 bar: at least ${summary.passBar * 100}% send-ready (${summary.passBarCount} of ${summary.totalQuestions}) and no made-up facts.`,
    `- This run: ${summary.sendReadyPct}% send-ready (${summary.passed} of ${summary.totalQuestions}) and ${summary.hallucinations} made-up ${summary.hallucinations === 1 ? "fact" : "facts"}. Send-ready bar: ${summary.meetsSendReadyBar ? "met" : "not met"}. Made-up facts: ${summary.meetsHallucinationBar ? "met" : "not met"}.`,
    "- The pilot replays one inbox log from one store. It does not measure live shopper traffic, merchant edits or reply latency for real shoppers.",
    "",
    "## Limitations",
    "",
    "- One judge model, one pass, no human calibration. The verdicts are the judge's reading of the rubric; a different judge or a human reviewer would disagree on some borderline replies, above all on whether the page \"contains the answer\" for a question that is only partly answerable.",
    ...(run.judge.batch_size > 1
      ? [
          "- Several replies were judged in one call, because a free judge model allows only 50 requests a day. The judge is told to grade every reply against its own product data and not to compare replies, and a reply the batch answer leaves out is judged on its own.",
        ]
      : []),
    "- The judge is shown the parts of the page the reviewer's `expected_answer_note` names, not the note's text. Those notes come from an older snapshot, so the parts they name often do not hold the answer.",
    "- The drafter's grounding check runs before the judge and replaces a draft with the fixed no-answer reply, so those replies are graded as that reply, not as what the model first wrote.",
    "",
    "## Reproduce",
    "",
    "```bash",
    "npm install",
    `PILOT_STORE_ID=${run.store_id} \\`,
    "POSTHOG_PROJECT_KEY=<project token> \\",
    "OPENROUTER_API_KEY=<key> \\",
    ...(run.judge.model ? [`JUDGE_MODEL=${run.judge.model} \\`] : []),
    ...(run.judge.batch_size > 1 ? [`STAGE2_JUDGE_BATCH_SIZE=${run.judge.batch_size} \\`] : []),
    ...(run.judge.reasoning_tokens > 0
      ? [`STAGE2_JUDGE_REASONING_TOKENS=${run.judge.reasoning_tokens} \\`]
      : []),
    "npm run pilot",
    "```",
    "",
    "The `Reply drafter pilot` workflow in `.github/workflows/pilot.yml` runs the same command on a GitHub runner.",
    "",
  );

  return lines.join("\n");
}
