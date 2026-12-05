import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { findSecrets, redactSecrets, redactValue } from "@/lib/secrets";

/**
 * The brief's rule: secrets live only in environment variables, `.env.local`
 * is ignored by Git, and no key is in a repository file or in a log.
 */

const ROOT = process.cwd();

function git(args: string[]): string | null {
  try {
    return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  } catch {
    return null;
  }
}

const gitAvailable = git(["ls-files"]) !== null;

function trackedFiles(): string[] {
  const output = git(["ls-files", "-z"]) ?? "";
  return output.split("\0").filter(Boolean);
}

describe("redactSecrets", () => {
  it("removes the values it is given and the shapes of known keys", () => {
    const text = [
      "known-value-1",
      "sk-or-v1-abcdefghijklmnopqrstuvwxyz012345",
      "phc_abcdefghijklmnopqrstuvwxyz",
      "phx_abcdefghijklmnopqrstuvwxyz",
      "phs_abcdefghijklmnopqrstuvwxyz",
      "Authorization: Bearer abcdefghijklmnopqrstuvwxyz.0123456789",
    ].join(" | ");
    expect(findSecrets(text)).toHaveLength(5);
    const redacted = redactSecrets(text, ["known-value-1"]);
    expect(redacted).toBe(
      [
        "[redacted]",
        "[redacted]",
        "[redacted]",
        "[redacted]",
        "[redacted]",
        "Authorization: [redacted]",
      ].join(" | "),
    );
    expect(findSecrets(redacted)).toEqual([]);
  });

  it("leaves ordinary text and short placeholders alone", () => {
    const text = "Add your PostHog project token (phc_...) and personal API key (phx_...) to .env.local.";
    expect(findSecrets(text)).toEqual([]);
    expect(redactSecrets(text)).toBe(text);
    expect(redactSecrets("token=abc", ["abc"])).toBe("token=abc");
  });

  it("walks objects and arrays", () => {
    const value = {
      note: "sk-or-v1-abcdefghijklmnopqrstuvwxyz012345",
      nested: { list: ["phc_abcdefghijklmnopqrstuvwxyz", 7, null, true] },
    };
    expect(redactValue(value)).toEqual({
      note: "[redacted]",
      nested: { list: ["[redacted]", 7, null, true] },
    });
  });
});

describe("the repository", () => {
  it("documents the three keys in .env.example with empty values", () => {
    const example = readFileSync(path.join(ROOT, ".env.example"), "utf8");
    for (const name of ["OPENROUTER_API_KEY", "POSTHOG_API_KEY", "POSTHOG_PROJECT_KEY"]) {
      expect(example).toMatch(new RegExp(`^${name}=$`, "m"));
    }
  });

  it.skipIf(!gitAvailable)("ignores .env.local", () => {
    const ignored = git(["check-ignore", "-q", ".env.local"]);
    // `git check-ignore -q` exits 0 when the path is ignored and 1 when it is not.
    expect(ignored).not.toBeNull();
  });

  it.skipIf(!gitAvailable)("has no key in any tracked file", () => {
    const offenders: string[] = [];
    for (const file of trackedFiles()) {
      const absolute = path.join(ROOT, file);
      if (!existsSync(absolute)) continue;
      if (statSync(absolute).size > 8 * 1024 * 1024) continue;
      let text: string;
      try {
        text = readFileSync(absolute, "utf8");
      } catch {
        continue;
      }
      if (text.includes("\0")) continue;
      if (findSecrets(text).length > 0) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });

  it.skipIf(!gitAvailable)("does not track .env.local", () => {
    expect(trackedFiles()).not.toContain(".env.local");
  });

  it("has no key in the pilot log", () => {
    const log = path.join(ROOT, "logs", "pilot-events.json");
    if (!existsSync(log)) return;
    expect(findSecrets(readFileSync(log, "utf8"))).toEqual([]);
  });
});
