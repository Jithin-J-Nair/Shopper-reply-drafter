import { describe, expect, it } from "vitest";
import { runPreflight } from "@/lib/guardrails/preflight";
import { getProduct } from "@/tests/helpers";

async function decide(productId: string, question: string, enabled = true) {
  const product = await getProduct(productId);
  return runPreflight(question, product, { enabled });
}

describe("runPreflight: topics the catalog cannot answer", () => {
  it("refuses shipping questions", async () => {
    const decision = await decide("DSP-001", "do you ship to canada?");
    expect(decision.triggered).toBe(true);
    expect(decision.topicId).toBe("shipping");
    expect(decision.trigger).toBe("ship");
  });

  it("refuses returns and refund questions", async () => {
    expect((await decide("DSP-001", "what is your return policy?")).topicId).toBe("returns");
    expect((await decide("DSP-001", "can I get a refund if it arrives cracked?")).topicId).toBe(
      "returns",
    );
  });

  it("refuses stock questions", async () => {
    expect((await decide("DSP-001", "is it back in stock yet?")).topicId).toBe("stock");
  });

  it("refuses certification and lifestyle claims", async () => {
    expect((await decide("DSP-001", "is it vegan?")).topicId).toBe("certification");
    expect((await decide("DSP-001", "is it cruelty-free and organic?")).topicId).toBe(
      "certification",
    );
  });

  it("refuses pregnancy questions", async () => {
    expect((await decide("DSP-014", "is it safe to use during pregnancy?")).topicId).toBe(
      "pregnancy",
    );
  });

  it("refuses shelf-life questions", async () => {
    expect((await decide("DSP-001", "how long does it last once opened?")).topicId).toBe(
      "shelf_life",
    );
  });

  it("refuses country-of-origin questions whatever the record says", async () => {
    expect((await decide("DSP-021", "where is it made?")).topicId).toBe("origin");
  });
});

describe("runPreflight: questions the record can answer", () => {
  it("passes a cross-contact question when the record has a facility statement", async () => {
    const decision = await decide("DSP-021", "is it made in a facility that handles tree nuts?");
    expect(decision.triggered).toBe(false);
  });

  it("refuses the same question when the record is silent", async () => {
    const decision = await decide("DSP-001", "is it made in a facility that handles tree nuts?");
    expect(decision.triggered).toBe(true);
    expect(decision.topicId).toBe("facility");
  });

  it("passes a children question when the record mentions babies", async () => {
    const decision = await decide("DSP-003", "is this ok for babies?");
    expect(decision.triggered).toBe(false);
  });

  it("refuses a children question when the record says nothing about them", async () => {
    const decision = await decide("DSP-014", "can I use this on my 2 year old?");
    expect(decision.triggered).toBe(true);
    expect(decision.topicId).toBe("children");
  });

  it("ignores a topic word that is only context", async () => {
    const decision = await decide(
      "DSP-036",
      "does it have vit e tocopherol in it? my dermatologist said to look for vitamin E",
    );
    expect(decision.triggered).toBe(false);
  });

  it("ignores a self-description in a sentence that asks nothing", async () => {
    const decision = await decide(
      "DSP-022",
      "is beeswax in this? I'm vegan so I need to know before I order",
    );
    expect(decision.triggered).toBe(false);
  });

  it("still refuses when the topic is part of the question", async () => {
    const decision = await decide("DSP-022", "is beeswax in this and is it vegan?");
    expect(decision.triggered).toBe(true);
    expect(decision.topicId).toBe("certification");
  });

  it("passes ordinary ingredient, usage and price questions", async () => {
    expect((await decide("DSP-001", "does it contain beeswax?")).triggered).toBe(false);
    expect((await decide("DSP-001", "how often should I use it?")).triggered).toBe(false);
    expect((await decide("DSP-009", "how much is the 50ml one?")).triggered).toBe(false);
  });
});

describe("runPreflight: configuration", () => {
  it("can be switched off", async () => {
    const decision = await decide("DSP-001", "do you ship to canada?", false);
    expect(decision.enabled).toBe(false);
    expect(decision.triggered).toBe(false);
  });
});
