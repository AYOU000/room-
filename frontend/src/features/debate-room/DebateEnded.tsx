import { Link } from "react-router";
import { Kicker } from "../../components/Kicker";
import type { EndReason } from "./types";

const reasonText: Record<EndReason, { title: string; body: string }> = {
  timer: { title: "Time's up.", body: "The debate ran its full length." },
  user_end: { title: "Debate ended.", body: "A participant ended the debate early." },
  disconnect: {
    title: "Debate interrupted.",
    body: "A participant didn't reconnect within 60 seconds. The evaluation may be unavailable if speech is missing.",
  },
  service_failure: {
    title: "Debate interrupted.",
    body: "A service failed during the debate. No score is shown if the transcript is incomplete.",
  },
};

export function DebateEnded({ reason, topic, sessionId, preview = true }: {
  reason: EndReason; topic: string; sessionId: string; preview?: boolean;
}) {
  const text = reasonText[reason];

  return (
    <section aria-labelledby="ended-heading" className="mx-auto max-w-150 py-12 text-center sm:py-20">
      <Kicker className="justify-center">SESSION CLOSED</Kicker>
      <h1 id="ended-heading" className="mt-4 font-display text-[clamp(32px,5vw,46px)] font-bold tracking-[-2px]">
        {text.title}
      </h1>
      <p className="mx-auto mt-3 max-w-110 text-sm leading-[1.8] text-muted">{text.body}</p>
      <p className="mx-auto mt-1 max-w-110 text-xs leading-[1.8] wrap-break-word text-faint">“{topic}”</p>

      <div className="mt-8 grid gap-3 text-left sm:grid-cols-2">
        <div className="rounded-[9px] border border-line bg-card p-4">
          <p className="text-label font-bold">Transcript deleted</p>
          <p className="mt-1.5 text-label leading-normal text-muted">
            The live text was removed from this browser. Room never saves it to its database.
          </p>
        </div>
        <div className="rounded-[9px] border border-line bg-card p-4">
          <p className="flex items-center gap-2 text-label font-bold">
            <span aria-hidden="true" className="size-1.5 animate-pulse rounded-full bg-warn" />
            {preview ? "Sample evaluation" : "Debate evaluation"}
          </p>
          <p className="mt-1.5 text-label leading-normal text-muted">
            {preview
              ? "Explore sample scores and example claim checks for this debate preview."
              : "View the evaluation status and any available feedback or claim checks."}
          </p>
        </div>
      </div>

      <div className="mt-8 flex flex-col justify-center gap-2.5 sm:flex-row">
        <Link
          to={`/results/${encodeURIComponent(sessionId)}`}
          className="inline-flex min-h-11.5 items-center justify-center rounded-lg bg-ink px-4 text-sm font-bold text-white transition-colors hover:bg-ink-hover"
        >
          {preview ? "View results preview" : "View results"}
        </Link>
        <Link
          to="/dashboard"
          className="inline-flex min-h-11.5 items-center justify-center rounded-lg border border-line-strong px-4 text-sm font-bold transition-colors hover:bg-surface"
        >
          Back to dashboard
        </Link>
      </div>
    </section>
  );
}
