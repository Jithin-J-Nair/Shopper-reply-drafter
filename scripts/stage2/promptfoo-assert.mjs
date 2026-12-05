// promptfoo assertion: the Stage 2 judge.
//
// Receives the drafted reply as `output` and the drafter's record of how it was
// produced as `context.metadata`, and returns promptfoo's grading result.
import { tsImport } from "tsx/esm/api";

const { loadLocalEnv } = await tsImport("./env.ts", import.meta.url);
loadLocalEnv();
const { gradeOutcome } = await tsImport("./grade.ts", import.meta.url);

export default async function sendReady(_output, context) {
  const outcome = context?.metadata;
  if (!outcome || typeof outcome !== "object" || typeof outcome.question_id !== "string") {
    return {
      pass: false,
      score: 0,
      reason: "The provider returned no draft metadata, so the reply was not graded.",
      namedScores: { judge_error: 1 },
    };
  }
  return gradeOutcome(outcome);
}
