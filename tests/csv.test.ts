import { describe, expect, it } from "vitest";
import { CsvParseError, parseCsv, parseCsvRecords } from "@/lib/csv";

describe("parseCsv", () => {
  it("keeps commas inside quoted fields", () => {
    const grid = parseCsv('id,ingredients\n1,"Aqua, Glycerin, Tocopherol"\n');
    expect(grid).toEqual([
      ["id", "ingredients"],
      ["1", "Aqua, Glycerin, Tocopherol"],
    ]);
  });

  it("unescapes doubled quotes", () => {
    expect(parseCsv('a\n"say ""hi"""\n')).toEqual([["a"], ['say "hi"']]);
  });

  it("handles CRLF, a BOM and a missing trailing newline", () => {
    expect(parseCsv("\uFEFFa,b\r\n1,2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("keeps newlines inside quoted fields", () => {
    expect(parseCsv('a,b\n1,"line one\nline two"\n')).toEqual([
      ["a", "b"],
      ["1", "line one\nline two"],
    ]);
  });

  it("rejects an unterminated quote", () => {
    expect(() => parseCsv('a\n"open')).toThrow(CsvParseError);
  });
});

describe("parseCsvRecords", () => {
  it("returns header and row objects", () => {
    const { header, rows } = parseCsvRecords("a,b\n1,2\n");
    expect(header).toEqual(["a", "b"]);
    expect(rows).toEqual([{ a: "1", b: "2" }]);
  });

  it("rejects a row whose width differs from the header", () => {
    expect(() => parseCsvRecords("a,b\n1,2,3\n")).toThrow(/Row 2 has 3 fields/);
  });
});
