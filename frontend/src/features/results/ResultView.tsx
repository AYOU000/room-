import { ClaimList } from "./ClaimList";
import { ScoreCard } from "./ScoreCard";
import { StateBanner } from "./StateBanner";
import type { SessionResult } from "./types";

type ResultViewProps = {
  result: SessionResult;
};

export function ResultView({ result }: ResultViewProps) {
  if (result.state !== "completed") {
    return <StateBanner state={result.state} reason={result.reason} />;
  }

  const [first, second] = result.participants;

  return (
    <div className="grid gap-5">
      {result.incompleteCapture && (
        <section
          role="status"
          aria-label="Capture notice"
          className="rounded-[10px] border border-caution-line bg-caution-bg p-5 text-caution"
        >
          <p className="text-[12px] font-bold">Partial capture</p>
          <p className="mt-1.5 text-[12px] leading-[1.7]">
            Not enough recognised speech was captured for at least one participant. Missing subscores are
            shown as "—", not as zero, and no winner is declared.
          </p>
        </section>
      )}

      <div className="grid items-start gap-4 tab:grid-cols-2">
        <ScoreCard participant={first} peerTotal={second.total} />
        <ScoreCard participant={second} peerTotal={first.total} />
      </div>

      <aside
        aria-label="AI notice"
        className="rounded-[10px] border border-dashed border-line-strong bg-surface p-5"
      >
        <p className="text-[11px] font-bold tracking-[0.8px] text-faint">AI ASSESSMENT, NOT PROOF</p>
        <p className="mt-2 text-[12px] leading-[1.7] text-muted">
          These scores are produced by a language model and can be wrong. Treat the result as one informed
          opinion, not a verdict. Claim checks are separate from the debate score.
        </p>
      </aside>

      <ClaimList claims={result.claims} participants={result.participants} />
    </div>
  );
}
