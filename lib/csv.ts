/**
 * Minimal RFC 4180 CSV reader.
 *
 * The attached files use LF line endings, quoted fields with embedded commas
 * and doubled quotes, no BOM and (for the catalog) no trailing newline. The
 * parser handles all of that plus CRLF and a UTF-8 BOM.
 */

export class CsvParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CsvParseError";
  }
}

export interface CsvRecords {
  header: string[];
  rows: Record<string, string>[];
}

/** Returns the raw grid, including the header row. Blank lines are dropped. */
export function parseCsv(input: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;

  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let index = 0;

  while (index < text.length) {
    const char = text[index];

    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 2;
          continue;
        }
        inQuotes = false;
        index += 1;
        continue;
      }
      field += char;
      index += 1;
      continue;
    }

    if (char === '"') {
      if (field.length > 0) {
        throw new CsvParseError(
          `Unexpected quote at character ${index + 1}: quotes may only open a field.`,
        );
      }
      inQuotes = true;
      index += 1;
      continue;
    }

    if (char === ",") {
      row.push(field);
      field = "";
      index += 1;
      continue;
    }

    if (char === "\r" || char === "\n") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      index += 1;
      continue;
    }

    field += char;
    index += 1;
  }

  if (inQuotes) {
    throw new CsvParseError("Unterminated quoted field: the file ends inside a quote.");
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((candidate) => candidate.some((cell) => cell.trim() !== ""));
}

/** Parses CSV text into header + row objects and validates the row width. */
export function parseCsvRecords(input: string): CsvRecords {
  const grid = parseCsv(input);
  const header = grid[0];
  if (!header || header.length === 0) {
    throw new CsvParseError("The CSV file has no header row.");
  }

  const columns = header.map((column) => column.trim());
  const rows = grid.slice(1).map((cells, rowIndex) => {
    if (cells.length !== columns.length) {
      throw new CsvParseError(
        `Row ${rowIndex + 2} has ${cells.length} fields but the header has ${columns.length}.`,
      );
    }
    const record: Record<string, string> = {};
    columns.forEach((column, columnIndex) => {
      record[column] = cells[columnIndex] ?? "";
    });
    return record;
  });

  return { header: columns, rows };
}
