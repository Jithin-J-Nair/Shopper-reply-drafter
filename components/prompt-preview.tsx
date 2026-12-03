/** The exact messages sent to the model, for auditing. */
export function PromptPreview({
  system,
  user,
  includesAppendix,
}: {
  system: string;
  user: string;
  includesAppendix: boolean;
}) {
  return (
    <details className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
      <summary className="cursor-pointer text-sm font-semibold text-slate-900">
        Prompt sent to the model
        {includesAppendix ? " (template plus handling notes)" : " (template only)"}
      </summary>
      <div className="mt-4 space-y-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            System message
          </p>
          <pre className="mt-1 max-h-72 overflow-auto rounded-md bg-slate-900 p-3 text-xs leading-5 whitespace-pre-wrap text-slate-100">
            {system}
          </pre>
        </div>
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            User message
          </p>
          <pre className="mt-1 max-h-72 overflow-auto rounded-md bg-slate-900 p-3 text-xs leading-5 whitespace-pre-wrap text-slate-100">
            {user}
          </pre>
        </div>
      </div>
    </details>
  );
}
