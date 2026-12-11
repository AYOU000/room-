import { useEffect, useState } from 'react';
import { getAuthSession } from '../../lib/auth-session';
import { subscribeTranscript } from './liveTranscript';
import { CACHE_GRACE_MS, readTranscript, removeSessionTranscript, writeTranscript } from './transcriptCache';
import { TranscriptPanel } from './TranscriptPanel';
import type { RoomParticipant, TranscriptSegment } from './types';

type View = { segments: TranscriptSegment[]; degraded: boolean };

/** Mount only while the server reports the session active (FR-16). */
export function LiveTranscript({ sessionId, accessToken, participants, endsAt, serverTime }: {
  sessionId: string;
  accessToken: string;
  participants: RoomParticipant[];
  endsAt?: string | null;
  serverTime?: string;
}) {
  const [view, setView] = useState<View | null>(null);
  const [cacheFailed, setCacheFailed] = useState(false);
  useEffect(() => {
    const accountId = getAuthSession()?.userId;
    // Without a server deadline there is no safe expiry, so nothing is cached.
    const remaining = endsAt && serverTime ? Date.parse(endsAt) - Date.parse(serverTime) : NaN;
    const expiresAt = Number.isFinite(remaining) ? Date.now() + Math.max(0, remaining) + CACHE_GRACE_MS : null;
    const cached = accountId ? readTranscript(accountId, sessionId) : null;
    setView(cached?.length ? { segments: cached, degraded: false } : null);
    setCacheFailed(false);
    return subscribeTranscript(sessionId, accessToken, next => {
      setView(next);
      // The account may have signed out in the meantime: never write for it again.
      if (next && accountId && expiresAt && getAuthSession()?.userId === accountId) {
        setCacheFailed(!writeTranscript(accountId, sessionId, expiresAt, next.segments));
      }
    }, () => removeSessionTranscript(sessionId));
    // A renewed token must not restart the feed (roomRequest and the socket read the newest one).
  }, [sessionId]); // eslint-disable-line react-hooks/exhaustive-deps

  return view ? <TranscriptPanel {...view} participants={participants} cacheFailed={cacheFailed} /> : null;
}
