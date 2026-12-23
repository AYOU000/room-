import { Link } from "react-router";
import type { HistoryEntry, HistoryEvaluation, HistoryStatus } from "./types";

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

const statusLabel: Record<HistoryStatus, { text: string; className: string }> = {
  completed: { text: "Completed", className: "border-olive-light bg-positive-bg text-olive-dark" },
  interrupted: { text: "Interrupted", className: "border-caution-line bg-caution-bg text-caution" },
  cancelled: { text: "Cancelled", className: "border-line bg-surface text-muted" },
};

const evaluationText: Record<Exclude<HistoryEvaluation, "completed">, string> = {
  pending: "Evaluation queued",
  processing: "Evaluating…",
  failed: "Evaluation failed",
  unavailable: "No evaluation",
};

function Result({ entry }: { entry: HistoryEntry }) {
  if (entry.evaluation !== "completed" || !entry.scores) {
    const key = entry.evaluation as keyof typeof evaluationText;
    return <span className="text-label text-muted">{evaluationText[key]}</span>;
  }
  const { you, opponent } = entry.scores;
  const relation = you === opponent ? "Tie" : you > opponent ? "Higher score" : "Lower score";
  return (
    <span className="flex items-baseline gap-2 whitespace-nowrap">
      <span className="text-[14px] font-bold tabular-nums">
        {you} <span className="text-faint">–</span> {opponent}
      </span>
      <span className="text-meta text-muted">{relation}</span>
    </span>
  );
}

export function HistoryList({ entries, official = false }: { entries: HistoryEntry[]; official?: boolean }) {
  return (
    <ul aria-label="Debate history">
      {entries.map((entry) => {
        const status = statusLabel[entry.status];
        return (
          <li key={entry.sessionId} className="border-b border-line last:border-b-0">
            <Link
              to={official ? `/sessions/${encodeURIComponent(entry.sessionId)}/result` : `/results/${encodeURIComponent(entry.sessionId)}`}
              className="grid gap-3 px-5 py-4 transition-colors hover:bg-surface focus-visible:-outline-offset-4 sm:grid-cols-[1fr_auto] sm:items-center sm:gap-6 sm:px-7.5"
            >
              <div className="min-w-0">
                <p className="text-[15px] leading-snug font-bold wrap-break-word">{entry.topic}</p>
                <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-label text-muted">
                  <span>vs {entry.opponentName}</span>
                  <span aria-hidden="true">·</span>
                  <time dateTime={entry.startedAt}>
                    {dateFormat.format(new Date(entry.startedAt))}
                  </time>
                  <span aria-hidden="true">·</span>
                  <span>{entry.durationMinutes} min</span>
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 sm:justify-end">
                <span
                  className={`rounded border px-2 py-1 text-meta font-bold ${status.className}`}
                >
                  {status.text}
                </span>
                <div className="sm:w-36 sm:text-right">
                  <Result entry={entry} />
                </div>
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
