import { useState } from "react";
import { Button } from "../components/Button";
import { Kicker } from "../components/Kicker";
import { ConsentPanel } from "../features/lobby/ConsentPanel";
import { MicCheckPanel } from "../features/lobby/MicCheckPanel";
import {
  sampleConsentDetails,
  sampleInviteCode,
  sampleOpponentName,
} from "../features/lobby/sampleLobby";

export function LobbyPreviewPage() {
  const [consentChecked, setConsentChecked] = useState(false);
  const [ready, setReady] = useState(false);

  return (
    <div className="grid gap-5 pt-10 pb-14 sm:pt-13.5 sm:pb-20">
      <header className="flex flex-col items-start gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <Kicker className="mb-3">
            <span aria-hidden="true" className="h-0.5 w-5.75 bg-[#8a9f3c]" />
            LOBBY · PREVIEW
          </Kicker>
          <h1 className="font-display text-[clamp(28px,4vw,40px)] font-bold tracking-[-2px]">
            Waiting room
            <span className="text-olive">.</span>
          </h1>
          <p className="mt-2 text-[11px] text-muted">
            A static preview of the lobby UI. No session, no network — screens only.
          </p>
        </div>
        <span className="rounded border border-dashed border-[#c9c9bd] px-2.5 py-1.5 text-[10px] font-bold tracking-[0.8px] text-faint">
          SAMPLE DATA
        </span>
      </header>

      <section
        aria-label="Room summary"
        className="grid gap-4 rounded-[10px] border border-line bg-card p-5 sm:grid-cols-[1fr_auto] sm:items-center sm:gap-6 sm:p-7.5"
      >
        <div className="min-w-0">
          <p className="text-[11px] font-bold tracking-[0.8px] text-faint">TOPIC</p>
          <p className="mt-1.5 font-display text-[20px] font-bold leading-snug tracking-[-0.5px] wrap-break-word">
            {sampleConsentDetails.topic}
          </p>
          <p className="mt-1.5 text-[11px] text-muted">
            vs {sampleOpponentName} · {sampleConsentDetails.durationMinutes} minutes
          </p>
        </div>
        <div>
          <p className="text-[11px] font-bold tracking-[0.8px] text-faint">INVITE CODE</p>
          <p className="mt-1.5 font-mono text-[15px] font-bold tracking-[1px] break-all select-all">
            {sampleInviteCode}
          </p>
        </div>
      </section>

      <MicCheckPanel />

      <ConsentPanel
        details={sampleConsentDetails}
        checked={consentChecked}
        onCheckedChange={setConsentChecked}
      />

      <div className="flex flex-col gap-3 rounded-[10px] border border-line bg-card p-5 sm:flex-row sm:items-center sm:justify-between sm:p-7.5">
        <div className="min-w-0">
          <p className="text-[12px] font-bold">
            {ready ? "You are marked as ready." : "Mark yourself as ready when you have consented and tested the mic."}
          </p>
          <p className="mt-1 text-[11px] text-muted">
            Both participants must be ready. The creator starts the debate.
          </p>
        </div>
        <Button
          variant={ready ? "outline" : "primary"}
          disabled={!consentChecked && !ready}
          onClick={() => setReady((current) => !current)}
        >
          {ready ? "Withdraw readiness" : "Ready"}
        </Button>
      </div>
    </div>
  );
}
