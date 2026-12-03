"use client";

import { useState } from "react";

/** The shopper message and the draft reply, side by side with the product. */
export function DraftPanel({
  question,
  draft,
  fallbackNote,
}: {
  question: string;
  draft: string | null;
  fallbackNote: string | null;
}) {
  const [copied, setCopied] = useState(false);

  async function copyDraft() {
    if (!draft) return;
    try {
      await navigator.clipboard.writeText(draft);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section
        aria-labelledby="shopper-message-heading"
        className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
      >
        <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
          Shopper message
        </p>
        <h3 id="shopper-message-heading" className="sr-only">
          Shopper message
        </h3>
        <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-800">{question}</p>
      </section>

      <section
        aria-labelledby="draft-reply-heading"
        className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Draft reply
            </p>
            <h3 id="draft-reply-heading" className="sr-only">
              Draft reply
            </h3>
          </div>
          <button
            type="button"
            onClick={copyDraft}
            disabled={!draft}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
        {draft ? (
          <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-900">{draft}</p>
        ) : (
          <p className="mt-2 text-sm text-slate-500">No draft was produced.</p>
        )}
        {fallbackNote ? (
          <p className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">
            {fallbackNote}
          </p>
        ) : null}
      </section>
    </div>
  );
}
