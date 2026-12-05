import { Link } from "react-router";

export function EmptyState() {
  return (
    <div
      role="status"
      className="rounded-[10px] border border-dashed border-line-strong bg-card px-6 py-12 text-center"
    >
      <p className="text-[11px] font-bold tracking-[0.8px] text-faint">NO DEBATES YET</p>
      <p className="mx-auto mt-3 max-w-110 text-[12px] leading-[1.7] text-muted">
        You haven't completed a debate yet. Start one from the dashboard, or join a room with an invite code.
      </p>
      <Link
        to="/dashboard"
        className="mt-6 inline-flex min-h-11.5 items-center justify-center rounded-[5px] bg-ink px-4 text-xs font-bold text-white transition-colors hover:bg-ink-hover"
      >
        Start a debate
      </Link>
    </div>
  );
}
