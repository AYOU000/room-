import { formatClock } from "./useCountdown";

// Only announce milestones to screen readers, not every tick.
function milestone(ms: number) {
  if (ms <= 0) return "Time is up.";
  if (ms <= 10_000) return "10 seconds left.";
  if (ms <= 60_000) return "1 minute left.";
  return "";
}

export function DebateTimer({ remainingMs, totalMs }: { remainingMs: number; totalMs: number }) {
  const progress = totalMs > 0 ? Math.min(1, Math.max(0, 1 - remainingMs / totalMs)) : 1;
  const lastMinute = remainingMs <= 60_000;

  return (
    <div className="grid min-w-0 shrink-0 gap-2 rounded-lg bg-ink px-5 py-4 sm:min-w-48">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-meta font-bold tracking-[1.2px] text-white">TIME LEFT</span>
        {lastMinute && remainingMs > 0 && (
          <span className="rounded bg-danger-bg px-2 py-0.5 text-meta font-bold text-danger">Final minute</span>
        )}
      </div>
      <span
        role="timer"
        aria-label={`Time left ${formatClock(remainingMs)}`}
        className={`text-[40px] leading-none font-semibold tracking-[-1.5px] tabular-nums sm:text-[48px] ${
          lastMinute ? "text-white" : "text-accent"
        }`}
      >
        {formatClock(remainingMs)}
      </span>
      <div
        role="progressbar"
        aria-label="Debate progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress * 100)}
        className="h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div
          className={`h-full rounded-full transition-[width] duration-300 ${lastMinute ? "bg-white" : "bg-accent"}`}
          style={{ width: `${progress * 100}%` }}
        />
      </div>
      <p role="status" className="sr-only">
        {milestone(remainingMs)}
      </p>
    </div>
  );
}
