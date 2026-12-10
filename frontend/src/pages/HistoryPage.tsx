import { useAuthSession, type AuthSession } from "../lib/auth-session";
import { roomRequest } from "../lib/room-api";
import type { HistoryPage as HistoryData } from "../features/history/types";
import { useEffect, useState } from "react";
import { Button } from "../components/Button";
import { Kicker } from "../components/Kicker";
import { EmptyState } from "../features/history/EmptyState";
import { HistoryList } from "../features/history/HistoryList";
import { Pagination } from "../features/history/Pagination";
import { DEFAULT_PAGE_SIZE, emptyPage, samplePage } from "../features/history/sampleHistory";

type Scenario = "normal" | "empty" | "loading" | "error";

const scenarios: { value: Scenario; label: string }[] = [
  { value: "normal", label: "Normal" },
  { value: "empty", label: "Empty" },
  { value: "loading", label: "Loading" },
  { value: "error", label: "Error" },
];

function ScenarioSwitcher({
  value,
  onChange,
}: {
  value: Scenario;
  onChange: (value: Scenario) => void;
}) {
  return (
    <fieldset className="rounded-[9px] border border-dashed border-[#c9c9bd] px-4 pt-2 pb-3.5">
      <legend className="px-1.5 text-[9px] font-bold tracking-[1px] text-faint">
        SAMPLE DATA · PREVIEW STATE
      </legend>
      <div className="flex flex-wrap gap-2">
        {scenarios.map((scenario) => (
          <label
            key={scenario.value}
            className="cursor-pointer rounded-full border border-line bg-card px-3 py-1.5 text-[11px] font-bold text-muted transition-colors has-checked:border-ink has-checked:bg-ink has-checked:text-white has-focus-visible:outline-3 has-focus-visible:outline-focus"
          >
            <input
              type="radio"
              name="history-scenario"
              value={scenario.value}
              checked={value === scenario.value}
              onChange={() => onChange(scenario.value)}
              className="sr-only"
            />
            {scenario.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function LoadingPlaceholder() {
  return (
    <div
      role="status"
      aria-label="Loading history"
      className="grid gap-3 rounded-[10px] border border-line bg-card p-5 sm:p-7.5"
    >
      {[0, 1, 2, 3].map((index) => (
        <div
          key={index}
          aria-hidden="true"
          className="grid gap-2 border-b border-line pb-4 last:border-b-0 last:pb-0"
        >
          <div className="h-3 w-3/4 animate-pulse rounded bg-sand" />
          <div className="h-2.5 w-1/2 animate-pulse rounded bg-sand" />
        </div>
      ))}
      <p className="text-[11px] text-muted">Loading your debates…</p>
    </div>
  );
}

function ErrorPanel({ onRetry }: { onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="rounded-[10px] border border-danger-line bg-danger-bg p-6"
    >
      <p className="font-display text-[18px] font-bold tracking-[-0.5px] text-danger">
        Couldn't load your history
      </p>
      <p className="mt-2 text-[12px] leading-[1.7] text-[#6e3a32]">
        The server didn't respond. Your debates are not lost — please try again.
      </p>
      <div className="mt-4">
        <Button variant="primary" onClick={onRetry}>
          Try again
        </Button>
      </div>
    </div>
  );
}

export function HistoryPage() {
  const session = useAuthSession();
  return session ? <MemberHistory key={session.userId} session={session} /> : <HistoryPreview />;
}

function MemberHistory({session}: {session: AuthSession}) {
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<HistoryData | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setResult(null);
    setFailed(false);
    roomRequest<HistoryData>(session.accessToken, `/history?view=frontend&page=${page}&limit=${DEFAULT_PAGE_SIZE}`,
      "GET", undefined, controller.signal).then(data => {
      if (!controller.signal.aborted) setResult(data);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  },[session.accessToken,page,attempt]);
  return <div className="grid gap-5 py-10">
    <h1 className="font-display text-3xl font-bold">Your past debates</h1>
    {failed ? <ErrorPanel onRetry={() => setAttempt(n => n+1)} /> :
      !result ? <LoadingPlaceholder /> : result.entries.length === 0 ? <EmptyState /> :
      <section className="overflow-hidden rounded-[10px] border border-line bg-card">
        <HistoryList entries={result.entries} official />
        <Pagination {...result} onChange={setPage} />
      </section>}
  </div>;
}

function HistoryPreview() {
  const [scenario, setScenario] = useState<Scenario>("normal");
  const [page, setPage] = useState(1);

  const pageData =
    scenario === "empty" ? emptyPage(DEFAULT_PAGE_SIZE) : samplePage(page, DEFAULT_PAGE_SIZE);

  function changeScenario(next: Scenario) {
    setScenario(next);
    setPage(1);
  }

  return (
    <div className="grid gap-5 pt-10 pb-14 sm:pt-13.5 sm:pb-20">
      <header className="flex flex-col items-start gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <Kicker className="mb-3">
            <span aria-hidden="true" className="h-0.5 w-5.75 bg-[#8a9f3c]" />
            HISTORY
          </Kicker>
          <h1 className="font-display text-[clamp(28px,4vw,40px)] font-bold tracking-[-2px]">
            Your past debates
            <span className="text-olive">.</span>
          </h1>
          <p className="mt-2 max-w-110 text-[12px] leading-[1.7] text-muted">
            Only you and the other participant can see this list. Topics, dates, durations and results stay
            private to both of you.
          </p>
        </div>
        <span className="rounded border border-dashed border-[#c9c9bd] px-2.5 py-1.5 text-[10px] font-bold tracking-[0.8px] text-faint">
          SAMPLE DATA
        </span>
      </header>

      <ScenarioSwitcher value={scenario} onChange={changeScenario} />

      {scenario === "loading" && <LoadingPlaceholder />}
      {scenario === "error" && <ErrorPanel onRetry={() => changeScenario("normal")} />}
      {scenario === "empty" && <EmptyState />}

      {scenario === "normal" && (
        <section
          aria-labelledby="history-heading"
          className="overflow-hidden rounded-[10px] border border-line bg-card"
        >
          <div className="border-b border-line px-5 pt-5 pb-4 sm:px-7.5 sm:pt-6.5">
            <h2 id="history-heading" className="font-display text-[20px] font-bold tracking-[-0.5px]">
              All debates
            </h2>
            <p className="mt-1 text-[11px] text-muted">
              Newest first. Click a row to open its results page.
            </p>
          </div>
          <HistoryList entries={pageData.entries} />
          <Pagination
            page={pageData.page}
            totalPages={pageData.totalPages}
            totalEntries={pageData.totalEntries}
            pageSize={pageData.pageSize}
            onChange={setPage}
          />
        </section>
      )}
    </div>
  );
}
