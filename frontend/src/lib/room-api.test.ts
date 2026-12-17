import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getAuthSession, setAuthSession } from './auth-session';
import { roomRequest } from './room-api';

const expired = () => Response.json({error:{code:'UNAUTHENTICATED'}},{status:401});
const renewed = () => Response.json({accessToken:'new-token',user:{id:'alice',email:'alice@example.test',displayName:'Alice'}});
beforeEach(() => {
 setAuthSession({userId:'alice',accessToken:'old-token'});
 document.cookie = 'room_csrf_token=synthetic-csrf; path=/';
});
afterEach(() => {
 setAuthSession(null);
 document.cookie = 'room_csrf_token=; max-age=0; path=/';
});
it('refreshes once for concurrent expired requests, then retries with the rotated token', async () => {
 let resolveRefresh!: (response: Response) => void;
 const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
  if (url.endsWith('/auth/refresh')) return new Promise<Response>(resolve => {resolveRefresh = resolve;});
  return (init.headers as Record<string,string>).Authorization === 'Bearer new-token' ? Response.json({ok:true}) : expired();
 });
 vi.stubGlobal('fetch', fetchMock);
 const requests = [roomRequest('old-token','/sessions/one/result'), roomRequest('old-token','/rooms/two')];
 await vi.waitFor(() => expect(resolveRefresh).toBeTypeOf('function'));
 resolveRefresh(renewed());
 expect(await Promise.all(requests)).toEqual([{ok:true},{ok:true}]);
 const refreshes = fetchMock.mock.calls.filter(([url]) => url.endsWith('/auth/refresh'));
 expect(refreshes).toHaveLength(1);
 expect(refreshes[0][1]).toMatchObject({credentials:'include',headers:{'x-csrf-token':'synthetic-csrf'}});
 expect(getAuthSession()?.accessToken).toBe('new-token');
});
it.each([403,404,429,503])('does not refresh or replay on HTTP %i', async status => {
 vi.stubGlobal('fetch',vi.fn(async () => Response.json({error:{code:'REQUEST_FAILED'}},{status,headers:{'Retry-After':'60'}})));
 await expect(roomRequest('old-token','/sessions/one/result')).rejects.toMatchObject({status,retryAfterMs:60000});
 expect(fetch).toHaveBeenCalledTimes(1);
});
it('stops after a single retry when a refreshed token is rejected', async () => {
 vi.stubGlobal('fetch',vi.fn(async (url: string) => url.endsWith('/auth/refresh') ? renewed() : expired()));
 await expect(roomRequest('old-token','/sessions/one/result')).rejects.toMatchObject({status:401});
 expect(fetch).toHaveBeenCalledTimes(3);
});
it.each(['logout','switch','abort'])('does not restore or retry the old session after %s', async action => {
 let resolveRefresh!: (response: Response) => void;
 vi.stubGlobal('fetch',vi.fn(async (url: string) => url.endsWith('/auth/refresh') ?
  new Promise<Response>(resolve => {resolveRefresh = resolve;}) : expired()));
 const controller = new AbortController();
 const result = roomRequest('old-token','/sessions/one/result','GET',undefined,controller.signal).catch(error => error);
 await vi.waitFor(() => expect(resolveRefresh).toBeTypeOf('function'));
 if (action === 'abort') controller.abort();
 else setAuthSession(action === 'logout' ? null : {userId:'bob',accessToken:'bob-token'});
 resolveRefresh(renewed());
 expect(await result).toBeInstanceOf(Error);
 expect(fetch).toHaveBeenCalledTimes(2);
 if (action !== 'abort') expect(getAuthSession()?.userId).toBe(action === 'logout' ? undefined : 'bob');
});
