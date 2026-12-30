import { afterEach, describe, expect, it, vi } from 'vitest';
import { setAuthSession } from '../../lib/auth-session';
import { subscribeSession } from '../../lib/session-events';
import { subscribeTranscript } from './liveTranscript';

class Socket {
  static all: Socket[] = [];
  onopen?: () => void;
  onclose?: (event: { code: number }) => void;
  onmessage?: (event: { data: string }) => void;
  send = vi.fn();
  close = vi.fn((code = 1000) => this.onclose?.({ code }));
  constructor() { Socket.all.push(this); }
  event(type: string, sequence: number, payload: unknown) {
    this.onmessage?.({ data: JSON.stringify({ session_id: 'room', sequence, type, payload }) });
  }
}

const session = (state = 'active') => ({ session: { state, transcriptStatus: 'capturing' } });
const line = (text: string, revision: number, isFinal: boolean) => ({
  sessionId: 'room', segmentId: 'line', participantId: 'speaker', attributionStatus: 'verified',
  startMs: 0, endMs: 10, text, revision, isFinal,
});

function arrange() {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', Socket);
  let respond!: (response: Response) => void;
  const fetch = vi.fn(() => new Promise<Response>(resolve => { respond = resolve; }));
  vi.stubGlobal('fetch', fetch);
  const update = vi.fn();
  const stop = subscribeTranscript('room', 'test-token', update);
  const receiveSnapshot = () => respond(new Response(JSON.stringify({
    sequence: 1, status: 'capturing', segments: [line('partial', 0, false)],
  })));
  const finishRefresh = () => respond(Response.json({ accessToken: 'renewed', user: { id: 'speaker' } }));
  return { stop, update, fetch, ws: Socket.all[0]!, receiveSnapshot, finishRefresh };
}

function signIn() {
  setAuthSession({ userId: 'speaker', accessToken: 'test-token' });
  document.cookie = 'room_csrf_token=synthetic; path=/';
}

afterEach(() => {
  setAuthSession(null);
  document.cookie = 'room_csrf_token=; Max-Age=0; path=/';
  Socket.all = [];
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('live transcript client', () => {
  it('authenticates, merges events after the snapshot watermark, and protects finalized text', async () => {
    const { ws, stop, update, receiveSnapshot } = arrange();
    ws.onopen?.();
    expect(ws.send).toHaveBeenCalledWith(JSON.stringify({ authorization: 'Bearer test-token', session_id: 'room' }));
    ws.event('session.state', 1, session());
    ws.event('transcript.segment', 2, line('final', 1, true));
    receiveSnapshot();
    await vi.advanceTimersByTimeAsync(0);
    ws.event('transcript.segment', 3, line('late partial', 2, false));
    expect(update).toHaveBeenLastCalledWith(expect.objectContaining({
      segments: [expect.objectContaining({ text: 'final', participantId: 'speaker' })],
    }));
    stop();
  });

  it('recovers both feeds when the transcript closes before the room token refresh completes', async () => {
    signIn();
    const { ws, stop, update, fetch, receiveSnapshot, finishRefresh } = arrange();
    const stopRoom = subscribeSession('room', 'test-token', vi.fn());
    try {
      ws.onopen?.();
      Socket.all[1]!.onopen?.();
      ws.event('session.state', 1, session());
      receiveSnapshot();
      await vi.advanceTimersByTimeAsync(0);
      Socket.all[1]!.close(1008);
      ws.close(1008);
      expect(update).toHaveBeenLastCalledWith(null);
      expect(fetch).toHaveBeenCalledTimes(2); // One snapshot and one shared rotation.
      finishRefresh();
      await vi.advanceTimersByTimeAsync(1500);
      expect(Socket.all).toHaveLength(4);
      for (const next of Socket.all.slice(2)) {
        next.onopen?.();
        expect(JSON.parse(next.send.mock.calls[0]![0]).authorization).toBe('Bearer renewed');
        next.event('session.state', 5, session());
        next.event('transcript.segment', 6, line('recovered', 1, true));
      }
      expect(fetch).toHaveBeenCalledTimes(3);
      receiveSnapshot();
      await vi.advanceTimersByTimeAsync(0);
      expect(update.mock.lastCall![0].segments).toMatchObject([{ text: 'recovered' }]);
    } finally {
      stopRoom();
      stop();
    }
  });

  it('does not loop on a policy refusal after renewing once', async () => {
    signIn();
    const { ws, stop, fetch, finishRefresh } = arrange();
    ws.onopen?.();
    ws.close(1008);
    finishRefresh();
    await vi.advanceTimersByTimeAsync(0);
    const retry = Socket.all[1]!;
    retry.onopen?.();
    retry.close(1008);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(Socket.all).toHaveLength(2);
    stop();
  });

  it.each(['stop', 'pagehide', 'sign out', 'account switch'])(
    'ignores a late refresh after %s', async action => {
      signIn();
      const { ws, stop, finishRefresh } = arrange();
      ws.onopen?.();
      ws.close(1008);
      if (action === 'stop') stop();
      if (action === 'pagehide') window.dispatchEvent(new Event('pagehide'));
      if (action === 'sign out') setAuthSession(null);
      if (action === 'account switch') setAuthSession({ userId: 'other', accessToken: 'another' });
      finishRefresh();
      await vi.advanceTimersByTimeAsync(20_000);
      expect(Socket.all).toHaveLength(1);
      stop();
    },
  );

  it('marks both authenticated speakers for overlapping ranges and excludes touching endpoints', async () => {
    const { ws, stop, update, receiveSnapshot } = arrange();
    ws.event('session.state', 1, session());
    receiveSnapshot();
    await vi.advanceTimersByTimeAsync(0);
    const other = { ...line('second speaker', 0, true), segmentId: 'other', participantId: 'guest' };
    ws.event('transcript.segment', 2, { ...other, startMs: 5, endMs: 12 });
    ws.event('transcript.segment', 3, { ...other, segmentId: 'later', startMs: 10, endMs: 15 });
    const { segments } = update.mock.lastCall![0];
    expect(segments.map((s: { overlapping?: boolean }) => Boolean(s.overlapping))).toEqual([true, true, false]);
    stop();
  });

  it('clears on a sequence gap and reconnects with a fresh snapshot', async () => {
    const { ws, stop, update, fetch, receiveSnapshot } = arrange();
    ws.event('session.state', 1, session());
    receiveSnapshot();
    await vi.advanceTimersByTimeAsync(0);
    ws.event('transcript.segment', 3, line('gap', 1, true));
    expect(update).toHaveBeenLastCalledWith(null);
    await vi.advanceTimersByTimeAsync(500);
    Socket.all[1]?.event('session.state', 4, session());
    expect(fetch).toHaveBeenCalledTimes(2);
    stop();
  });

  it('aborts a pending snapshot and prevents late text after terminal state', async () => {
    const { ws, update, receiveSnapshot } = arrange();
    ws.event('session.state', 1, session());
    ws.event('session.state', 2, session('finishing'));
    receiveSnapshot();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(update.mock.calls).toEqual([[null]]);
    expect(Socket.all).toHaveLength(1);
  });
  it('drops the transcript when navigating away and reloads it when the page returns', async () => {
    const { ws, stop, update, fetch, receiveSnapshot } = arrange();
    ws.event('session.state', 1, session());
    receiveSnapshot();
    await vi.advanceTimersByTimeAsync(0);
    window.dispatchEvent(new Event('pagehide'));
    expect(update).toHaveBeenLastCalledWith(null);
    expect(ws.close).toHaveBeenCalled();
    window.dispatchEvent(new Event('pageshow'));
    Socket.all[1]?.event('session.state', 4, session());
    expect(fetch).toHaveBeenCalledTimes(2);
    stop();
  });

  it('drops a pending response after authenticated view unmount', async () => {
    const { ws, stop, update, receiveSnapshot } = arrange();
    ws.event('session.state', 1, session());
    stop();
    receiveSnapshot();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(update).not.toHaveBeenCalled();
    expect(Socket.all).toHaveLength(1);
  });
});
