import { useState } from "react";
import { Link, useParams } from "react-router";
import { Kicker } from "../components/Kicker";
import { ResultView } from "../features/results/ResultView";
import { ScenarioSwitcher } from "../features/results/ScenarioSwitcher";
import {
  sampleScenarioForSession,
  getSampleResult,
  sampleScenarios,
  type ScenarioKey,
} from "../features/results/sampleResults";

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

function stateHeadline(state: string, incompleteCapture: boolean | undefined): string {
  if (state === "completed") return incompleteCapture ? "Partial results" : "Results";
  if (state === "pending") return "Evaluation queued";
  if (state === "processing") return "Evaluating…";
  if (state === "failed") return "Evaluation failed";
  if (state === "unavailable") return "No evaluation";
  return "Results";
}

export function ResultsPage() {
  const { sessionId = "" } = useParams();
  return <ResultsPreview key={sessionId} initialScenario={sampleScenarioForSession(sessionId)} />;
}

function ResultsPreview({ initialScenario }: { initialScenario: ScenarioKey }) {
  const [scenario, setScenario] = useState(initialScenario);
  const result = sampleScenarios[scenario];
  const [scenario, setScenario] = useState<ScenarioKey>("completed-win");

  const linked = getSampleResult(sessionId);
  const result = sampleScenarios[scenario];

  // The scenario switcher drives the main view; the sessionId stays in the header so the URL
  // is still meaningful. If the sessionId matches a known sample, we surface that too so the
  // reviewer can confirm the dashboard → results link lands on the right state.
  const incompleteCapture = result.state === "completed" ? result.incompleteCapture : undefined;

  return (
    <div className="grid gap-5 pt-10 pb-14 sm:pt-13.5 sm:pb-20">
      <header className="flex flex-col items-start gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <Kicker className="mb-3 gap-2">
            <span aria-hidden="true" className="h-0.5 w-5.75 bg-[#8a9f3c]" />
            SAMPLE SESSION / <span className="font-mono">{result.sessionId.toUpperCase()}</span>
            SESSION / <span className="font-mono">{sessionId.toUpperCase() || "—"}</span>
          </Kicker>
          <h1 className="font-display text-[clamp(28px,4vw,40px)] font-bold tracking-[-2px]">
            {stateHeadline(result.state, incompleteCapture)}
            <span className="text-olive">.</span>
          </h1>
          <p className="mt-2 text-[12px] leading-[1.6] text-muted wrap-break-word">
            Topic: <span className="font-bold">"{result.topic}"</span>
            {result.state === "completed" && (
              <>
                {" · "}
                {result.durationMinutes} min · <time dateTime={result.startedAt}>{dateFormat.format(new Date(result.startedAt))}</time>
              </>
            )}
          </p>
        </div>
        <span className="rounded border border-dashed border-[#c9c9bd] px-2.5 py-1.5 text-[10px] font-bold tracking-[0.8px] text-faint">
          SAMPLE DATA
        </span>
      </header>

      <p className="text-[12px] text-muted">This preview uses example scores and claim checks. Official evaluations are available to participants in the live lobby.</p>
      {linked.state === "completed" && linked.sessionId === sessionId && scenario !== "completed-win" && (
        <p role="status" className="text-[11px] text-muted">
          This session's real state is <span className="font-bold">{linked.state}</span>. The preview below is
          using a different scenario — pick "Completed — score difference" to see the matching state.
        </p>
      )}

      <ScenarioSwitcher value={scenario} onChange={setScenario} />

      <ResultView result={result} />

      <div>
        <Link
          to="/history"
          className="inline-flex min-h-11.5 items-center justify-center rounded-[5px] border border-line bg-card px-4 text-xs font-bold transition-colors hover:bg-surface"
        >
          Back to history
        </Link>
      </div>
    </div>
  );
}
