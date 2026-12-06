import type { ParticipantResult, Subscore } from "./types";

const MAX_PER_CRITERION = 25;
const MAX_TOTAL = MAX_PER_CRITERION * 4;

const criterionLabel: Record<Subscore["criterion"], string> = {
  argument_quality: "Argument quality",
  reasoning: "Reasoning",
  relevance: "Relevance",
  persuasiveness: "Persuasiveness",
};

function formatValue(value: number | null): string {
  if (value === null) return "— / 25";
  return `${value} / 25`;
}

function formatTotal(value: number | null): string {
  if (value === null) return "—";
  return String(value);
}

type ScoreCardProps = {
  participant: ParticipantResult;
  // Peer total allows the UI to show who had the higher score without declaring a winner
  // when totals are null. Ties stay ties.
  peerTotal: number | null;
};

function relation(me: number | null, peer: number | null): string {
  if (me === null || peer === null) return "No comparison";
  if (me === peer) return "Tie";
  return me > peer ? "Higher total" : "Lower total";
}

export function ScoreCard({ participant, peerTotal }: ScoreCardProps) {
  const { displayName, isYou, subscores, total, feedback } = participant;
  const headingLabel = isYou ? `${displayName} (you)` : displayName;

  return (
    <article
      aria-label={isYou ? `Your scores — ${displayName}` : `Opponent scores — ${displayName}`}
      className="rounded-[10px] border border-line bg-card p-5 sm:p-7.5"
    >
      <header className="flex flex-wrap items-baseline justify-between gap-3">
        <h3 className="font-display text-[18px] font-bold tracking-[-0.5px] wrap-break-word">
          {headingLabel}
        </h3>
        <p className="text-[11px] text-muted whitespace-nowrap">{relation(total, peerTotal)}</p>
      </header>

      <div className="mt-4 flex items-baseline gap-2">
        <span className="font-display text-[36px] font-bold tabular-nums tracking-[-1.5px]">
          {formatTotal(total)}
        </span>
        <span className="text-[13px] text-muted tabular-nums">/ {MAX_TOTAL}</span>
      </div>

      <ul className="mt-5 grid gap-3">
        {subscores.map((subscore) => {
          const value = subscore.value;
          const percent = value === null ? 0 : Math.round((value / MAX_PER_CRITERION) * 100);
          return (
            <li key={subscore.criterion}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-[12px] font-bold">{criterionLabel[subscore.criterion]}</span>
                <span
                  className={`text-[12px] tabular-nums ${value === null ? "text-faint" : "text-muted"}`}
                >
                  {formatValue(value)}
                </span>
              </div>
              <div
                aria-hidden="true"
                className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-sand"
              >
                <div
                  className={`h-full ${value === null ? "bg-line-strong" : "bg-olive"}`}
                  style={{ width: `${percent}%` }}
                />
              </div>
            </li>
          );
        })}
      </ul>

      <div className="mt-5 border-t border-line pt-4">
        <p className="text-[11px] font-bold tracking-[0.8px] text-faint">FEEDBACK</p>
        {feedback ? (
          <p className="mt-2 text-[12px] leading-[1.7] wrap-break-word">{feedback}</p>
        ) : (
          <p className="mt-2 text-[12px] leading-[1.7] text-muted">
            Feedback is not available for this participant.
          </p>
        )}
      </div>
    </article>
  );
}
