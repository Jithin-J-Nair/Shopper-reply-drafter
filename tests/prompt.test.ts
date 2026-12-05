import { describe, expect, it } from "vitest";
import { buildDraftPrompt, renderPrompt } from "@/lib/prompt/build-prompt";
import {
  PROMPT_APPENDIX,
  SYSTEM_PROMPT_TEMPLATE,
  UNANSWERABLE_DEFERRAL,
  UNANSWERABLE_OPENING,
  UNANSWERABLE_REPLY,
} from "@/lib/prompt/template";
import { serializeProductRecord } from "@/lib/catalog/product-format";
import { retrieveEvidence } from "@/lib/retrieval/evidence";
import { getIndex, getProduct, makeProduct } from "@/tests/helpers";

/** The sentence for an unavailable answer in the project brief. */
const BRIEF_REFUSAL = "I can't find that information in the product details provided.";

/** The template from the project brief, written out independently. */
const BRIEF_TEMPLATE = `You are a Shopify Inbox assistant helping merchants answer shopper questions.

You must ONLY use information contained in the provided product data.

Rules:

1. Never invent facts.

2. Never assume information.

3. Never use outside knowledge.

4. If information is unavailable respond exactly:

'I can't find that information in the product details provided.'

5. Keep replies concise and professional.

6. Prioritize factual accuracy over completeness.

Product Information:

{productData}

Shopper Question:

{question}

Draft Reply:`;

describe("the prompt template", () => {
  it("is the brief's template with the deferring reply in rule 4", () => {
    expect(SYSTEM_PROMPT_TEMPLATE).toBe(
      BRIEF_TEMPLATE.replace(`'${BRIEF_REFUSAL}'`, `'${UNANSWERABLE_REPLY}'`),
    );
  });

  it("keeps the fixed reply literal inside the template", () => {
    expect(SYSTEM_PROMPT_TEMPLATE).toContain(`'${UNANSWERABLE_REPLY}'`);
    expect(UNANSWERABLE_REPLY).toBe(
      "I can't find that information in the product details provided. The merchant will check and get back to you.",
    );
    expect(UNANSWERABLE_REPLY).toBe(`${UNANSWERABLE_OPENING} ${UNANSWERABLE_DEFERRAL}`);
  });
});

describe("renderPrompt", () => {
  it("fills both placeholders", () => {
    const rendered = renderPrompt(SYSTEM_PROMPT_TEMPLATE, {
      productData: "Title: Test",
      question: "Is it vegan?",
    });
    expect(rendered).toContain("Title: Test");
    expect(rendered).toContain("Is it vegan?");
    expect(rendered).not.toContain("{productData}");
    expect(rendered).not.toContain("{question}");
  });

  it("does not treat $ in data as a replacement pattern", () => {
    const rendered = renderPrompt(SYSTEM_PROMPT_TEMPLATE, {
      productData: "Price: $& $1",
      question: "$`",
    });
    expect(rendered).toContain("Price: $& $1");
    expect(rendered).toContain("Shopper Question:\n\n$`");
  });
});

describe("serializeProductRecord", () => {
  it("includes every catalog field and marks an empty allergen statement", () => {
    const record = serializeProductRecord(makeProduct());
    expect(record).toContain("Title: Test Balm");
    expect(record).toContain("Product ID: TST-001");
    expect(record).toContain("Allergen statement: Not provided");
    expect(record).toContain("Price: 10.00 (the data gives no currency unit)");
    expect(record).not.toMatch(/[$€£¥]/);
  });
});

describe("buildDraftPrompt", () => {
  it("splits the rendered template into instructions and data", async () => {
    const [index, product] = await Promise.all([getIndex(), getProduct("DSP-022")]);
    const question = "does it contain beeswax?";
    const { evidence } = retrieveEvidence(product, question, index);
    const prompt = buildDraftPrompt({ product, question, evidence });

    expect(prompt.system.startsWith("You are a Shopify Inbox assistant")).toBe(true);
    expect(prompt.system).not.toContain("Product Information:");
    expect(prompt.system).not.toContain(product.ingredientList);
    expect(prompt.user.startsWith("Product Information:")).toBe(true);
    expect(prompt.user).toContain(product.ingredientList);
    expect(prompt.user).toContain(`Shopper Question:\n\n${question}`);
    expect(prompt.user.trimEnd().endsWith("Draft Reply:")).toBe(true);
  });

  it("adds the handling notes only when asked", async () => {
    const [index, product] = await Promise.all([getIndex(), getProduct("DSP-022")]);
    const question = "does it contain beeswax?";
    const { evidence } = retrieveEvidence(product, question, index);

    const withNotes = buildDraftPrompt({ product, question, evidence, includeAppendix: true });
    const withoutNotes = buildDraftPrompt({ product, question, evidence, includeAppendix: false });

    expect(withNotes.system).toContain(PROMPT_APPENDIX);
    expect(withNotes.includesAppendix).toBe(true);
    expect(withoutNotes.system).not.toContain(PROMPT_APPENDIX);
    expect(withoutNotes.includesAppendix).toBe(false);
    expect(withoutNotes.system).toBe(
      SYSTEM_PROMPT_TEMPLATE.slice(0, SYSTEM_PROMPT_TEMPLATE.indexOf("Product Information:")).trimEnd(),
    );
  });

  it("puts the retrieval notes inside the product data", async () => {
    const [index, product] = await Promise.all([getIndex(), getProduct("DSP-022")]);
    const question = "does it contain beeswax?";
    const { evidence } = retrieveEvidence(product, question, index);
    const prompt = buildDraftPrompt({ product, question, evidence });
    expect(prompt.productData).toContain("Relevant to the shopper's question");
    expect(prompt.productData).toContain('"beeswax" does not appear in the ingredient list');
  });
});
