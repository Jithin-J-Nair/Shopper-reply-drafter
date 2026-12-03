import { PROMPT_APPENDIX, SYSTEM_PROMPT_TEMPLATE } from "@/lib/prompt/template";
import { serializeProductRecord } from "@/lib/catalog/product-format";
import { formatEvidenceNotes } from "@/lib/retrieval/evidence";
import type { EvidenceItem } from "@/types/draft";
import type { Product } from "@/types/product";

/**
 * Renders the prompt template.
 *
 * A replacer function is used so that `$` in product data or questions is
 * never interpreted as a replacement pattern.
 */
export function renderPrompt(
  template: string,
  variables: { productData: string; question: string },
): string {
  return template.replace(
    /\{(productData|question)\}/g,
    (_match, key: "productData" | "question") => variables[key],
  );
}

const DATA_MARKER = "Product Information:";

export interface DraftPromptInput {
  product: Product;
  question: string;
  evidence: readonly EvidenceItem[];
  /** Append the optional handling notes to the instructions. Defaults to true. */
  includeAppendix?: boolean;
}

export interface DraftPrompt {
  /** The instructions, sent as the system message. */
  system: string;
  /** Product information, shopper question and the "Draft Reply:" cue. */
  user: string;
  /** The value substituted into `{productData}`. */
  productData: string;
  includesAppendix: boolean;
}

/**
 * Builds the messages for one draft.
 *
 * The rendered text is exactly the template with its placeholders filled. It
 * is then split at "Product Information:" so the instructions travel as the
 * system message and the data as the user message.
 */
export function buildDraftPrompt({
  product,
  question,
  evidence,
  includeAppendix = true,
}: DraftPromptInput): DraftPrompt {
  const productData = [serializeProductRecord(product), formatEvidenceNotes(evidence)]
    .filter((block) => block.length > 0)
    .join("\n\n");

  const rendered = renderPrompt(SYSTEM_PROMPT_TEMPLATE, { productData, question });
  const markerIndex = rendered.indexOf(DATA_MARKER);
  if (markerIndex === -1) {
    throw new Error(`The prompt template is missing the "${DATA_MARKER}" section.`);
  }

  const instructions = rendered.slice(0, markerIndex).trimEnd();
  const user = rendered.slice(markerIndex);
  const system = includeAppendix ? `${instructions}\n\n${PROMPT_APPENDIX}` : instructions;

  return { system, user, productData, includesAppendix: includeAppendix };
}
