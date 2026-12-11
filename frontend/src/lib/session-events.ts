import { API_URL } from './config';
import { refreshSessionRequest } from './auth-api';
import { freshToken, getAuthSession } from './auth-session';
import type { RoomSnapshot } from './room-api';

// Full snapshots reconcile gaps. The lobby also reads HTTP state on mount and while disconnected.
// Transcript segments travel on the same socket but are consumed by features/debate-room/liveTranscript.
export function subscribeSession(id: string, token: string, apply: (snapshot: RoomSnapshot) => void) {
  const url = new URL(API_URL + '/api/events', window.location.origin);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  let socket: WebSocket;
  let retry: ReturnType<typeof setTimeout>;
  let stopped = false;
  let lastSequence = 0;
  let sent = token;
  let renewed = false;
  function connect() {
    socket = new WebSocket(url);
    socket.onopen = () => { sent = freshToken(token); socket.send(JSON.stringify({ session_id: id, authorization: 'Bearer ' + sent })); };
    socket.onmessage = ({ data }) => {
      let event;
      try { event = JSON.parse(data); } catch { return; }
      if (stopped || event?.session_id !== id || !Number.isSafeInteger(event.sequence) || event.sequence <= lastSequence) return;
      if (event.type === 'session.state' && event.payload?.session?.id === id) {
        lastSequence = event.sequence;
        renewed = false;
        apply(event.payload);
      }
    };
    socket.onclose = ({code}) => {
      if (stopped) return;
      if (code !== 1008) retry = setTimeout(connect, 1500);
      // 1008 also means the token this socket opened with has expired: reconnect if there is a newer one.
      else if (freshToken(token) !== sent) retry = setTimeout(connect, 250);
      else if (!renewed && getAuthSession()) {
        renewed = true; // once per good connection, so a real refusal cannot loop
        void refreshSessionRequest().then(next => { if (next && !stopped) connect(); });
      }
    };
  }
  connect();
  return () => { stopped = true; clearTimeout(retry); socket.onopen = null; socket.close(); };
}
