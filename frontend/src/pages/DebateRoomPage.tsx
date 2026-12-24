import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useParams, useSearchParams } from "react-router";
import { Kicker } from "../components/Kicker";
import { StatusDot } from "../components/StatusDot";
import { DebateEnded } from "../features/debate-room/DebateEnded";
import { DebateTimer } from "../features/debate-room/DebateTimer";
import { EndDebateDialog } from "../features/debate-room/EndDebateDialog";
import { MicControls } from "../features/debate-room/MicControls";
import { RoomBanner } from "../features/debate-room/RoomBanner";
import { SpeakerCard } from "../features/debate-room/SpeakerCard";
import { LiveTranscript } from "../features/debate-room/LiveTranscriptPanel";
import { removeSessionTranscript } from "../features/debate-room/transcriptCache";
import type { RoomParticipant } from "../features/debate-room/types";
import { useServerCountdown } from "../features/debate-room/useServerCountdown";
import { startAudioStats, summarize, type AudioSample } from "../lib/audio-stats";
import { useAuthSession, type AuthSession } from "../lib/auth-session";
import { roomRequest, type RoomSnapshot } from "../lib/room-api";
import { subscribeSession } from "../lib/session-events";
import { useSessionAudio } from "../lib/SessionAudioLayout";
import type { useDiscussionAudio } from "../lib/useDiscussionAudio";

const evaluationText: Record<string, string> = {
  pending: "Evaluation pending.",
  processing: "Evaluating the debate…",
  completed: "Evaluation ready.",
  failed: "Evaluation failed. No score is shown.",
  unavailable: "Evaluation unavailable for this debate.",
};

export function DebateRoomPage() {
  const auth = useAuthSession();
  const { roomId = "" } = useParams();
  if (!auth) return <div className="space-y-5 py-10"><h1 className="page-title">Debate room</h1><p role="status" className="room-notice">Sign in to join this debate.</p></div>;
  return <LiveRoom key={auth.userId + roomId} auth={auth} roomId={roomId} />;
}

function LiveRoom({ auth, roomId }: { auth: AuthSession; roomId: string }) {
  const [room, setRoom] = useState<RoomSnapshot | null>(null);
  const [error, setError] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [ending, setEnding] = useState(false);
  const newest = useRef(-Infinity);
  const apply = (snapshot: RoomSnapshot) => {
    const stamp = Date.parse(snapshot.session.serverTime);
    if (stamp < newest.current) return; // never let a late response roll state back
    if (Number.isFinite(stamp)) newest.current = stamp;
    setRoom(snapshot);
  };

  // HTTP reconciliation on load, after reload and while the event socket is down.
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const refresh = async () => {
      try { apply(await roomRequest<RoomSnapshot>(auth.accessToken, `/rooms/${encodeURIComponent(roomId)}`, "GET", undefined, controller.signal)); setError(""); }
      catch (e) { if (!stopped) setError(e instanceof Error ? e.message : "Connection lost. Retrying…"); }
      if (!stopped) timer = setTimeout(refresh, 5000);
    };
    void refresh();
    return () => { stopped = true; controller.abort(); clearTimeout(timer); };
  }, [roomId]); // eslint-disable-line react-hooks/exhaustive-deps -- requests read the newest token

  const sessionId = room?.session.id;
  useEffect(() => {
    if (!sessionId) return;
    return subscribeSession(sessionId, auth.accessToken, snapshot => { if (snapshot.room.id === roomId) apply(snapshot); });
  }, [sessionId, roomId]); // eslint-disable-line react-hooks/exhaustive-deps

  const state = room?.session.state;
  const active = state === "active";
  const opponentInfo = room?.participants.find(p => p.participantId !== auth.userId);
  const audio = useSessionAudio({ sessionId: sessionId ?? "", active, opponentId: opponentInfo?.participantId, autoReconnect: true });

  // Join audio automatically once the session is active; a blocked mic or failure waits for the user.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (active && !autoStarted.current) { autoStarted.current = true; audio.start(); }
    if (state && !active && audio.enabled) audio.stop();
  }, [active,state]); // eslint-disable-line react-hooks/exhaustive-deps

  // The live transcript (Member 4's panel) clears itself when the session leaves ACTIVE (FR-17).
  useEffect(() => { if (state && state !== "active") setConfirmOpen(false); }, [state]);

  // FR-17: any sign that the debate is over deletes the cached text.
  useEffect(() => {
    if (sessionId && state && state !== "active" && state !== "waiting") removeSessionTranscript(sessionId);
  }, [sessionId, state]);

  const remainingMs = useServerCountdown(room?.session.endsAt, room?.session.serverTime);

  if (!room) return <p role="status" className="room-notice mt-10">{error || "Loading debate…"}</p>;
  const topic = room.room.title;
  if (state === "cancelled") return <RoomMessage title="This debate was cancelled." />;
  if (state === "waiting") return <RoomMessage title="The debate hasn't started yet." link={`/lobby?room=${room.room.id}`} linkText="Back to the lobby" />;
  if (state === "ended" && room.session.evaluationStatus === "completed") {
    return <Navigate replace to={`/sessions/${encodeURIComponent(room.session.id)}/result`} />;
  }
  if (state === "finishing" || state === "ended") {
    return (
      <div className="grid gap-4 pt-8">
        <DebateEnded preview={false} reason={room.session.endReason ?? "user_end"} topic={topic} sessionId={room.session.id} />
        <p role="status" className="text-center text-sm text-muted">{state === "finishing" ? "Closing the session…" : evaluationText[room.session.evaluationStatus] ?? ""}</p>
      </div>
    );
  }

  const opponentOffline = opponentInfo?.connection === "disconnected";
  const youReconnecting = audio.status === "reconnecting";
  const participants: RoomParticipant[] = [
    { id: auth.userId, name: "You", isYou: true, connection: youReconnecting ? "reconnecting" : audio.status === "connected" ? "connected" : "disconnected",
      micMuted: audio.muted || audio.blocked, speaking: audio.speaking.includes(auth.userId) },
    { id: opponentInfo?.participantId ?? "opponent", name: "Opponent", isYou: false, connection: opponentOffline ? "disconnected" : "connected",
      micMuted: audio.opponentMuted, speaking: !!opponentInfo && audio.speaking.includes(opponentInfo.participantId) },
  ];
  const [you, opponent] = participants as [RoomParticipant, RoomParticipant];

  async function finish() {
    setEnding(true);
    try { apply(await roomRequest<RoomSnapshot>(auth.accessToken, `/sessions/${room!.session.id}/finish`, "POST", {})); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not end the debate."); }
    finally { setEnding(false); setConfirmOpen(false); }
  }

  return (
    <div className="grid gap-4 pt-8 pb-14 sm:pt-10 sm:pb-20">
      <header className="panel flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <Kicker className="gap-2">
            <StatusDot tone={youReconnecting ? "checking" : "live"} />
            {youReconnecting ? "RECONNECTING" : "LIVE DEBATE"}
          </Kicker>
          <h1 className="mt-3 font-display text-[clamp(22px,3vw,32px)] leading-tight font-bold tracking-[-1px] wrap-break-word">{topic}</h1>
          <p className="mt-2 text-label text-muted">{room.room.durationSeconds / 60} min · Audio only · Both microphones open</p>
        </div>
        {remainingMs === null ? <p role="timer">Synchronizing…</p> : <DebateTimer remainingMs={remainingMs} totalMs={room.room.durationSeconds * 1000} />}
      </header>

      {error && <RoomBanner tone="caution" title="Connection problem.">{error}</RoomBanner>}
      {audio.error && !audio.blocked && <RoomBanner tone="caution" title="Audio problem.">{audio.error}</RoomBanner>}
      {opponentOffline && (
        <RoomBanner tone="caution" title="Your opponent lost connection.">
          The timer keeps running. If they're not back within 60 seconds, the debate ends as interrupted.
        </RoomBanner>
      )}
      {youReconnecting && (
        <RoomBanner tone="caution" title="Reconnecting…">
          Your audio connection dropped. Room is rejoining you; the timer keeps running.
        </RoomBanner>
      )}

      <div className="grid items-start gap-4 tab:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <div className="grid min-w-0 gap-4">
          <div className="grid gap-3 min-[360px]:grid-cols-2">
            <SpeakerCard participant={you} />
            <SpeakerCard participant={opponent} graceLabel={opponentOffline ? "up to 60s grace" : undefined} />
          </div>
          <MicControls
            muted={audio.muted}
            blocked={audio.blocked}
            disabled={audio.status !== "connected"}
            devices={audio.devices.filter(d => d.deviceId !== "default").map(d => ({ id: d.deviceId, label: d.label || "Microphone" }))}
            deviceId={audio.device}
            onToggleMute={() => void audio.toggleMute()}
            onDeviceChange={audio.setDevice}
            onRetryPermission={audio.start}
            onEnd={() => setConfirmOpen(true)}
          />
          {audio.status === "connected" && <button type="button" className="min-h-8 text-left text-sm underline underline-offset-4" onClick={audio.startPlayback}>Can't hear your opponent? Enable playback</button>}

          <StatsProbe room={audio.room} />
        </div>
        <LiveTranscript sessionId={room.session.id} accessToken={auth.accessToken} participants={participants}
          endsAt={room.session.endsAt} serverTime={room.session.serverTime} />
      </div>

      <EndDebateDialog open={confirmOpen && !ending} onCancel={() => setConfirmOpen(false)} onConfirm={() => void finish()} />
    </div>
  );
}

function RoomMessage({ title, link = "/dashboard", linkText = "Back to dashboard" }: { title: string; link?: string; linkText?: string }) {
  return <section className="py-16 text-center"><h1 className="font-display text-3xl font-bold">{title}</h1><Link className="mt-4 inline-block underline" to={link}>{linkText}</Link></section>;
}

/** Opt-in latency measurement for network tests: open the room with ?stats=1. */
function StatsProbe({ room }: { room: ReturnType<typeof useDiscussionAudio>["room"] }) {
  const [params] = useSearchParams();
  const enabled = params.get("stats") === "1";
  const [samples, setSamples] = useState<AudioSample[]>([]);
  useEffect(() => {
    if (!enabled || !room) return;
    return startAudioStats(room, s => setSamples(current => [...current.slice(-1799), s]));
  }, [enabled, room]);
  if (!enabled) return null;
  const summary = summarize(samples);
  const download = () => {
    const blob = new Blob([JSON.stringify({ userAgent: navigator.userAgent, summary, samples }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `room-audio-stats-${Date.now()}.json`; a.click(); URL.revokeObjectURL(a.href);
  };
  const ms = (v: number | null) => (v === null ? "–" : `${Math.round(v)} ms`);
  return (
    <section aria-label="Audio statistics" className="rounded border p-3 text-xs">
      <p>Samples {summary.samples} · one-way p50 {ms(summary.oneWayP50)} · p95 {ms(summary.oneWayP95)} · RTT p95 {ms(summary.rttP95)} · max loss {summary.lossMaxPct === null ? "–" : summary.lossMaxPct.toFixed(2) + "%"} · ICE {summary.candidateTypes.join(", ") || "–"}</p>
      <p className="text-muted">{summary.method}</p>
      <button type="button" className="underline" onClick={download}>Download samples (JSON)</button>
    </section>
  );
}
