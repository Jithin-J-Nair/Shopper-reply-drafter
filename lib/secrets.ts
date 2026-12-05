/**
 * Secret redaction for anything that leaves the process as text: the pilot
 * event log, the summary report, PostHog event properties and error messages.
 *
 * Two layers:
 *
 *   1. the exact values this process knows (the OpenRouter key, the PostHog
 *      project token, the PostHog personal API key), and
 *   2. the shapes those keys have, so a key that reaches a message from
 *      somewhere else is still removed.
 */

export const REDACTED = "[redacted]";

/** Key shapes: OpenRouter keys and PostHog project, personal and secret keys. */
const SECRET_PATTERNS: readonly RegExp[] = [
  /sk-or-v1-[A-Za-z0-9_-]{16,}/g,
  /\bph[cxs]_[A-Za-z0-9_-]{16,}/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]{16,}=*/gi,
];

/** The shortest known value that is replaced. Shorter strings are not secrets. */
const MIN_KNOWN_SECRET_LENGTH = 8;

/** Every secret-shaped substring in `text`. */
export function findSecrets(text: string): string[] {
  const found = new Set<string>();
  for (const pattern of SECRET_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      if (match[0]) found.add(match[0]);
    }
  }
  return [...found];
}

/** Replaces every known and every secret-shaped value in `text`. */
export function redactSecrets(text: string, known: readonly string[] = []): string {
  let output = text;
  for (const secret of known) {
    if (secret.length >= MIN_KNOWN_SECRET_LENGTH) output = output.split(secret).join(REDACTED);
  }
  for (const pattern of SECRET_PATTERNS) output = output.replace(pattern, REDACTED);
  return output;
}

/**
 * A copy of `value` with every string inside it redacted. Arrays and plain
 * objects are walked; anything else is returned as it is.
 */
export function redactValue<T>(value: T, known: readonly string[] = []): T {
  if (typeof value === "string") return redactSecrets(value, known) as T;
  if (Array.isArray(value)) {
    return value.map((item: unknown) => redactValue(item, known)) as T;
  }
  if (value !== null && typeof value === "object") {
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      output[key] = redactValue(item, known);
    }
    return output as T;
  }
  return value;
}
