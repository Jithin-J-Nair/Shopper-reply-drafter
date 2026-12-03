import type { EvidenceItem } from "@/types/draft";

/** The catalog fields retrieval selected, with the reason for each. */
export function EvidenceList({ evidence }: { evidence: EvidenceItem[] }) {
  if (evidence.length === 0) return null;

  return (
    <section
      aria-labelledby="evidence-heading"
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
    >
      <h3 id="evidence-heading" className="text-sm font-semibold text-slate-900">
        Product information retrieved for this question
      </h3>
      <ul className="mt-3 divide-y divide-slate-100">
        {evidence.map((item) => (
          <li key={item.field} className="py-3 first:pt-0 last:pb-0">
            <p className="text-sm font-medium text-slate-900">{item.label}</p>
            <p className="mt-0.5 text-xs leading-5 text-slate-600">{item.reason}</p>
            <p className="mt-1.5 rounded-md bg-slate-50 px-3 py-2 text-xs leading-5 text-slate-700">
              {item.excerpt}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
