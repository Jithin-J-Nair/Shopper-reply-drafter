import type { DraftStatus } from "@/types/draft";

const STYLES: Record<DraftStatus, { label: string; className: string }> = {
  answered: {
    label: "Draft ready",
    className: "bg-emerald-50 text-emerald-800 ring-emerald-600/20",
  },
  unanswerable: {
    label: "Not in the product details",
    className: "bg-amber-50 text-amber-900 ring-amber-600/25",
  },
  needs_product: {
    label: "Product not identified",
    className: "bg-rose-50 text-rose-800 ring-rose-600/20",
  },
  dry_run: {
    label: "Dry run",
    className: "bg-sky-50 text-sky-800 ring-sky-600/20",
  },
  error: {
    label: "Error",
    className: "bg-rose-50 text-rose-800 ring-rose-600/20",
  },
};

export function StatusBadge({ status }: { status: DraftStatus }) {
  const style = STYLES[status];
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${style.className}`}
    >
      {style.label}
    </span>
  );
}
