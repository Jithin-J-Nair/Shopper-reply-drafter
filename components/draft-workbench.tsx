"use client";

import { useMemo, useState } from "react";
import { DraftPanel } from "@/components/draft-panel";
import { EvidenceList } from "@/components/evidence-list";
import { GuardReport } from "@/components/guard-report";
import { ProductCard } from "@/components/product-card";
import { PromptPreview } from "@/components/prompt-preview";
import { StatusBadge } from "@/components/status-badge";
import { CATEGORY_LABELS, type ProductOption, type SampleQuestion } from "@/components/view-model";
import type { DraftResponse } from "@/types/draft";

const MAX_QUESTION_LENGTH = 2000;

type Phase = "idle" | "loading" | "done";

function fallbackNote(response: DraftResponse): string | null {
  if (response.status === "unanswerable") {
    if (response.guard.preflight.triggered) {
      return "The catalog has nothing on this topic, so the draft is the exact fallback sentence. No model call was made.";
    }
    if (response.guard.grounding?.reason === "abstention_phrase") {
      return "The model found no answer in the product details, so the draft is the exact fallback sentence.";
    }
    return "The draft did not pass the grounding check, so it was replaced with the exact fallback sentence.";
  }
  if (response.status === "dry_run") {
    return response.guard.preflight.triggered
      ? "Dry run: the pre-flight check refused this question, so a live run would return the fallback sentence without calling the model."
      : "Dry run: the prompt and the pre-flight check ran. No model call was made.";
  }
  return null;
}

export function DraftWorkbench({
  products,
  samples,
}: {
  products: ProductOption[];
  samples: SampleQuestion[];
}) {
  const [question, setQuestion] = useState("");
  const [productId, setProductId] = useState("");
  const [dryRun, setDryRun] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [response, setResponse] = useState<DraftResponse | null>(null);
  const [networkError, setNetworkError] = useState<string | null>(null);

  const productsByType = useMemo(() => {
    const groups = new Map<string, ProductOption[]>();
    for (const product of products) {
      const group = groups.get(product.productType) ?? [];
      group.push(product);
      groups.set(product.productType, group);
    }
    return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [products]);

  const productTitles = useMemo(
    () => new Map(products.map((product) => [product.productId, product.title])),
    [products],
  );

  async function requestDraft(nextProductId: string) {
    setPhase("loading");
    setNetworkError(null);
    try {
      const result = await fetch("/api/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question,
          productId: nextProductId || undefined,
          dryRun,
        }),
      });
      const payload: unknown = await result.json();
      if (typeof payload !== "object" || payload === null || !("status" in payload)) {
        throw new Error("The server returned an unexpected response.");
      }
      setResponse(payload as DraftResponse);
    } catch (error) {
      setResponse(null);
      setNetworkError(error instanceof Error ? error.message : "The request failed.");
    } finally {
      setPhase("done");
    }
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void requestDraft(productId);
  }

  function applySample(sampleId: string) {
    const sample = samples.find((item) => item.questionId === sampleId);
    if (!sample) return;
    setQuestion(sample.questionText);
    setProductId(sample.productId);
  }

  const tooLong = question.length > MAX_QUESTION_LENGTH;
  const canSubmit = question.trim().length > 0 && !tooLong && phase !== "loading";

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          Shopper Reply Drafter
        </h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-600">
          Drafts a reply from the attached Shopify catalog only. If the answer is not in the
          product record, the draft is the fallback sentence.
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-12 lg:items-start">
        <form
          onSubmit={handleSubmit}
          className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-5"
        >
          <div>
            <label htmlFor="question" className="block text-sm font-medium text-slate-900">
              Shopper question
            </label>
            <textarea
              id="question"
              name="question"
              rows={7}
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              placeholder="Paste the shopper's message."
              className="mt-2 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-2xs placeholder:text-slate-400 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20 focus:outline-none"
            />
            <p className={`mt-1 text-xs ${tooLong ? "text-rose-700" : "text-slate-500"}`}>
              {question.length} / {MAX_QUESTION_LENGTH} characters
            </p>
          </div>

          <div className="mt-4">
            <label htmlFor="product" className="block text-sm font-medium text-slate-900">
              Product
            </label>
            <select
              id="product"
              name="product"
              value={productId}
              onChange={(event) => setProductId(event.target.value)}
              className="mt-2 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-2xs focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20 focus:outline-none"
            >
              <option value="">Detect from the question</option>
              {productsByType.map(([type, group]) => (
                <optgroup key={type} label={type}>
                  {group.map((product) => (
                    <option key={product.productId} value={product.productId}>
                      {product.productId} · {product.title}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <p className="mt-1 text-xs text-slate-500">
              Leave this on detect when the shopper names the product.
            </p>
          </div>

          <div className="mt-4">
            <label htmlFor="sample" className="block text-sm font-medium text-slate-900">
              Sample from the inbox log
            </label>
            <select
              id="sample"
              name="sample"
              value=""
              onChange={(event) => applySample(event.target.value)}
              className="mt-2 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-2xs focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20 focus:outline-none"
            >
              <option value="">Choose a question to fill the form</option>
              {samples.map((sample) => (
                <option key={sample.questionId} value={sample.questionId}>
                  {sample.questionId} · {productTitles.get(sample.productId) ?? sample.productId} ·{" "}
                  {CATEGORY_LABELS[sample.category]} · {sample.questionText.slice(0, 70)}
                </option>
              ))}
            </select>
          </div>

          <div className="mt-4 flex items-start gap-2">
            <input
              id="dry-run"
              name="dry-run"
              type="checkbox"
              checked={dryRun}
              onChange={(event) => setDryRun(event.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
            />
            <label htmlFor="dry-run" className="text-sm text-slate-700">
              Dry run
              <span className="block text-xs text-slate-500">
                Build the prompt and run the pre-flight check without calling the model.
              </span>
            </label>
          </div>

          <button
            type="submit"
            disabled={!canSubmit}
            className="mt-5 w-full rounded-md bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white shadow-2xs hover:bg-emerald-800 disabled:cursor-not-allowed disabled:bg-slate-300"
          >
            {phase === "loading" ? "Drafting…" : "Generate draft"}
          </button>
        </form>

        <div className="space-y-4 lg:col-span-7" aria-live="polite">
          {phase === "idle" ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
              <p className="text-sm font-medium text-slate-700">No draft yet</p>
              <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">
                Enter a shopper question and generate a draft. The reply shows the product
                referenced, the shopper message and the draft.
              </p>
            </div>
          ) : null}

          {phase === "loading" ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
              <p className="text-sm text-slate-600">Drafting the reply…</p>
            </div>
          ) : null}

          {phase === "done" && networkError ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-5">
              <p className="text-sm font-medium text-rose-900">The request failed</p>
              <p className="mt-1 text-sm text-rose-800">{networkError}</p>
            </div>
          ) : null}

          {phase === "done" && response ? (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <StatusBadge status={response.status} />
                {response.model ? (
                  <span className="text-xs text-slate-500">
                    {response.model.id} · {response.model.latencyMs} ms
                    {response.model.usage?.totalTokens
                      ? ` · ${response.model.usage.totalTokens} tokens`
                      : ""}
                  </span>
                ) : null}
              </div>

              {response.error ? (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-5">
                  <p className="text-sm font-medium text-rose-900">{response.error.message}</p>
                  {response.error.code === "missing_api_key" ? (
                    <p className="mt-1 text-sm text-rose-800">
                      Add <code className="font-mono">OPENROUTER_API_KEY</code> to{" "}
                      <code className="font-mono">.env.local</code> and restart the server, or
                      enable dry run to check the retrieval and guards without the model.
                    </p>
                  ) : null}
                </div>
              ) : null}

              {response.product ? (
                <ProductCard product={response.product} resolution={response.resolution} />
              ) : null}

              {response.status === "needs_product" && !response.error ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-5">
                  <p className="text-sm font-medium text-amber-900">
                    The question does not identify a product.
                  </p>
                  <p className="mt-1 text-sm text-amber-800">
                    Select the product in the composer and generate the draft again.
                  </p>
                  {response.resolution.candidates.length > 0 ? (
                    <ul className="mt-3 flex flex-wrap gap-2">
                      {response.resolution.candidates.map((candidate) => (
                        <li key={candidate.productId}>
                          <button
                            type="button"
                            onClick={() => {
                              setProductId(candidate.productId);
                              void requestDraft(candidate.productId);
                            }}
                            className="rounded-md border border-amber-300 bg-white px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100"
                          >
                            {candidate.productId} · {candidate.title}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}

              {response.status !== "needs_product" && response.status !== "error" ? (
                <DraftPanel
                  question={response.question}
                  draft={response.draft}
                  fallbackNote={fallbackNote(response)}
                />
              ) : null}

              {response.status !== "error" && response.status !== "needs_product" ? (
                <>
                  <GuardReport
                    preflight={response.guard.preflight}
                    grounding={response.guard.grounding}
                    mismatch={response.guard.mismatch}
                  />
                  <EvidenceList evidence={response.evidence} />
                  {response.prompt ? (
                    <PromptPreview
                      system={response.prompt.system}
                      user={response.prompt.user}
                      includesAppendix={response.prompt.includesAppendix}
                    />
                  ) : null}
                </>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
