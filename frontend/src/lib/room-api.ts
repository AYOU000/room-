import { API_URL } from './config';
import { refreshSessionRequest } from './auth-api';
import { freshToken, getAuthSession } from './auth-session';
export type RoomSnapshot = {
 room: { id: string; creatorId: string; title: string; description: string | null; durationSeconds: number };
 session: { id: string; state: 'waiting'|'active'|'finishing'|'ended'|'cancelled'; endsAt: string | null; serverTime: string; evaluationStatus: string; endReason?: 'timer'|'user_end'|'disconnect'|'service_failure' | null };
 participants: { participantId: string; slot: number; ready: boolean; connection: string }[];
 requiredConsentVersion?: 'privacy-evidence-v2';
 inviteCode?: string;
};
export class RoomApiError extends Error {
 constructor(public code: string, public status: number) {
  super(({AUDIO_NOT_CONNECTED:'Both microphones must be connected before starting.',NOT_READY:'Both participants must acknowledge readiness first.',ROOM_FULL:'This room is full.',INVITE_INVALID:'This invitation is invalid, expired, or closed.',STATE_CONFLICT:'The room changed. Refresh and try again.',UNAUTHENTICATED:'Sign in again to continue.',FORBIDDEN:'You cannot perform this action.',NOT_FOUND:'This room is unavailable.',SERVICE_UNAVAILABLE:'The service is unavailable. Try again later.'} as Record<string,string>)[code] ?? 'The request failed. Check your input and try again.');
 }
}
export async function roomRequest<T>(token: string, path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
 const send = () => fetch(`${API_URL}/api${path}`, {method, signal, headers: {Authorization:`Bearer ${freshToken(token)}`, ...(body !== undefined ? {'Content-Type':'application/json'} : {})}, ...(body !== undefined ? {body:JSON.stringify(body)} : {})});
 let response = await send();
 // An expired token (for example after the laptop slept) is renewed once; a 401 is rejected before any effect, so retrying is safe.
 if (response.status === 401 && getAuthSession() && await refreshSessionRequest()) response = await send();
 if (!response.ok) { const error = await response.json().catch(() => ({})); throw new RoomApiError(error.error?.code ?? 'REQUEST_FAILED',response.status); }
 return response.status === 204 ? undefined as T : response.json();
}
