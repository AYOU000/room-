import { useDiscussionAudio } from '../lib/useDiscussionAudio';

type Props = { token: string; sessionId: string; active: boolean; opponentId?: string };

/** Minimal lobby audio control (preflight). The live room uses useDiscussionAudio with MicControls. */
export function DiscussionAudio(props: Props) {
  const a = useDiscussionAudio(props);
  const connected = a.status === 'connected';
  return <section aria-label="Discussion audio" className="space-y-2">
    <p role="status">{connected ? 'Microphone connected' : a.enabled ? 'Connecting audio…' : 'Audio disconnected'}</p>
    {a.error && <p role="alert">{a.error}</p>}
    <button onClick={() => (a.enabled ? a.stop() : a.start())}>{a.enabled ? 'Disconnect audio' : 'Connect microphone'}</button>
    {a.devices.length > 0 && <label> Microphone <select value={a.device} onChange={e => a.setDevice(e.target.value)}>
      <option value="">System default</option>{a.devices.filter(d => d.deviceId !== 'default').map(d => <option key={d.deviceId} value={d.deviceId}>{d.label || 'Microphone'}</option>)}
    </select></label>}
    {props.active && connected && <><button onClick={() => void a.toggleMute()}>{a.muted ? 'Unmute' : 'Mute'}</button> <button onClick={a.startPlayback}>Enable playback</button></>}
    <div ref={a.audio}/>
  </section>;
}
