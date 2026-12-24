import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import express from 'express';
import request from 'supertest';
import {randomBytes,createHash} from 'node:crypto';
import {AccessToken,TokenVerifier} from 'livekit-server-sdk';
import {sessionRuntime} from '../src/session-runtime.js';
import {loadSecurityConfig} from '../src/security-config.js';
import type {PrismaClient} from '@prisma/client';
import type {PrismaRoomLifecycleService,RoomSnapshot} from '../src/room-lifecycle.js';

const harness=vi.hoisted(()=>({removed:vi.fn(),updates:vi.fn(),ready:vi.fn(),activate:vi.fn(),dispose:vi.fn(),capture:null as any}));
vi.mock('livekit-server-sdk',async importOriginal=>{
 const actual=await importOriginal<typeof import('livekit-server-sdk')>();
 return {...actual,RoomServiceClient:class {updateParticipant=harness.updates;removeParticipant=harness.removed;}};
});
vi.mock('../src/livekit-transcription.js',()=>({LiveKitTranscription:class {
 members: readonly string[];
 isPreparing=true;
 preparingFor(members: readonly string[]){return this.isPreparing && this.members.every(id=>members.includes(id));}
 buffer={markGap:vi.fn()};
 constructor(_id:string,members:readonly string[]){this.members=members;harness.capture=this;}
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
function fixture(db={} as PrismaClient, config=loadSecurityConfig({NODE_ENV:'test'})){
 const service={prepareStart:vi.fn(async()=>snapshot),startRoom:vi.fn(async()=>({...snapshot,session:{...snapshot.session,state:'active',startedAt:new Date(1000),endsAt:new Date(121000)}})),endSession:vi.fn(async()=>{})};
 runtime=sessionRuntime(db,service as unknown as PrismaRoomLifecycleService,config,'privacy-evidence-v2');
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

describe('preparation through the media API and signed webhooks', () => {
  function setup() {
    const consentVersion = 'privacy-evidence-v2';
    const participants = [a,b].map(userId => ({userId, isReady:true, consentAt:new Date(), consentVersion}));
    const session = {id:b, roomId:a, state:'WAITING', participants};
    const tx = {
      $queryRaw: vi.fn(),
      debateSession: {findUnique:async () => session, findUniqueOrThrow:async () => session, update:vi.fn()},
    };
    const db = {...tx, $transaction:(run:(client:typeof tx)=>unknown)=>run(tx), mediaWebhookEvent:{create:vi.fn()}};
    const key = 'fixture';
    const secret = randomBytes(32).toString('hex');
    fixture(db as unknown as PrismaClient, loadSecurityConfig({NODE_ENV:'test',LIVEKIT_API_KEY:key,LIVEKIT_API_SECRET:secret}));
    const app = express();
    app.use(express.json());
    runtime.routes(app, (_req,res,next) => {res.locals.authenticatedUserId=a;next();});
    harness.removed.mockReset().mockResolvedValue(undefined);
    let sequence = 0;
    async function published(identity=a, source='MICROPHONE', type='AUDIO') {
      const body = JSON.stringify({event:'track_published',id:String(++sequence),room:{name:'room_'+b},
        participant:{identity}, track:{source,type}});
      const signature = new AccessToken(key,secret);
      signature.sha256 = createHash('sha256').update(body).digest('base64');
      await runtime.handleWebhook(body, await signature.toJwt());
    }
    return {participants,app,published,verifier:new TokenVerifier(key,secret)};
  }

  it('falls back to removing a peer if revoking the preparation grant fails', async () => {
    const {app,verifier} = setup();
    harness.ready.mockImplementation(async () => {
      harness.updates.mockRejectedValueOnce(new Error('transport unavailable'));
      throw new Error('preparation aborted');
    });
    await expect(runtime.startRoom(a,a,'privacy-evidence-v2',new Date())).rejects.toMatchObject({code:'AUDIO_NOT_CONNECTED'});
    expect(harness.removed).toHaveBeenCalledWith('room_'+b,a);
    expect(harness.removed).toHaveBeenCalledTimes(1);
    const response = await request(app).post('/api/sessions/'+b+'/media-token').send({});
    expect(response.status).toBe(200);
    const claims = await verifier.verify(response.body.token);
    expect(claims.video).toMatchObject({canPublish:false,canSubscribe:false,canPublishData:false});
  });

  it('issues a preflight token while the server is preparing the two existing microphones', async () => {
    const {app,verifier} = setup();
    let grant;
    harness.ready.mockImplementation(async () => {
      const response = await request(app).post('/api/sessions/'+b+'/media-token').send({});
      expect(response.status).toBe(200);
      const claims = await verifier.verify(response.body.token);
      grant = {mode:response.body.grantMode, publish:claims.video?.canPublish, subscribe:claims.video?.canSubscribe};
    });
    await runtime.startRoom(a,a,'privacy-evidence-v2',new Date());
    expect(grant).toEqual({mode:'preflight',publish:false,subscribe:false});
  });

  it('accepts a signed microphone publication only for the validated preparing pair', async () => {
    const {published,participants} = setup();
    await published();
    harness.ready.mockImplementation(async () => {
      await published(a);
      await published(b);
      await published(a,'CAMERA','VIDEO');
      participants[1]!.consentVersion = 'expired';
      await published(b);
      participants[1]!.consentVersion = 'privacy-evidence-v2';
      participants[1]!.userId = '00000000-0000-4000-8000-000000000003';
      await published(a);
      throw new Error('preparation cancelled');
    });
    await expect(runtime.startRoom(a,a,'privacy-evidence-v2',new Date())).rejects.toMatchObject({code:'AUDIO_NOT_CONNECTED'});
    await published(a);
    expect(harness.removed.mock.calls.map(([,identity])=>identity)).toEqual([a,a,b,a,a]);
  });
});
