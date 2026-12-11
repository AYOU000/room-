import { afterEach, describe, expect, it, vi } from 'vitest';
import { refreshSessionRequest } from './auth-api';
import { getAuthSession, setAuthSession } from './auth-session';
import { roomRequest } from './room-api';
import { subscribeSession } from './session-events';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const user = { id: 'u1', email: 'a@room.dev', displayName: 'A' };

describe('access token renewal during a debate', () => {
  afterEach(() => { setAuthSession(null); document.cookie = 'room_csrf_token=; max-age=0'; vi.unstubAllGlobals(); });

  const signIn = () => { document.cookie = 'room_csrf_token=csrf'; setAuthSession({ userId: 'u1', accessToken: 'old' }); };

  it('sends one refresh for concurrent callers so the token family is not revoked', async () => {
    signIn();
    const fetchMock = vi.fn(async () => json({ accessToken: 'new', user }));
    vi.stubGlobal('fetch', fetchMock);
    await Promise.all([refreshSessionRequest(), refreshSessionRequest(), refreshSessionRequest()]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getAuthSession()?.accessToken).toBe('new');
  });

  it('does not let another account in the shared cookie take over this tab', async () => {
    signIn();
    vi.stubGlobal('fetch', vi.fn(async () => json({ accessToken: 'other', user: { ...user, id: 'u2' } })));
    expect(await refreshSessionRequest()).toBeNull();
    expect(getAuthSession()).toMatchObject({ userId: 'u1', accessToken: 'old' });
  });

  it('renews once and retries a request refused with 401', async () => {
    signIn();
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith('/api/auth/refresh')) return json({ accessToken: 'new', user });
      return (init.headers as Record<string, string>).Authorization === 'Bearer new' ? json({ ok: true }) : json({}, 401);
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(roomRequest('old', '/rooms/r')).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('reopens the event socket with the newer token when the server expires the old one', () => {
    vi.useFakeTimers();
    const sockets: { sent: string[]; onopen?: () => void; onclose?: (e: { code: number }) => void }[] = [];
    vi.stubGlobal('WebSocket', class {
      sent: string[] = [];
      constructor() { sockets.push(this as never); }
      send(data: string) { this.sent.push(data); }
      close() {}
    });
    signIn();
    const stop = subscribeSession('s', 'old', () => {});
    sockets[0]!.onopen!();
    setAuthSession({ userId: 'u1', accessToken: 'new' });
    sockets[0]!.onclose!({ code: 1008 });
    vi.advanceTimersByTime(300);
    sockets[1]!.onopen!();
    expect(sockets[1]!.sent[0]).toContain('Bearer new');
    stop();
    vi.useRealTimers();
  });
});
