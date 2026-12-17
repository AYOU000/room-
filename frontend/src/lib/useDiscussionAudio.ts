import { useEffect, useRef, useState } from 'react';
import { Room, RoomEvent, Track, createLocalAudioTrack, type RemoteTrackPublication, type RemoteParticipant, type LocalAudioTrack } from 'livekit-client';
import { roomRequest } from './room-api';

export type AudioOptions = { token: string; sessionId: string; active: boolean; opponentId?: string; autoReconnect?: boolean };
type Grant = { token: string; serverUrl: string; grantMode: 'preflight' | 'active' };
export type AudioStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting';

/**
 * Microphone-only LiveKit connection for one session member.
 * - preflight grant: connect, verify a live local mic, report readiness (no publish)
 * - active grant: publish own mic, subscribe only to the opponent's mic
 * Failure outcomes are surfaced, never hidden: blocked permission, ended device, media disconnect.
 */
export function useDiscussionAudio({ token, sessionId, active, opponentId, autoReconnect = false }: AudioOptions) {
  const [enabled, setEnabled] = useState(false);
  const [status, setStatus] = useState<AudioStatus>('idle');
  const [muted, setMuted] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [device, setDevice] = useState('');
  const [error, setError] = useState('');
  const [blocked, setBlocked] = useState(false);
  const [speaking, setSpeaking] = useState<string[]>([]);
  const [opponentMuted, setOpponentMuted] = useState(false);
  const [room, setRoom] = useState<Room | null>(null);
  const [attempt, setAttempt] = useState(0);
  const audio = useRef<HTMLDivElement>(null);
  const microphone = useRef<LocalAudioTrack | null>(null);
  const latest = useRef({token, active, opponentId, autoReconnect});
  latest.current = {token, active, opponentId, autoReconnect};
  useEffect(() => {
    if (!enabled || !sessionId) { setStatus('idle'); return; }
    const lk = new Room();
    const abort = new AbortController();
    let track: LocalAudioTrack | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    setStatus(attempt > 0 ? 'reconnecting' : 'connecting');
    const path = '/sessions/' + sessionId;
    const preflight = (ready: boolean) => roomRequest(latest.current.token, path + '/audio-preflight', 'POST', { microphoneReady: ready }, abort.signal);
    const refreshDevices = () => void Room.getLocalDevices('audioinput', false).then(list => { if (!abort.signal.aborted) setDevices(list); }).catch(() => {});
    const subscribe = (publication: RemoteTrackPublication, owner: RemoteParticipant) => {
      if (latest.current.active && owner.identity === latest.current.opponentId && publication.source === Track.Source.Microphone && publication.kind === Track.Kind.Audio)
        publication.setSubscribed(true);
    };
    let publishing = false;
    async function publish() {
      const local = lk.localParticipant;
      if (!local.permissions?.canPublish || !track || abort.signal.aborted || publishing ||
          [...local.trackPublications.values()].some(pub => pub.track === track)) return;
      publishing = true;
      try { await local.publishTrack(track, {source: Track.Source.Microphone}); }
      finally { publishing = false; }
    }
    lk.on(RoomEvent.ParticipantPermissionsChanged, (_previous, participant) => {
      if (participant === lk.localParticipant) {
        void publish().catch(() => { if (!abort.signal.aborted) setError('Microphone preparation failed. Reconnect audio.'); });
        lk.remoteParticipants.forEach(peer => peer.trackPublications.forEach(pub => subscribe(pub, peer)));
      }
    });
    lk.on(RoomEvent.TrackPublished, subscribe);
    lk.on(RoomEvent.TrackSubscribed, (remote, publication) => {
      if (publication.source === Track.Source.Microphone && remote.kind === Track.Kind.Audio)
        audio.current?.appendChild(remote.attach());
    });
    lk.on(RoomEvent.TrackUnsubscribed, remote => remote.detach().forEach(el => el.remove()));
    lk.on(RoomEvent.ActiveSpeakersChanged, speakers => setSpeaking(speakers.map(s => s.identity)));
    lk.on(RoomEvent.MediaDevicesChanged, refreshDevices);
    lk.on(RoomEvent.TrackMuted, (pub, who) => { if (who.identity === latest.current.opponentId && pub.source === Track.Source.Microphone) setOpponentMuted(true); });
    lk.on(RoomEvent.TrackUnmuted, (pub, who) => { if (who.identity === latest.current.opponentId && pub.source === Track.Source.Microphone) setOpponentMuted(false); });
    lk.on(RoomEvent.Reconnecting, () => setStatus('reconnecting'));
    lk.on(RoomEvent.Reconnected, () => setStatus('connected'));
    lk.on(RoomEvent.Disconnected, () => {
      if (abort.signal.aborted) return;
      if (latest.current.autoReconnect) { setStatus('reconnecting'); retry = setTimeout(() => setAttempt(a => a + 1), 2000); }
      else { setError('Audio disconnected. Connect again to resume.'); setEnabled(false); }
    });
    async function connect() {
      const grant = await roomRequest<Grant>(latest.current.token, path + '/media-token', 'POST', {}, abort.signal);
      if (abort.signal.aborted) return;
      await lk.connect(grant.serverUrl, grant.token, { autoSubscribe: false });
      lk.remoteParticipants.forEach(peer => peer.trackPublications.forEach(pub => subscribe(pub, peer)));
      if (abort.signal.aborted) { await lk.disconnect(); return; }
      track = await createLocalAudioTrack(device ? { deviceId: { exact: device } } : {});
      if (abort.signal.aborted) { track.stop(); return; }
      microphone.current = track;
      track.mediaStreamTrack.onended = () => {
        if (abort.signal.aborted) return;
        void preflight(false).catch(() => {});
        setError('Microphone disconnected. Select a microphone and reconnect.');
        setEnabled(false);
      };
      if (track.mediaStreamTrack.readyState !== 'live') throw new Error('Microphone unavailable.');
      await publish();
      await preflight(true);
      if (abort.signal.aborted) return;
      setBlocked(false); setError(''); setStatus('connected'); setRoom(lk);
      refreshDevices();
    }
    void connect().catch((e: unknown) => {
      if (abort.signal.aborted) return;
      const denied = e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
      setBlocked(denied);
      setError(denied ? 'Microphone blocked. Allow microphone access in the browser, then try again.'
        : 'Audio connection failed. Check the microphone and network, and try again.');
      setEnabled(false);
    });
    return () => {
      abort.abort(); clearTimeout(retry); track?.stop(); microphone.current = null;
      lk.removeAllListeners(); void lk.disconnect(); audio.current?.replaceChildren();
      setRoom(null); setMuted(false); setSpeaking([]);
    };
    // `token` is deliberately omitted: renewing it every few minutes must not drop the call.
  }, [enabled, attempt, sessionId, device]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (active) room?.remoteParticipants.forEach(peer => peer.trackPublications.forEach(pub => {
      if (peer.identity === opponentId && pub.source === Track.Source.Microphone && pub.kind === Track.Kind.Audio) pub.setSubscribed(true);
    }));
  }, [active, opponentId, room]);
  async function toggleMute() {
    const track = microphone.current;
    if (!track) return;
    try { if (track.isMuted) await track.unmute(); else await track.mute(); setMuted(track.isMuted); }
    catch { setError('Could not change microphone state.'); }
  }
  const start = () => { setError(''); setAttempt(0); setEnabled(true); };
  const stop = () => setEnabled(false);
  const startPlayback = () => void room?.startAudio().catch(() => setError('Audio playback is blocked.'));
  return { enabled, status, muted, opponentMuted, devices, device, setDevice, error, blocked, speaking, room, audio, start, stop, toggleMute, startPlayback };
}
