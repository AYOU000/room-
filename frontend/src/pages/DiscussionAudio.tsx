import { useEffect, useRef, useState } from 'react';
import { Room, RoomEvent, Track, createLocalAudioTrack, type RemoteTrackPublication, type RemoteParticipant, type LocalAudioTrack } from 'livekit-client';
import { roomRequest } from '../lib/room-api';

type Props = { token: string; sessionId: string; active: boolean; opponentId?: string };
type Grant = { token: string; serverUrl: string; grantMode: 'preflight' | 'active' };

export function DiscussionAudio({ token, sessionId, active, opponentId }: Props) {
  const [enabled, setEnabled] = useState(false);
  const [connected, setConnected] = useState(false);
  const [muted, setMuted] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [device, setDevice] = useState('');
  const [error, setError] = useState('');
  const audio = useRef<HTMLDivElement>(null);
  const microphone = useRef<LocalAudioTrack | null>(null);
  const current = useRef<Room | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const room = new Room();
    current.current = room;
    const abort = new AbortController();
    let track: LocalAudioTrack | undefined;
    const path = '/sessions/' + sessionId;
    const preflight = (ready: boolean) => roomRequest(token, path + '/audio-preflight', 'POST', { microphoneReady: ready }, abort.signal);
    const subscribe = (publication: RemoteTrackPublication, owner: RemoteParticipant) => {
      if (active && owner.identity === opponentId && publication.source === Track.Source.Microphone && publication.kind === Track.Kind.Audio)
        publication.setSubscribed(true);
    };
    room.on(RoomEvent.TrackPublished, subscribe);
    room.on(RoomEvent.TrackSubscribed, (remote, publication) => {
      if (publication.source === Track.Source.Microphone && remote.kind === Track.Kind.Audio)
        audio.current?.appendChild(remote.attach());
    });
    room.on(RoomEvent.TrackUnsubscribed, remote => remote.detach().forEach(el => el.remove()));
    room.on(RoomEvent.Disconnected, () => {
      if (!abort.signal.aborted) { setError('Audio disconnected. Connect again to resume.'); setEnabled(false); }
    });
    async function connect() {
      const grant = await roomRequest<Grant>(token, path + '/media-token', 'POST', {}, abort.signal);
      if (abort.signal.aborted) return;
      await room.connect(grant.serverUrl, grant.token, { autoSubscribe: false });
      room.remoteParticipants.forEach(peer => peer.trackPublications.forEach(pub => subscribe(pub, peer)));
      if (abort.signal.aborted) { await room.disconnect(); return; }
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
      if (grant.grantMode === 'active') await room.localParticipant.publishTrack(track, { source: Track.Source.Microphone });
      else await preflight(true);
      if (abort.signal.aborted) return;
      setConnected(true);
      setDevices(await Room.getLocalDevices('audioinput', false));
    }
    void connect().catch(() => {
      if (!abort.signal.aborted) { setError('Audio connection failed. Allow microphone access, check the device, and try again.'); setEnabled(false); }
    });
    return () => {
      abort.abort(); track?.stop(); microphone.current = null; current.current = null;
      room.removeAllListeners(); void room.disconnect(); audio.current?.replaceChildren();
      setConnected(false); setMuted(false);
    };
  }, [enabled, active, token, sessionId, device, opponentId]);
  return <section aria-label="Discussion audio" className="space-y-2">
    <p role="status">{connected ? 'Microphone connected' : enabled ? 'Connecting audio…' : 'Audio disconnected'}</p>
    {error && <p role="alert">{error}</p>}
    <button onClick={() => { setError(''); setEnabled(!enabled); }}>{enabled ? 'Disconnect audio' : 'Connect microphone'}</button>
    {devices.length > 0 && <label> Microphone <select value={device} onChange={e => setDevice(e.target.value)}>
      <option value="">System default</option>{devices.filter(d => d.deviceId !== 'default').map(d => <option key={d.deviceId} value={d.deviceId}>{d.label || 'Microphone'}</option>)}
    </select></label>}
    {active && connected && <><button onClick={async () => {
      const track = microphone.current;
      if (!track) return;
      try { if (track.isMuted) await track.unmute(); else await track.mute(); setMuted(track.isMuted); }
      catch { setError('Could not change microphone state.'); }
    }}>{muted ? 'Unmute' : 'Mute'}</button> <button onClick={() => void current.current?.startAudio().catch(() => setError('Audio playback is blocked.'))}>Enable playback</button></>}
    <div ref={audio}/>
  </section>;
}
