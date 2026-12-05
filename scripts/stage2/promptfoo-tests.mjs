// promptfoo test cases: the 120 inbox questions.
//
// Built from data/inbox/shopper-questions.csv at run time, so the evaluation
// always uses the current snapshot.
import { tsImport } from "tsx/esm/api";

const { loadLocalEnv } = await tsImport("./env.ts", import.meta.url);
loadLocalEnv();
const { loadStage2Cases, toPromptfooTest } = await tsImport("./dataset.ts", import.meta.url);

const cases = await loadStage2Cases();
export default cases.map(toPromptfooTest);
