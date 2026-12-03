import type { ProductResolution } from "@/types/draft";
import type { Product } from "@/types/product";

const SOURCE_LABELS: Record<ProductResolution["source"], string> = {
  explicit: "Selected in the composer",
  id_in_question: "Product ID found in the question",
  handle_in_question: "Product handle found in the question",
  title_in_question: "Product title found in the question",
  keyword: "Matched by keywords",
  ambiguous: "Several products matched",
  none: "No product matched",
};

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-sm text-slate-900">{value}</dd>
    </div>
  );
}

/** The product the reply is about, with the catalog record it was drawn from. */
export function ProductCard({
  product,
  resolution,
}: {
  product: Product;
  resolution: ProductResolution;
}) {
  return (
    <section
      aria-labelledby="product-heading"
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Product referenced
          </p>
          <h3 id="product-heading" className="mt-1 text-lg font-semibold text-slate-900">
            {product.title}
          </h3>
        </div>
        <span className="rounded-md bg-slate-100 px-2 py-1 font-mono text-xs text-slate-700">
          {product.productId}
        </span>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
        <Field label="Type" value={product.productType} />
        <Field label="Size" value={product.size} />
        <Field label="Price" value={product.price} />
        <Field label="Handle" value={product.handle} />
      </dl>

      <p className="mt-3 text-xs text-slate-500">
        {SOURCE_LABELS[resolution.source]}
        {resolution.source === "keyword" || resolution.source === "title_in_question"
          ? ` (confidence ${Math.round(resolution.confidence * 100)}%)`
          : ""}
        . Snapshot last updated {product.lastUpdated}.
      </p>

      <details className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
        <summary className="cursor-pointer text-sm font-medium text-slate-700">
          Catalog record used for this draft
        </summary>
        <dl className="mt-3 space-y-3 text-sm">
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Description
            </dt>
            <dd className="mt-0.5 text-slate-800">{product.description}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Ingredients
            </dt>
            <dd className="mt-0.5 text-slate-800">{product.ingredientList}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Allergen statement
            </dt>
            <dd className="mt-0.5 text-slate-800">
              {product.allergenStatement ?? "Not provided in the catalog."}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Usage instructions
            </dt>
            <dd className="mt-0.5 text-slate-800">{product.usageInstructions}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Page URL
            </dt>
            <dd className="mt-0.5 font-mono text-xs text-slate-700">{product.pageUrl}</dd>
          </div>
        </dl>
      </details>
    </section>
  );
}
