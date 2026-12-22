import { Button } from "../../components/Button";

type PaginationProps = {
  page: number;
  totalPages: number;
  totalEntries: number;
  pageSize: number;
  onChange: (next: number) => void;
};

export function Pagination({ page, totalPages, totalEntries, pageSize, onChange }: PaginationProps) {
  const firstIndex = totalEntries === 0 ? 0 : (page - 1) * pageSize + 1;
  const lastIndex = Math.min(page * pageSize, totalEntries);
  return (
    <nav
      aria-label="History pages"
      className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-4 sm:px-7.5"
    >
      <p className="text-label text-muted tabular-nums">
        {totalEntries === 0 ? (
          "No debates to page through."
        ) : (
          <>
            Showing <span className="font-bold text-ink">{firstIndex}</span>–
            <span className="font-bold text-ink">{lastIndex}</span> of{" "}
            <span className="font-bold text-ink">{totalEntries}</span>
          </>
        )}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          disabled={page <= 1}
          onClick={() => onChange(page - 1)}
          aria-label="Previous page"
        >
          ← Previous
        </Button>
        <p className="text-label text-muted tabular-nums whitespace-nowrap" aria-live="polite">
          Page {page} of {totalPages}
        </p>
        <Button
          variant="outline"
          disabled={page >= totalPages}
          onClick={() => onChange(page + 1)}
          aria-label="Next page"
        >
          Next →
        </Button>
      </div>
    </nav>
  );
}
