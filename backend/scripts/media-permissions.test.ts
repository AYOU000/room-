import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {sessionRuntime} from '../src/session-runtime.js';
import {loadSecurityConfig} from '../src/security-config.js';
import type {PrismaClient} from '@prisma/client';
import type {PrismaRoomLifecycleService,RoomSnapshot} from '../src/room-lifecycle.js';

const harness=vi.hoisted(()=>({updates:vi.fn(),ready:vi.fn(),activate:vi.fn(),dispose:vi.fn(),capture:null as any}));
vi.mock('livekit-server-sdk',async importOriginal=>{
 const actual=await importOriginal<typeof import('livekit-server-sdk')>();
 return {...actual,RoomServiceClient:class {updateParticipant=harness.updates;}};
});
vi.mock('../src/livekit-transcription.js',()=>({LiveKitTranscription:class {
 isPreparing=true;
 buffer={markGap:vi.fn()};
 constructor(){harness.capture=this;}
 async connect(){}
 waitUntilReady=harness.ready;
 activate(start:number,end:number){this.isPreparing=false;harness.activate(start,end);}
 dispose=harness.dispose;
}}));
const a='00000000-0000-4000-8000-000000000001',b='00000000-0000-4000-8000-000000000002';
const snapshot={room:{id:a,durationSeconds:120},session:{id:b,state:'waiting'},participants:[{participantId:a},{participantId:b}]} as RoomSnapshot;
let runtime:ReturnType<typeof sessionRuntime>;
beforeEach(()=>{
 vi.stubEnv('WHISPERLIVEKIT_URL','ws://fixture');vi.stubEnv('EVALUATION_APPROVED','false');vi.stubEnv('EVIDENCE_LIVE_APPROVED','false');
 harness.updates.mockReset().mockResolvedValue({});harness.ready.mockReset().mockResolvedValue(undefined);
 harness.activate.mockClear();harness.dispose.mockClear();
});
afterEach(()=>{runtime?.shutdown();vi.unstubAllEnvs();});
function fixture(){
 const service={prepareStart:vi.fn(async()=>snapshot),startRoom:vi.fn(async()=>({...snapshot,session:{...snapshot.session,state:'active',startedAt:new Date(1000),endsAt:new Date(121000)}})),endSession:vi.fn(async()=>{})};
 runtime=sessionRuntime({} as PrismaClient,service as unknown as PrismaRoomLifecycleService,loadSecurityConfig({NODE_ENV:'test'}));
 return service;
}
describe('server media startup permissions',()=>{
 it('blocks peer subscription during preparation and grants it only after activation',async()=>{
  const service=fixture();
  harness.ready.mockImplementation(async()=>{
   expect(service.startRoom).not.toHaveBeenCalled();
   expect(harness.updates.mock.calls).toHaveLength(2);
   for(const [,,options] of harness.updates.mock.calls) expect(options.permission).toMatchObject({canPublish:true,canSubscribe:false,canPublishData:false,canPublishSources:[2]});
  });
  await runtime.startRoom(a,a,'privacy-evidence-v2',new Date());
  expect(harness.activate).toHaveBeenCalledWith(1000,121000);
  for(const [,,options] of harness.updates.mock.calls.slice(2)) expect(options.permission).toMatchObject({canPublish:true,canSubscribe:true,canPublishData:false,canPublishSources:[2]});
 });
 it('supports the audio-only deployment after readiness is revalidated', async()=>{
  vi.stubEnv('WHISPERLIVEKIT_URL','');
  const service=fixture();
  await runtime.startRoom(a,a,'privacy-evidence-v2',new Date());
  expect(service.prepareStart).toHaveBeenCalledOnce();
  expect(service.startRoom).toHaveBeenCalledOnce();
  expect(harness.ready).not.toHaveBeenCalled();
  expect(harness.updates).toHaveBeenCalledTimes(2);
  for(const [,,options] of harness.updates.mock.calls) expect(options.permission).toMatchObject({canPublish:true,canSubscribe:true,canPublishData:false,canPublishSources:[2]});
 });
 it('keeps the timer stopped and revokes both grants when configured capture cannot prepare',async()=>{
  const service=fixture();
  harness.ready.mockRejectedValue(new Error('Capture unavailable'));
  await expect(runtime.startRoom(a,a,'privacy-evidence-v2',new Date())).rejects.toMatchObject({code:'AUDIO_NOT_CONNECTED'});
  expect(service.startRoom).not.toHaveBeenCalled();
  expect(harness.activate).not.toHaveBeenCalled();
  expect(harness.dispose).toHaveBeenCalledOnce();
  expect(harness.updates.mock.calls.map(([,,options])=>options.permission.canSubscribe)).toEqual([false,false,false,false]);
  expect(harness.updates.mock.calls.map(([,,options])=>options.permission.canPublish)).toEqual([true,true,false,false]);
 });
 it('never grants media when readiness/authorization validation fails',async()=>{
  const service=fixture();service.prepareStart.mockRejectedValue(new Error('NOT_READY'));
  await expect(runtime.startRoom(a,b,'privacy-evidence-v2',new Date())).rejects.toThrow();
  expect(harness.updates).not.toHaveBeenCalled();expect(service.startRoom).not.toHaveBeenCalled();
 });
 it('revokes publication and subscription if consent changes during preparation',async()=>{
  const service=fixture();service.startRoom.mockRejectedValue(new Error('NOT_READY'));
  await expect(runtime.startRoom(a,a,'privacy-evidence-v2',new Date())).rejects.toMatchObject({code:'AUDIO_NOT_CONNECTED'});
  expect(harness.dispose).toHaveBeenCalled();expect(harness.activate).not.toHaveBeenCalled();
  for(const [,,options] of harness.updates.mock.calls.slice(2)) expect(options.permission).toEqual({canPublish:false,canSubscribe:false,canPublishData:false});
 });
});
