import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useAuthSession, type AuthSession } from '../lib/auth-session';
import { roomRequest, RoomApiError, type RoomSnapshot } from '../lib/room-api';
import { LiveTranscript } from '../features/debate-room/LiveTranscriptPanel';
import { removeSessionTranscript } from '../features/debate-room/transcriptCache';

import { Button } from '../components/Button';
import { controlClass } from '../components/Field';
import { DiscussionAudio } from './DiscussionAudio';
import { subscribeSession } from '../lib/session-events';

function ServerTimer({ endsAt, serverTime }: { endsAt: string; serverTime: string }) {
 const [seconds,setSeconds] = useState<number | null>(null);
 useEffect(() => {
  const deadline = performance.now() + Date.parse(endsAt) - Date.parse(serverTime);
  const render = () => setSeconds(Math.max(0, Math.ceil((deadline-performance.now())/1000)));
  render();
  const interval = setInterval(render, 100);
  return () => clearInterval(interval);
 },[endsAt,serverTime]);
 return <p className="font-display text-3xl font-bold tabular-nums" role="timer">{seconds === null ? 'Synchronizing…' : Math.floor(seconds/60) + ':' + String(seconds%60).padStart(2,'0')}</p>;
}

export function LobbyPage() {
 const auth = useAuthSession();
 return <div className="mx-auto max-w-5xl space-y-6 py-9 sm:py-14">
   <h1 className="page-title">Room lobby</h1>
   {auth ? <SignedInLobby key={auth.userId} auth={auth}/> : <p role="status" className="room-notice">Sign in to create or join a room.</p>}
 </div>;
}
function SignedInLobby({auth}: {auth:AuthSession}) {
 const [params,setParams] = useSearchParams();
 const roomId = params.get('room');
 const [room,setRoom] = useState<RoomSnapshot|null>(null);
 const [invite,setInvite] = useState<{roomId:string; code:string} | null>(null);
 const [topic,setTopic] = useState('');
 const [description,setDescription] = useState('');
 const [minutes,setMinutes] = useState(10);
 const [code,setCode] = useState('');
 const [consent,setConsent] = useState(false);
 const [error,setError] = useState('');
 const [busy,setBusy] = useState(false);
 const pending = useRef(false);
 const revision = useRef(0);
 const message = (e:unknown) => setError(e instanceof Error ? e.message : 'Connection failed. Try again.');
 const settings = useRef('');
 const newest = useRef(-Infinity);
 const notice = useRef<{ roomId: string; version: RoomSnapshot['requiredConsentVersion'] } | null>(null);
 const lastLiveState = useRef(0);
 const apply = (snapshot:RoomSnapshot) => {
  const stamp = Date.parse(snapshot.session.serverTime);
  if (stamp < newest.current) return;
  if (Number.isFinite(stamp)) newest.current = stamp;
  // Older event servers omit metadata. Absence must not revoke a known notice.
  const version = snapshot.requiredConsentVersion ?? (notice.current?.roomId === snapshot.room.id ? notice.current.version : 'privacy-v1');
  notice.current = { roomId: snapshot.room.id, version };
  snapshot = { ...snapshot, requiredConsentVersion: version };
  const signature = JSON.stringify([snapshot.requiredConsentVersion,snapshot.room.id,snapshot.room.title,snapshot.room.description,snapshot.room.durationSeconds]);
  if (settings.current !== signature) {
   setConsent(false);
   setTopic(snapshot.room.title);
   setDescription(snapshot.room.description ?? '');
   setMinutes(snapshot.room.durationSeconds / 60);
  }
  settings.current = signature;
  setRoom(snapshot);
 };
 useEffect(() => {
  newest.current = -Infinity;
  lastLiveState.current = 0;
  notice.current = null;
  settings.current = '';
  setRoom(null); setConsent(false); setError('');
  if (!roomId) {
   settings.current = '';
   setTopic(''); setDescription(''); setMinutes(10); setCode(''); setInvite(null);
   return;
  }
 }, [roomId]);
 useEffect(() => {
  if (!roomId) return;
  const controller = new AbortController();
  let stopped = false;
  let failures = 0;
  let timer:ReturnType<typeof setTimeout>;
  const refresh = async () => {
   if (Date.now() - lastLiveState.current < 10000) { timer = setTimeout(refresh, 5000); return; }
   const version = revision.current;
   let delay = 5000;
   try { const snapshot = await roomRequest<RoomSnapshot>(auth.accessToken,`/rooms/${encodeURIComponent(roomId)}`,'GET',undefined,controller.signal); if (!stopped && !pending.current && version === revision.current) { apply(snapshot); setError(''); } failures = 0; }
   catch(e) {
    if (!stopped) message(e);
    delay = Math.max(Math.min(60000, 5000 * 2 ** Math.min(++failures, 4)), e instanceof RoomApiError ? e.retryAfterMs : 0);
    if (e instanceof RoomApiError && [401,403,404].includes(e.status)) return;
   }
   if (!stopped) timer = setTimeout(refresh,delay);
  };
  void refresh();
  return () => {stopped=true;controller.abort();clearTimeout(timer);};
 },[roomId]); // eslint-disable-line react-hooks/exhaustive-deps -- a renewed token must not reset consent or the invite code
 const sessionId = room?.session.id;
 const navigate = useNavigate();
 const liveState = room?.session.state;
 // FR-17: any sign that the debate is over deletes the cached text.
 useEffect(() => { if (sessionId && liveState && liveState !== 'active' && liveState !== 'waiting') removeSessionTranscript(sessionId); }, [sessionId, liveState]);
 // Hand both members to the live room as soon as the server reports the session active.
 useEffect(() => { if (liveState === 'active' && roomId) navigate(`/room/${encodeURIComponent(roomId)}`); }, [liveState, roomId, navigate]);
 useEffect(() => {
  if (!sessionId || !roomId) return;
  lastLiveState.current = 0;
  return subscribeSession(sessionId, auth.accessToken, snapshot => {
   if (snapshot.room.id === roomId && !pending.current) { lastLiveState.current = Date.now(); apply(snapshot); }
  });
 }, [sessionId, roomId]); // eslint-disable-line react-hooks/exhaustive-deps
 async function perform(task:()=>Promise<void>) {
  if (pending.current) return;
  pending.current=true; revision.current++; setBusy(true);setError('');
  try {await task();} catch(e) {message(e);} finally {pending.current=false;setBusy(false);}
 }
 const fields = <>
   <label className="grid gap-2 text-sm font-bold">Topic<input className={controlClass + " min-h-11"} required minLength={5} maxLength={200} value={topic} onChange={e=>setTopic(e.target.value)}/></label>
   <label className="grid gap-2 text-sm font-bold">Description<textarea className={controlClass + " min-h-24 py-2.5"} maxLength={2000} value={description} onChange={e=>setDescription(e.target.value)}/></label>
   <label className="grid gap-2 text-sm font-bold">Duration (minutes)<input className={controlClass + " min-h-11 max-w-36"} type="number" required min={2} max={30} step={1} value={minutes} onChange={e=>setMinutes(Number(e.target.value))}/></label>
 </>;
 const body = () => ({title:topic.trim(),description,durationSeconds:minutes*60});
 const open = (snapshot:RoomSnapshot) => {setInvite(snapshot.inviteCode ? {roomId:snapshot.room.id,code:snapshot.inviteCode} : null);setConsent(false);apply(snapshot);setParams({room:snapshot.room.id});};
 const me = room?.participants.find(p=>p.participantId===auth.userId);
 const creator = room?.room.creatorId===auth.userId;
 return <div className="space-y-5">
 {error && <p role="alert" className="room-error">{error}</p>}
 {!roomId ? <div className="grid items-start gap-5 tab:grid-cols-[1.2fr_1fr]">
 <form className="panel space-y-5" onSubmit={e=>{e.preventDefault();void perform(async()=>open(await roomRequest<RoomSnapshot>(auth.accessToken,'/rooms','POST',body())));}}>
   <h2 className="panel-title">Create a room</h2>
   <fieldset disabled={busy} className="space-y-4">{fields}<Button type="submit" className="w-full">Create room</Button></fieldset>
 </form>
 <form className="panel space-y-5" onSubmit={e=>{e.preventDefault();void perform(async()=>open(await roomRequest<RoomSnapshot>(auth.accessToken,'/rooms/join','POST',{inviteCode:code.trim()})));}}>
   <h2 className="panel-title">Join a room</h2>
   <label className="grid gap-2 text-sm font-bold">Invite code<input className={controlClass + " min-h-11 font-mono"} required pattern={'[A-Za-z0-9_\\-]{43}'} autoCapitalize="none" autoComplete="off" spellCheck={false} value={code} onChange={e=>setCode(e.target.value)} disabled={busy}/></label>
   <Button type="submit" className="w-full" disabled={busy}>Join room</Button>
 </form>
 </div> : !room ? <p role="status" className="room-notice">Loading room…</p> : <>
 <section className="panel space-y-5 [overflow-wrap:anywhere]">
   <header className="flex flex-wrap items-start justify-between gap-3">
     <div className="min-w-0 flex-1 basis-64">
       <h2 className="panel-title">{room.room.title}</h2>
       <p className="mt-1 text-sm leading-relaxed text-muted">{room.room.description}</p>
     </div>
     <p className="rounded-full bg-ink px-3 py-1.5 text-label font-bold text-white">
       {room.room.durationSeconds/60} minutes · <span className="text-accent">{room.session.state}</span>
     </p>
   </header>
   {invite?.roomId === room.room.id && room.session.state === 'waiting' &&
     <p className="rounded-lg bg-surface p-4 text-sm font-bold">Invite code: <code className="mt-1 block break-all select-all font-mono text-base">{invite.code}</code></p>}
   <ul aria-label="Participants" className="grid gap-3 sm:grid-cols-2">
     {[1,2].map(slot => {
       const p = room.participants.find(p => p.slot === slot);
       return <li key={slot} className="rounded-lg border border-line p-4">
         <p className="text-meta font-bold tracking-wide text-muted">Slot {slot}</p>
         {p ? <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
           <strong>{p.participantId === auth.userId ? 'You' : 'Opponent'}</strong>
           <span className={p.ready ? 'rounded-full bg-ink px-3 py-1 text-label font-bold text-accent' : 'rounded-full bg-sand px-3 py-1 text-label font-bold text-muted'}>
             {p.ready ? 'Ready' : 'Not ready'}
           </span>
           <span className="w-full text-sm text-muted">Connection · {p.connection}</span>
         </div> : <p className="mt-2 text-muted">Waiting for opponent</p>}
       </li>;
     })}
   </ul>
 </section>
 {['finishing','ended','cancelled'].includes(room.session.state) && <p className="room-notice">Evaluation {room.session.evaluationStatus} · <Link className="underline" to={'/sessions/' + room.session.id + '/result'}>View debate result</Link></p>}
 {me?.ready && ['waiting','active'].includes(room.session.state) && <DiscussionAudio key={room.session.id} sessionId={room.session.id} token={auth.accessToken} opponentId={room.participants.find(p => p.participantId !== auth.userId)?.participantId} active={room.session.state==='active'}/>}
 {room.session.state==='active' && <>
  {room.session.endsAt && <ServerTimer endsAt={room.session.endsAt} serverTime={room.session.serverTime}/>}
  <Button variant="danger" disabled={busy} onClick={() => {
   if (window.confirm('End the discussion for both participants?')) void perform(async () => apply(await roomRequest<RoomSnapshot>(auth.accessToken,`/sessions/${room.session.id}/finish`,'POST',{})));
  }}>End discussion</Button>
 </>}
 {room.session.state==='active' && <LiveTranscript key={'transcript-' + room.session.id}
   sessionId={room.session.id} accessToken={auth.accessToken} endsAt={room.session.endsAt} serverTime={room.session.serverTime}
   participants={room.participants.map(p => ({
     id: p.participantId, name: p.participantId === auth.userId ? 'Speaker' : 'Opponent',
     isYou: p.participantId === auth.userId, connection: p.connection === 'connected' ? 'connected' : 'disconnected',
     micMuted: false, speaking: false,
   }))} />}
 {room.session.state==='waiting' && <>
 <div className={creator ? "grid items-start gap-5 tab:grid-cols-[1fr_1.2fr]" : "grid gap-5"}>
 {creator && <form className="panel space-y-4" onSubmit={e=>{e.preventDefault();void perform(async()=>{apply(await roomRequest<RoomSnapshot>(auth.accessToken,`/rooms/${room.room.id}`,'PATCH',body()));setConsent(false);});}}>
   <h2 className="panel-title">Edit topic or duration</h2>
   <button type="button" className="min-h-7 text-sm font-bold underline underline-offset-4" onClick={()=>{setTopic(room.room.title);setDescription(room.room.description??'');setMinutes(room.room.durationSeconds/60);}}>Load current settings</button>
   <fieldset disabled={busy} className="space-y-4">{fields}<Button variant="outline" type="submit">Save changes</Button></fieldset>
 </form>}
 <section className="panel space-y-4 text-sm leading-relaxed text-muted">
   <h2 className="panel-title">Privacy and consent</h2>
   <p>One timed discussion with both microphones available. AI feedback can be wrong. Transcripts are temporary; speech text may be processed by external transcription and AI services. With external scoring enabled, the selected provider receives speech text under its own retention policy. While a debate is live this browser keeps a temporary copy of the transcript; it is deleted when the debate ends or you sign out and expires 5 minutes after the end, but cannot be deleted while the browser is closed. Scores, feedback, claim paraphrases and source citations remain in private history.</p>
 {(room.requiredConsentVersion === 'privacy-groq-v1' || room.requiredConsentVersion === 'privacy-groq-evidence-v1') && <p>Groq processes microphone audio in short chunks for transcription and receives the pseudonymous debate text for AI scoring. Groq is an external provider; inference zero-data retention is enabled, and usage metadata is retained. Processing may occur outside your country. Scores may be unavailable if the free quota is reached.</p>}
 {room.requiredConsentVersion === 'privacy-groq-evidence-v1' && <p>After the debate, ROOM may send paraphrased public factual search queries and public publisher URLs to DeepSeek Search and Fetch. DeepSeek is an external provider with its own retention policy; no audio, full transcript or account identifiers are sent to DeepSeek. Up to five claims receive AI-assisted source assessments when the monthly budget permits. This is separate from scores and may be wrong or unavailable.</p>}
 {room.requiredConsentVersion === 'privacy-evidence-v2' && <p>For eligible factual claims, ROOM may send a fixed public search query and a reviewed publisher URL to DeepSeek. Search and Fetch receive no speech or account identifiers. The verified citation and access time appear in your private results.</p>}
   <label className="flex cursor-pointer items-start gap-3 rounded-lg bg-surface p-4 font-bold text-ink"><input type="checkbox" className="mt-0.5 size-5 shrink-0" checked={consent} onChange={e=>setConsent(e.target.checked)} disabled={busy}/> I have reviewed the topic, duration and processing notice and consent.</label>
 </section>
 </div>
 <div className="flex flex-wrap items-center gap-3">
 <Button variant={me?.ready ? "outline" : "primary"} disabled={busy||(!me?.ready&&!consent)} onClick={()=>void perform(async()=>apply(await roomRequest<RoomSnapshot>(auth.accessToken,`/rooms/${room.room.id}/ready`,'POST',{ready:!me?.ready,consentVersion:room.requiredConsentVersion ?? 'privacy-v1'})))}>{me?.ready?'Withdraw readiness':'Ready'}</Button>
 {creator && <Button variant="accent" disabled={busy || room.participants.length !== 2 || room.participants.some(p => !p.ready || p.connection !== 'connected')} onClick={() => void perform(async () => apply(await roomRequest<RoomSnapshot>(auth.accessToken,`/rooms/${room.room.id}/start`,'POST',{})))}>Start discussion</Button>}
 <Button variant="danger" className="sm:ml-auto" disabled={busy} onClick={()=>void perform(async()=>{await roomRequest<void>(auth.accessToken,`/rooms/${room.room.id}/leave`,'POST',{});setInvite(null);setParams({});setRoom(null);})}>{creator?'Cancel and leave':'Leave room'}</Button>
 </div>
 </>}
 </>}
 </div>;
}
