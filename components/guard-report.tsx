import type { GroundingDecision, PreflightDecision, ProductMismatch } from "@/types/draft";

const GROUNDING_REASONS: Record<string, string> = {
  abstention_phrase: "The draft used wording that states information is unavailable.",
  soft_refusal: "The draft hedged instead of giving the exact fallback sentence.",
  unsupported_claim: "The draft made a claim the product record does not contain.",
  absence_claim:
    "The draft said something is not in the product. The record only shows what is listed, so the draft must say it is not listed.",
  unsupported_term: "The draft used a word the product record does not contain.",
  unsupported_free_from: "The draft said the product is free of something the record does not state.",
  unsupported_currency: "The draft added a currency unit the data does not provide.",
};

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap gap-x-2 text-sm">
      <dt className="font-medium text-slate-700">{label}</dt>
      <dd className="text-slate-600">{value}</dd>
    </div>
  );
}

/** What the deterministic guardrails decided and why. */
export function GuardReport({
  preflight,
  grounding,
  mismatch,
}: {
  preflight: PreflightDecision;
  grounding: GroundingDecision | null;
  mismatch: ProductMismatch | null;
}) {
  return (
    <section
      aria-labelledby="guard-heading"
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
    >
      <h3 id="guard-heading" className="text-sm font-semibold text-slate-900">
        Guardrails
      </h3>

      {mismatch ? (
        <div className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">
          <p className="font-medium">Check the product selection</p>
          <p className="mt-0.5">{mismatch.detail}</p>
        </div>
      ) : null}

      <dl className="mt-3 space-y-2">
        <Row
          label="Pre-flight check"
          value={
            !preflight.enabled
              ? "Off"
              : preflight.triggered
                ? `Refused without a model call: ${preflight.topicLabel ?? preflight.topicId} ("${preflight.trigger}"). ${preflight.detail ?? ""}`
                : "Passed"
          }
        />
        <Row
          label="Grounding check"
          value={
            !grounding
              ? "Not run (no model draft)"
              : !grounding.enabled
                ? "Off"
                : grounding.passed
                  ? "Passed"
                  : `Failed: ${GROUNDING_REASONS[grounding.reason ?? ""] ?? grounding.reason} The draft was replaced with the fallback sentence.`
          }
        />
        {grounding && grounding.enabled && !grounding.passed && grounding.flaggedTerms.length > 0 ? (
          <Row label="Flagged wording" value={grounding.flaggedTerms.join(", ")} />
        ) : null}
        {grounding && grounding.supportingFields.length > 0 ? (
          <Row label="Record fields quoted" value={grounding.supportingFields.join(", ")} />
        ) : null}
      </dl>
    </section>
  );
}
