import { Button } from '../components/Button';
import { controlClass } from '../components/Field';
import { useSessionAudio } from '../lib/SessionAudioLayout';

type Props = { token: string; sessionId: string; active: boolean; opponentId?: string };

/** Minimal lobby audio control (preflight). The live room uses useDiscussionAudio with MicControls. */
export function DiscussionAudio(props: Props) {
  const a = useSessionAudio(props);
  const connected = a.status === 'connected';
  return <section aria-label="Discussion audio" className="panel flex flex-wrap items-center gap-3">
    <p className="w-full font-bold" role="status">{connected ? 'Microphone connected' : a.enabled ? 'Connecting audio…' : 'Audio disconnected'}</p>
    {a.error && <p className="room-error w-full" role="alert">{a.error}</p>}
    <Button variant="outline" onClick={() => (a.enabled ? a.stop() : a.start())}>{a.enabled ? 'Disconnect audio' : 'Connect microphone'}</Button>
    {a.devices.length > 0 && <label className="grid min-w-0 gap-1 text-label font-bold"> Microphone <select className={controlClass + " min-h-11"} value={a.device} onChange={e => a.setDevice(e.target.value)}>
      <option value="">System default</option>{a.devices.filter(d => d.deviceId !== 'default').map(d => <option key={d.deviceId} value={d.deviceId}>{d.label || 'Microphone'}</option>)}
    </select></label>}
    {props.active && connected && <><Button variant="outline" onClick={() => void a.toggleMute()}>{a.muted ? 'Unmute' : 'Mute'}</Button> <Button variant="outline" onClick={a.startPlayback}>Enable playback</Button></>}

  </section>;
}
