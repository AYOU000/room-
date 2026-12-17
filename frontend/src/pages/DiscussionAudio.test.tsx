import {act,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {MemoryRouter, Route, Routes} from 'react-router';
import {setAuthSession} from '../lib/auth-session';
import {SessionAudioLayout} from '../lib/SessionAudioLayout';
import {DiscussionAudio} from './DiscussionAudio';
const fixture=vi.hoisted(()=>({room:null as any,track:null as any,request:vi.fn(),create:vi.fn()}));
vi.mock('../lib/room-api',()=>({roomRequest:fixture.request}));
vi.mock('livekit-client',()=>{
 class Room {
  listeners=new Map<string,Function[]>();
  remoteParticipants=new Map();
  localParticipant={permissions:{canPublish:false},trackPublications:new Map(),publishTrack:vi.fn(async(track:any)=>{
   this.localParticipant.trackPublications.set('microphone',{track});
  })};
  connect=vi.fn(async()=>{});disconnect=vi.fn(async()=>{});startAudio=vi.fn(async()=>{});
  constructor(){fixture.room=this;}
  on(event:string,listener:Function){this.listeners.set(event,[...(this.listeners.get(event)??[]),listener]);}
  emit(event:string,...args:unknown[]){this.listeners.get(event)?.forEach(fn=>fn(...args));}
  removeAllListeners(){this.listeners.clear();}
  static async getLocalDevices(){return [];}
 }
 return {Room,RoomEvent:Object.fromEntries(['ParticipantPermissionsChanged','TrackPublished','TrackSubscribed','TrackUnsubscribed','Disconnected'].map(k=>[k,k])),
  Track:{Source:{Microphone:'microphone'},Kind:{Audio:'audio'}},createLocalAudioTrack:fixture.create};
});
afterEach(()=>{setAuthSession(null);});
beforeEach(()=>{
 setAuthSession({userId:'speaker',accessToken:'fixture'});
 fixture.request.mockReset().mockResolvedValue({token:'fixture',serverUrl:'ws://fixture',grantMode:'preflight'});
 fixture.track={mediaStreamTrack:{readyState:'live',onended:null},isMuted:false,stop:vi.fn(),
  mute:vi.fn(async()=>{fixture.track.isMuted=true;}),unmute:vi.fn(async()=>{fixture.track.isMuted=false;})};
 fixture.create.mockReset().mockResolvedValue(fixture.track);
});
function lobby(active: boolean) {
 return <MemoryRouter initialEntries={['/lobby?room=fixture']}><Routes><Route element={<SessionAudioLayout/>}>
  <Route path="/lobby" element={<DiscussionAudio token="fixture" sessionId="session" active={active}/>}/>
 </Route></Routes></MemoryRouter>;
}
async function connect(active=false){
 const view=render(lobby(active));
 fireEvent.click(screen.getByRole('button',{name:'Connect microphone'}));
 await screen.findByText('Microphone connected');
 return view;
}
describe('browser microphone lifecycle',()=>{
 it('publishes on the server preparation grant and preserves the track across activation and token rotation',async()=>{
  const view=await connect();
  expect(fixture.room.localParticipant.publishTrack).not.toHaveBeenCalled();
  await act(async()=>{
   fixture.room.localParticipant.permissions.canPublish=true;
   fixture.room.emit('ParticipantPermissionsChanged',{},fixture.room.localParticipant);
  });
  expect(fixture.room.localParticipant.publishTrack).toHaveBeenCalledTimes(1);
  act(()=>setAuthSession({userId:'speaker',accessToken:'rotated'}));
  view.rerender(lobby(true));
  expect(fixture.create).toHaveBeenCalledTimes(1);
  expect(fixture.track.stop).not.toHaveBeenCalled();expect(fixture.room.disconnect).not.toHaveBeenCalled();
 });
 it('manual mute/unmute does not stop or disconnect the microphone',async()=>{
  await connect(true);
  fireEvent.click(screen.getByRole('button',{name:'Mute'}));
  await screen.findByRole('button',{name:'Unmute'});
  fireEvent.click(screen.getByRole('button',{name:'Unmute'}));
  await screen.findByRole('button',{name:'Mute'});
  expect(fixture.track.mute).toHaveBeenCalledTimes(1);expect(fixture.track.unmute).toHaveBeenCalledTimes(1);
  expect(fixture.track.stop).not.toHaveBeenCalled();expect(fixture.room.disconnect).not.toHaveBeenCalled();
 });
 it('automatic removal on FINISHING stops and disconnects, without calling the mute control',async()=>{
  const view=await connect(true);
  // LobbyPage removes DiscussionAudio when the authoritative state leaves WAITING/ACTIVE.
  view.unmount();
  await waitFor(()=>expect(fixture.room.disconnect).toHaveBeenCalledTimes(1));
  expect(fixture.track.stop).toHaveBeenCalledTimes(1);
  expect(fixture.track.mute).not.toHaveBeenCalled();
 });
});
