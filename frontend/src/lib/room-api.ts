import { API_URL } from './config';
import { getAuthSession } from './auth-session';
import { refreshSessionRequest } from './auth-api';
export type RoomSnapshot = {
 room: { id: string; creatorId: string; title: string; description: string | null; durationSeconds: number };
 session: { id: string; state: 'waiting'|'active'|'finishing'|'ended'|'cancelled'; endsAt: string | null; serverTime: string; evaluationStatus: string; endReason?: 'timer'|'user_end'|'disconnect'|'service_failure' | null };
 participants: { participantId: string; slot: number; ready: boolean; connection: string }[];
 requiredConsentVersion?: 'privacy-v1' | 'privacy-evidence-v2' | 'privacy-groq-v1' | 'privacy-groq-evidence-v1';
 inviteCode?: string;
};
export class RoomApiError extends Error {
 constructor(public code: string, public status: number, public retryAfterMs = 0) {
  super(({AUDIO_NOT_CONNECTED:'Both microphones must be connected before starting.',NOT_READY:'Both participants must acknowledge readiness first.',ROOM_FULL:'This room is full.',INVITE_INVALID:'This invitation is invalid, expired, or closed.',STATE_CONFLICT:'The room changed. Refresh and try again.',UNAUTHENTICATED:'Sign in again to continue.',FORBIDDEN:'You cannot perform this action.',NOT_FOUND:'This room is unavailable.',SERVICE_UNAVAILABLE:'The service is unavailable. Try again later.'} as Record<string,string>)[code] ?? 'The request failed. Check your input and try again.');
  if (status === 429) this.message = 'Too many requests. Waiting before retrying.';
 }
}
export async function roomRequest<T>(token: string, path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
 const owner = getAuthSession();
 const send = (accessToken: string) => fetch(`${API_URL}/api${path}`, {method, signal, headers: {Authorization:`Bearer ${accessToken}`, ...(body !== undefined ? {'Content-Type':'application/json'} : {})}, ...(body !== undefined ? {body:JSON.stringify(body)} : {})});
 const sentToken = owner?.accessToken ?? token;
 let response = await send(sentToken);
 if (response.status === 401 && owner && !signal?.aborted) {
  const current = getAuthSession();
  if (current?.userId === owner.userId) {
   const refreshed = current.accessToken !== sentToken ? current : await refreshSessionRequest();
   signal?.throwIfAborted();
   if (refreshed?.userId === owner.userId && getAuthSession()?.accessToken === refreshed.accessToken) response = await send(refreshed.accessToken);
  }
 }
 if (!response.ok) {
  const error = await response.json().catch(() => ({}));
  const retry = response.headers.get('Retry-After');
  const delay = retry ? (/^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now()) : 0;
  throw new RoomApiError(error.error?.code ?? 'REQUEST_FAILED', response.status, Number.isFinite(delay) ? Math.max(0, delay) : 0);
 }
 return response.status === 204 ? undefined as T : response.json();
}
