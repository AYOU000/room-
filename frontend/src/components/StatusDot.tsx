export type StatusTone = "idle" | "live" | "checking" | "offline";

const toneClass: Record<StatusTone, string> = {
  idle: "bg-line-strong",
  live: "bg-live ring-3 ring-live/10",
  checking: "bg-warn",
  offline: "bg-offline",
};

// Decorative only: always pair with a text label so status is not color-only (NFR-05).
export function StatusDot({ tone = "idle" }: { tone?: StatusTone }) {
  return <span aria-hidden="true" className={`size-1.75 shrink-0 rounded-full ${toneClass[tone]}`} />;
}
