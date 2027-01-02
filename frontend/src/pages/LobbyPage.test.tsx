import { act, fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderRoute } from '../test/render';
import { setAuthSession } from '../lib/auth-session';
import type { RoomSnapshot } from '../lib/room-api';
const subscriptions = vi.hoisted(() => ({ apply: undefined as undefined | ((snapshot: RoomSnapshot) => void) }));
vi.mock('../lib/session-events', () => ({ subscribeSession: (_id: string, _token: string, apply: (snapshot: RoomSnapshot) => void) => {
 subscriptions.apply = apply;
 return () => { subscriptions.apply = undefined; };
} }));
const snapshot = {room:{id:'room-id',creatorId:'creator',title:'Real topic',description:null,durationSeconds:600},session:{id:'session-id',state:'waiting',evaluationStatus:'pending'},participants:[{participantId:'guest',slot:2,ready:false,connection:'disconnected'}]};
describe('live lobby',()=>{
 afterEach(() => vi.useRealTimers());
 beforeEach(()=>{setAuthSession(null);vi.stubGlobal('fetch',vi.fn().mockImplementation(()=>Promise.resolve(new Response(JSON.stringify(snapshot)))));});
 it('requires an authenticated session',()=>{renderRoute('/lobby');expect(screen.getByText('Sign in to create or join a room.')).toBeInTheDocument();expect(screen.queryByRole('button',{name:'Create room'})).toBeNull();});
 it('sends a bearer-authenticated create request and displays the returned invitation',async()=>{
  setAuthSession({userId:'creator',accessToken:'test-token'});
  vi.stubGlobal('fetch',vi.fn().mockImplementation(()=>Promise.resolve(new Response(JSON.stringify({...snapshot,inviteCode:'A'.repeat(43)})))));
  const user=userEvent.setup();renderRoute('/lobby');
  await user.type(screen.getByLabelText('Topic'),'Real topic');await user.click(screen.getByRole('button',{name:'Create room'}));
  expect(await screen.findByText('A'.repeat(43))).toBeInTheDocument();
  expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/api/rooms'),expect.objectContaining({method:'POST',headers:expect.objectContaining({Authorization:'Bearer test-token'}),body:JSON.stringify({title:'Real topic',description:'',durationSeconds:600})}));
 });
 it('hides creator edits from guests and requires consent before readiness',async()=>{
  setAuthSession({userId:'guest',accessToken:'test-token'});
  const user=userEvent.setup();renderRoute('/lobby?room=room-id');
  expect(await screen.findByRole('heading',{name:'Real topic'})).toBeInTheDocument();
  expect(screen.queryByText('Save changes')).toBeNull();
  expect(screen.getByRole('button',{name:'Ready'})).toBeDisabled();
  await user.click(screen.getByRole('checkbox'));
  await user.click(screen.getByRole('button',{name:'Ready'}));
  expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/ready'),expect.objectContaining({method:'POST',body:JSON.stringify({ready:true,consentVersion:'privacy-v1'})}));
 });
 it('requires consent to the live tools notice before sending its version',async()=>{
  setAuthSession({userId:'guest',accessToken:'test-token'});
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({...snapshot,requiredConsentVersion:'privacy-evidence-v2'})));
  const user=userEvent.setup();renderRoute('/lobby?room=room-id');
  expect(await screen.findByText(/a fixed public search query/)).toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Ready'})).toBeDisabled();
  await user.click(screen.getByRole('checkbox'));
  await user.click(screen.getByRole('button',{name:'Ready'}));
  expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/ready'),expect.objectContaining({body:JSON.stringify({ready:true,consentVersion:'privacy-evidence-v2'})}));
 });
 it('shows the concrete Groq audio and scoring disclosure and requires fresh consent',async()=>{
  setAuthSession({userId:'guest',accessToken:'test-token'});
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({...snapshot,requiredConsentVersion:'privacy-groq-v1'})));
  const user=userEvent.setup();renderRoute('/lobby?room=room-id');
  expect(await screen.findByText(/Groq processes microphone audio/)).toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Ready'})).toBeDisabled();
  await user.click(screen.getByRole('checkbox'));
  await user.click(screen.getByRole('button',{name:'Ready'}));
  expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/ready'),expect.objectContaining({body:JSON.stringify({ready:true,consentVersion:'privacy-groq-v1'})}));
 });
 it('requires the separate DeepSeek disclosure and consent version before readiness',async()=>{
  setAuthSession({userId:'guest',accessToken:'test-token'});
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({...snapshot,requiredConsentVersion:'privacy-groq-evidence-v1'})));
  const user=userEvent.setup();renderRoute('/lobby?room=room-id');
  expect(await screen.findByText(/DeepSeek Search and Fetch/)).toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Ready'})).toBeDisabled();
  await user.click(screen.getByRole('checkbox'));await user.click(screen.getByRole('button',{name:'Ready'}));
  expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/ready'),expect.objectContaining({body:JSON.stringify({ready:true,consentVersion:'privacy-groq-evidence-v1'})}));
 });
 it('keeps consent and the notice stable across HTTP and legacy WebSocket snapshots', async () => {
  setAuthSession({userId:'guest',accessToken:'test-token'});
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({...snapshot,requiredConsentVersion:'privacy-evidence-v2'})));
  renderRoute('/lobby?room=room-id');
  await screen.findByText(/a fixed public search query/);
  fireEvent.click(screen.getByRole('checkbox'));
  for (let i = 0; i < 4; i++) {
   act(() => subscriptions.apply?.({...snapshot, ...(i % 2 ? {requiredConsentVersion:'privacy-evidence-v2'} : {})} as RoomSnapshot));
   expect(screen.getByText(/a fixed public search query/)).toBeInTheDocument();
   expect(screen.getByRole('checkbox')).toBeChecked();
   expect(screen.getByRole('button',{name:'Ready'})).toBeEnabled();
  }
  act(() => subscriptions.apply?.({...snapshot,requiredConsentVersion:'privacy-v1'} as RoomSnapshot));
  expect(screen.getByRole('checkbox')).not.toBeChecked();
  expect(screen.getByRole('button',{name:'Ready'})).toBeDisabled();
 });
 it('avoids HTTP polling while live snapshots arrive and resumes after they stop', async () => {
  setAuthSession({userId:'guest',accessToken:'test-token'});
  vi.useFakeTimers();
  renderRoute('/lobby?room=room-id');
  await act(async () => {});
  const reads = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('/rooms/')).length;
  expect(reads()).toBe(1);
  fireEvent.click(screen.getByRole('checkbox'));
  for (let i = 0; i < 6; i++) await act(async () => {
   subscriptions.apply?.(snapshot as RoomSnapshot);
   await vi.advanceTimersByTimeAsync(5000);
  });
  expect(reads()).toBe(1);
  expect(screen.getByRole('checkbox')).toBeChecked();
  await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
  expect(reads()).toBeGreaterThan(1);
 });
 it('honors Retry-After without repeated failed polling', async () => {
  setAuthSession({userId:'guest',accessToken:'test-token'});
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.includes('/rooms/') ?
   Response.json({error:{code:'RATE_LIMITED'}},{status:429,headers:{'Retry-After':'60'}}) : Response.json({status:'ok'})));
  renderRoute('/lobby?room=room-id');
  await act(async () => {});
  const reads = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('/rooms/')).length;
  await act(async () => { await vi.advanceTimersByTimeAsync(59000); });
  expect(reads()).toBe(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(reads()).toBe(2);
 });
 it('preserves consent when an access token rotates but resets it on a topic change', async () => {
  setAuthSession({userId:'guest',accessToken:'test-token'});
  renderRoute('/lobby?room=room-id');
  await screen.findByRole('heading',{name:'Real topic'});
  fireEvent.click(screen.getByRole('checkbox'));
  await act(async () => setAuthSession({userId:'guest',accessToken:'rotated-token'}));
  expect(screen.getByRole('checkbox')).toBeChecked();
  act(() => subscriptions.apply?.({...snapshot,room:{...snapshot.room,title:'Changed topic'}} as RoomSnapshot));
  expect(screen.getByRole('checkbox')).not.toBeChecked();
 });
 it('keeps the join form usable when the last guest slot is taken', async () => {
  setAuthSession({userId:'guest',accessToken:'test-token'});
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(
   JSON.stringify({error:{code:'ROOM_FULL'}}), {status:409}
  )));
  const user = userEvent.setup();
  renderRoute('/lobby');
  await user.type(screen.getByLabelText('Invite code'), 'a-b_'.repeat(10) + 'xyz');
  await user.click(screen.getByRole('button',{name:'Join room'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('This room is full.');
  expect(screen.getByRole('button',{name:'Join room'})).toBeEnabled();
  expect(screen.queryByLabelText('Participants')).toBeNull();
 });
 it('loads the current settings for a creator returning to a room', async () => {
  setAuthSession({userId:'creator',accessToken:'test-token'});
  renderRoute('/lobby?room=room-id');
  expect(await screen.findByLabelText('Topic')).toHaveValue('Real topic');
  expect(screen.getByLabelText('Duration (minutes)')).toHaveValue(10);
 });
});
