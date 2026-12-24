import { Link } from "react-router";
import type { EvaluationStatus, RecentDebate, SessionStatus } from "./types";

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

const sessionLabel: Record<SessionStatus, { text: string; className: string }> = {
  completed: { text: "Completed", className: "border-olive-light bg-positive-bg text-olive-dark" },
  interrupted: { text: "Interrupted", className: "border-caution-line bg-caution-bg text-caution" },
  cancelled: { text: "Cancelled", className: "border-line bg-surface text-muted" },
};

const evaluationText: Record<Exclude<EvaluationStatus, "completed">, string> = {
  pending: "Evaluation queued",
  processing: "Evaluating…",
  failed: "Evaluation failed",
  unavailable: "No evaluation",
};

function Result({ debate }: { debate: RecentDebate }) {
  if (debate.evaluation !== "completed" || !debate.scores) {
    return <span className="text-label text-muted">{evaluationText[debate.evaluation as keyof typeof evaluationText]}</span>;
  }

  const { you, opponent } = debate.scores;
  const outcome = you === opponent ? "Tie" : you > opponent ? "Higher score" : "Lower score";
  return (
    <span className="flex items-baseline gap-2 whitespace-nowrap">
      <span className="text-[15px] font-semibold tabular-nums">
        {you} <span className="text-faint">–</span> {opponent}
      </span>
      <span className="text-meta text-muted">{outcome}</span>
    </span>
  );
}

export function RecentDebates({ debates }: { debates: RecentDebate[] }) {
  return (
    <section aria-labelledby="recent-heading" className="rounded-[10px] border border-line bg-card">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-line px-5 pt-5 pb-4 sm:px-7.5 sm:pt-6.5">
        <div>
          <h2 id="recent-heading" className="font-display text-[22px] font-bold tracking-[-1px]">
            Recent debates
          </h2>
          <p className="mt-1 text-label text-muted">Only you and your opponent can see these.</p>
        </div>
        <Link
          to="/history"
          className="inline-flex min-h-7 items-center text-label font-bold whitespace-nowrap underline underline-offset-2 hover:text-ink"
        >
          Full history
        </Link>
      </div>

      {debates.length === 0 ? (
        <p className="px-5 py-10 text-center text-xs text-muted sm:px-7.5">
          No debates yet. Start one above, or join with an invite code.
        </p>
      ) : (
        <ul>
          {debates.map((debate) => {
            const status = sessionLabel[debate.status];
            return (
              <li key={debate.sessionId} className="border-b border-line last:border-b-0">
                <Link
                  to={`/results/${debate.sessionId}`}
                  className="grid gap-3 px-5 py-4 transition-colors hover:bg-surface sm:grid-cols-[1fr_auto] sm:items-center sm:gap-6 sm:px-7.5"
                >
                  <div className="min-w-0">
                    <p className="text-[13px] leading-snug font-bold wrap-break-word">{debate.topic}</p>
                    <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-label text-muted">
                      <span>vs {debate.opponentName}</span>
                      <span aria-hidden="true">·</span>
                      <time dateTime={debate.startedAt}>{dateFormat.format(new Date(debate.startedAt))}</time>
                      <span aria-hidden="true">·</span>
                      <span>{debate.durationMinutes} min</span>
                    </p>
                  </div>
                  <div className="flex items-center justify-between gap-4 sm:justify-end">
                    <span className={`rounded border px-2 py-1 text-meta font-bold ${status.className}`}>{status.text}</span>
                    <div className="sm:w-36 sm:text-right">
                      <Result debate={debate} />
                    </div>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
