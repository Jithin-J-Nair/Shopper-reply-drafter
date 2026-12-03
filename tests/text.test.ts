import { describe, expect, it } from "vitest";
import {
  cleanDraft,
  extractNumbers,
  normalizeForMatch,
  sanitizeUserText,
  singularize,
  splitSentences,
  tokenFormSet,
  tokenize,
} from "@/lib/text";

describe("normalizeForMatch", () => {
  it("lowercases, collapses whitespace and drops punctuation", () => {
    expect(normalizeForMatch("  I'm   VEGAN!!  ")).toBe("i'm vegan");
    expect(normalizeForMatch("Tocopherol (Vitamin E)")).toBe("tocopherol vitamin e");
  });
});

describe("tokenize", () => {
  it("keeps decimals and contractions together", () => {
    expect(tokenize("4.5 g can't be 18.00")).toEqual(["4.5", "g", "can't", "be", "18.00"]);
  });

  it("splits hyphenated words", () => {
    expect(tokenize("fragrance-free")).toEqual(["fragrance", "free"]);
  });
});

describe("singularize", () => {
  it("handles the plural forms used in the catalog", () => {
    expect(singularize("oils")).toBe("oil");
    expect(singularize("berries")).toBe("berry");
    expect(singularize("boxes")).toBe("box");
    expect(singularize("glass")).toBe("glass");
    expect(singularize("us")).toBe("us");
  });
});

describe("tokenFormSet", () => {
  it("accepts singular and possessive forms as the same word", () => {
    const forms = tokenFormSet("shopper's oils");
    expect(forms.has("shopper")).toBe(true);
    expect(forms.has("oil")).toBe(true);
  });
});

describe("splitSentences", () => {
  it("splits on sentence punctuation", () => {
    expect(splitSentences("Hi. Is it vegan? Thanks!")).toEqual([
      "Hi.",
      "Is it vegan?",
      "Thanks!",
    ]);
  });

  it("does not split decimals", () => {
    expect(splitSentences("It costs 18.00 today.")).toEqual(["It costs 18.00 today."]);
  });
});

describe("extractNumbers", () => {
  it("returns the number and the integer part of decimals", () => {
    const numbers = extractNumbers("18.00 and 4.5");
    expect([...numbers].sort()).toEqual(["18", "18.00", "4", "4.5"]);
  });
});

describe("cleanDraft", () => {
  it("removes a Draft Reply prefix and wrapping quotes", () => {
    expect(cleanDraft('Draft Reply: "Yes, beeswax is listed."')).toBe("Yes, beeswax is listed.");
  });
});

describe("sanitizeUserText", () => {
  it("removes control characters and trims", () => {
    expect(sanitizeUserText("  hi\u0000 there\n")).toBe("hi there");
  });
});
