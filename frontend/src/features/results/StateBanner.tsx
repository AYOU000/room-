import type { ResultState } from "./types";

type StateBannerProps = {
  state: Exclude<ResultState, "completed">;
  reason: string | null;
};

const defaults: Record<StateBannerProps["state"], { title: string; body: string }> = {
  pending: {
    title: "Evaluation queued",
    body: "The AI hasn't started scoring this debate yet. This page will refresh automatically once it does.",
  },
  processing: {
    title: "Evaluating…",
    body: "The AI is scoring both sides and checking claims. This usually finishes within a minute.",
  },
  failed: {
    title: "Evaluation failed",
    body: "The evaluation service couldn't complete scoring. Try again in a few minutes; if it keeps failing, the service may be temporarily unavailable.",
  },
  unavailable: {
    title: "No evaluation available",
    body: "This debate didn't produce enough recognised speech to score. There is no winner to show.",
  },
};

const toneClass: Record<StateBannerProps["state"], string> = {
  pending: "border-line bg-surface text-ink",
  processing: "border-line bg-surface text-ink",
  failed: "border-danger-line bg-danger-bg text-danger",
  unavailable: "border-caution-line bg-caution-bg text-caution",
};

export function StateBanner({ state, reason }: StateBannerProps) {
  const copy = defaults[state];
  const role = state === "failed" ? "alert" : "status";
  return (
    <section
      role={role}
      aria-labelledby="state-heading"
      className={`rounded-[10px] border p-6 ${toneClass[state]}`}
    >
      <h2 className="sr-only">Evaluation status</h2>
      <h3
        id="state-heading"
        className="font-display text-[20px] font-bold tracking-[-0.5px]"
      >
        {copy.title}
      </h3>
      <p className="mt-2 text-[13px] leading-[1.7]">{reason ?? copy.body}</p>
      <p className="mt-4 text-label leading-[1.6]">
        No winner is shown. This page only reports the evaluation state.
      </p>
    </section>
  );
}
