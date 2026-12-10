import { API_URL } from './config';
import type { RoomSnapshot } from './room-api';
import { parseRevision, type TranscriptRevision } from './transcript';

// Full snapshots reconcile gaps. The lobby also reads HTTP state on mount and while disconnected.
// Transcript revisions are idempotent per segment (see ./transcript), so gaps there need no refetch:
// the server replays its live buffer on every (re)subscription.
export function subscribeSession(id: string, token: string, apply: (snapshot: RoomSnapshot) => void,
  onTranscript?: (revision: TranscriptRevision) => void) {
  const url = new URL(API_URL + '/api/events', window.location.origin);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  let socket: WebSocket;
  let retry: ReturnType<typeof setTimeout>;
  let stopped = false;
  let lastSequence = 0;
  function connect() {
    socket = new WebSocket(url);
    socket.onopen = () => socket.send(JSON.stringify({ session_id: id, authorization: 'Bearer ' + token }));
    socket.onmessage = ({ data }) => {
      let event;
      try { event = JSON.parse(data); } catch { return; }
      if (stopped || event?.session_id !== id || !Number.isSafeInteger(event.sequence) || event.sequence <= lastSequence) return;
      if (event.type === 'session.state' && event.payload?.session?.id === id) {
        lastSequence = event.sequence;
        apply(event.payload);
      } else if (event.type === 'transcript.revision' && onTranscript) {
        const revision = parseRevision(event.payload);
        if (!revision) return;
        lastSequence = event.sequence;
        onTranscript(revision);
      }
    };
    socket.onclose = ({code}) => {
      if (!stopped && code !== 1008) retry = setTimeout(connect, 1500);
    };
  }
  connect();
  return () => { stopped = true; clearTimeout(retry); socket.onopen = null; socket.close(); };
}
