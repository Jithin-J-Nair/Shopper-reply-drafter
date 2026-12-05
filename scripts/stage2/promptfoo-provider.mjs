// promptfoo provider: the Stage 1 drafter.
//
// The TypeScript modules are loaded through tsx so the drafter can be called
// in process, with the same catalog loader and guards the app uses.
import { tsImport } from "tsx/esm/api";

const { loadLocalEnv } = await tsImport("./env.ts", import.meta.url);
loadLocalEnv();
const { loadStage2Cases } = await tsImport("./dataset.ts", import.meta.url);
const { getDraftOutcome } = await tsImport("./drafter.ts", import.meta.url);

export default class DrafterProvider {
  id() {
    return "shopper-reply-drafter";
  }

  async callApi(_prompt, context) {
    const vars = context?.vars ?? {};
    const questionId = String(vars.question_id ?? "");
    const testCase = (await loadStage2Cases()).find((item) => item.questionId === questionId);
    if (!testCase) return { error: `Unknown question_id: ${questionId || "(missing)"}` };

    try {
      const outcome = await getDraftOutcome(testCase);
      if (outcome.error || outcome.draft === null) {
        return { error: outcome.error ?? "The drafter returned no reply." };
      }
      // The assertion reads `metadata` to see which part of the drafter
      // produced the reply.
      return { output: outcome.draft, metadata: outcome };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }
}
