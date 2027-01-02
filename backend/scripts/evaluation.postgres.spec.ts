import { reserveEvidenceRequest, monthlyRequestCap } from '../src/public-evidence.js';
import { issueWebClaim } from '../src/public-evidence-contract.js';
import { verifyOffline } from '../src/claim-evidence.js';
import { replayAcceptance } from './deepseek-acceptance-tools.js';
import type { ToolRequest } from '../src/deepseek-retrieval.js';
import { randomUUID, randomBytes } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import request from 'supertest';
import { PrismaRoomLifecycleService } from '../src/room-lifecycle.js';
import { RoomServiceClient } from 'livekit-server-sdk';
import { PrismaEvaluationStore, type Claim } from '../src/evaluation-store.js';
import { scoreOutput, type Members } from '../src/evaluation-contracts.js';
import { LiveKitTranscription } from '../src/livekit-transcription.js';
import type { TranscriptBuffer } from '../src/transcript-buffer.js';
import * as providers from '../src/evaluation-provider.js';
import { fixtureProvider, fixtureScores } from './evaluation-fixture.js';
import { createApp, type AuditRecord } from '../src/app.js';

const url = new URL(process.env.DATABASE_URL ?? 'about:blank');
if (url.protocol !== 'postgresql:' || !['localhost','127.0.0.1'].includes(url.hostname) || url.pathname !== '/room_week4_test')
  throw new Error('Point DATABASE_URL at a disposable local room_week4_test database.');
const db = new PrismaClient();
const store = new PrismaEvaluationStore(db);
const members: Members = [randomUUID(),randomUUID()];
const marker = process.env.EVALUATION_TEST_MARKER ?? randomBytes(16).toString('hex');
const promptMarker = process.env.EVALUATION_TEST_PROMPT_MARKER ?? randomBytes(16).toString('hex');
beforeAll(async () => { await db.user.createMany({data:members.map(id => ({id}))}); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
afterAll(async () => {
  // Keep synthetic score rows for the caller's dump inspection. Destroy the disposable DB after inspecting.
  await db.$disconnect();
});
async function seed(state: 'ACTIVE' | 'FINISHING' = 'FINISHING', age = 0): Promise<Claim> {
  const now = new Date(Date.now()-age);
  const room = await db.room.create({ data:{ creatorId:members[0],title:'Library funding',inviteCodeHash:randomUUID(),
    status:state === 'ACTIVE' ? 'ACTIVE':'CLOSED',inviteExpiresAt:new Date(Date.now()+120000),durationSeconds:120,
    session:{create:{state,topicSnapshot:'Library funding',durationSeconds:120,startedAt:new Date(+now-2000),
      endsAt:new Date(+now+118000),endedAt:state === 'ACTIVE' ? null:now,participants:{create:members.map((userId,i) =>
        ({userId,slot:i+1,isReady:true,consentAt:now,consentVersion:'privacy-v1'}))}}}},include:{session:true} });
  return {sessionId:room.session!.id,endedAt:now,members,captureComplete:true,modelId:fixtureProvider.modelId,consentVersion:'privacy-v1'};
}
it('serializes concurrent claims, validates membership and rolls back both writes on a database score constraint failure', async () => {
  const claim = await seed();
  const ids = (await Promise.all(Array.from({length:6},() => store.claim(claim)))).filter(id => id !== null);
  expect(ids).toHaveLength(1);
  const rows = scoreOutput(fixtureScores(),members);
  const signal = new AbortController().signal;
  await expect(store.complete(ids[0],[rows[0],{...rows[1],userId:randomUUID()}],signal)).rejects.toThrow();
  await expect(store.complete(ids[0],[rows[0],{...rows[1],total:99}],signal)).rejects.toThrow();
  expect(await db.participantResult.count({where:{evaluationId:ids[0]}})).toBe(0);
  expect((await store.result(claim.sessionId,members[1])).status).toBe('processing');
  await Promise.all([store.complete(ids[0],rows,signal),store.complete(ids[0],rows,signal)]);
  expect((await store.result(claim.sessionId,members[0])).participantResults).toHaveLength(2);
  expect(await db.evaluation.count({where:{sessionId:claim.sessionId}})).toBe(1);
});
it('enforces offline provenance rollback before exposing either result', async () => {
  const claim = await seed();
  const id = (await store.claim(claim))!;
  const rows = scoreOutput(fixtureScores(), members);
  const signal = new AbortController().signal;
  const evidence = verifyOffline(JSON.stringify({ speech: [
    { speaker: 'speaker1', text: 'HTTP defaults to port 80.' },
    { speaker: 'speaker2', text: 'HTTPS defaults to port 443.' },
  ] }), members);
  const [first, second] = evidence.claims;
  const wrong = { ...second, sources: first.sources };
  await expect(store.complete(id, rows, signal, { mode: 'offline', claims: [first, wrong] })).rejects.toThrow();
  expect(await db.participantResult.count({ where: { evaluationId: id } })).toBe(0);
  expect(await db.claimCheck.count({ where: { evaluationId: id } })).toBe(0);
  await store.complete(id, rows, signal, evidence);
  for (const viewer of members) {
    const result = await store.result(claim.sessionId, viewer);
    expect(result.claimChecks).toHaveLength(2);
    expect(result.claimChecks).toEqual(expect.arrayContaining(evidence.claims));
  }
  await expect(store.result(claim.sessionId, randomUUID())).rejects.toMatchObject({ status: 404 });
});
it('preserves the scheduled deadline across timer and participant finish races', async () => {
  const claim = await seed('ACTIVE');
  const deadline = new Date(Date.now() - 1000);
  await db.debateSession.update({where:{id:claim.sessionId},data:{endsAt:deadline}});
  const service = new PrismaRoomLifecycleService(db);
  await Promise.all([service.endSession(claim.sessionId,'TIMER',new Date()),
    service.finishSession(claim.sessionId,members[0],new Date())]);
  const repeated = await service.finishSession(claim.sessionId,members[1],new Date());
  expect(repeated.session.endedAt).toEqual(deadline);
  expect(repeated.session.state).toBe('finishing');
  expect(await store.claim({...claim,endedAt:deadline,members:null})).toBeNull();
  expect(await store.result(claim.sessionId,members[1])).toMatchObject({status:'unavailable',participantResults:[]});
});
it('recovers legacy processing metadata without a score or transcript row', async () => {
  const claim = await seed();
  await db.debateSession.update({where:{id:claim.sessionId},data:{evaluationStatus:'PROCESSING',state:'ENDED',mediaClosed:true}});
  await store.reconcile(new Date());
  const result = await store.result(claim.sessionId,members[0]);
  expect(result).toMatchObject({status:'unavailable',failureCode:'INPUT_LOST',participantResults:[]});
  expect(result.evaluatedAt).toBeTruthy();
});
it('rejects stale consent, missing input and expired claims', async () => {
  for (const [age,changes,reason] of [[0,{consentVersion:'old'},'CONSENT_REQUIRED'],[0,{members:null},'INPUT_INELIGIBLE'],[0,{captureComplete:false},'INPUT_INELIGIBLE'],[300001,{},'EXPIRED']] as const) {
    const claim = await seed('FINISHING',age);
    expect(await store.claim({...claim,...changes})).toBeNull();
    expect(await store.result(claim.sessionId,members[0])).toMatchObject({status:'unavailable',failureCode:reason,participantResults:[]});
  }
});
it('recovers an ended processing session on restart, fencing any old callback', async () => {
  const claim = await seed();
  const id = (await store.claim(claim))!;
  await db.debateSession.update({where:{id:claim.sessionId},data:{state:'ENDED',mediaClosed:true}});
  await new PrismaEvaluationStore(db).reconcile(new Date());
  await store.complete(id,scoreOutput(fixtureScores(),members),new AbortController().signal);
  expect(await store.result(claim.sessionId,members[1])).toMatchObject({status:'unavailable',failureCode:'INPUT_LOST',participantResults:[]});
});
it('rejects a late write using the database finish timestamp even without a worker timer', async () => {
  const claim = await seed();
  const id = (await store.claim(claim))!;
  await db.debateSession.update({where:{id:claim.sessionId},data:{endedAt:new Date(Date.now()-300001)}});
  await expect(store.complete(id,scoreOutput(fixtureScores(),members),new AbortController().signal)).rejects.toThrow();
  await store.reconcile();
  expect(await store.result(claim.sessionId,members[0])).toMatchObject({status:'failed',failureCode:'EXPIRED',participantResults:[]});
});

it.each(['offline','live'])('finishes two real sessions with %s evidence and serves private results through the signed-in API', async mode => {
  vi.stubEnv('EVIDENCE_MODE',mode);
  const notice = mode === 'live' ? 'privacy-evidence-v2' : 'privacy-v1';
  vi.stubEnv('CONSENT_VERSION',notice);
  vi.stubEnv('EVIDENCE_LIVE_APPROVED','true');
  vi.stubEnv('EVALUATION_APPROVED','true');
  vi.stubEnv('EVALUATION_PROVIDER','deepseek');
  vi.stubEnv('EVALUATION_MODEL','deepseek-flash');
  vi.stubEnv('EVALUATION_API_KEY',randomUUID());
  let toolCalls = 0;
  vi.stubEnv('WHISPERLIVEKIT_URL','ws://fixture.invalid');
  vi.stubEnv('EVALUATION_CONSENT_VERSION',notice);
  const issuer = 'https://issuer.invalid';
  vi.stubEnv('AUTH_ISSUER',issuer); vi.stubEnv('AUTH_AUDIENCE','week4'); vi.stubEnv('AUTH_JWKS_URL',issuer+'/keys');
  const keys = await generateKeyPair('ES256');
  const jwk = {...await exportJWK(keys.publicKey),kid:'fixture',alg:'ES256'};
  vi.stubGlobal('fetch', vi.fn(async (url:string, init?: RequestInit) => {
    if (mode === 'live' && ['https://api.deepseek.com/v1/tools/search','https://api.deepseek.com/v1/tools/fetch'].includes(url)) {
      const body = String(init?.body);
      expect([marker,promptMarker,...members].some(value=>body.includes(value))).toBe(false);
      toolCalls++;
      const reply = replayAcceptance({url,body:JSON.parse(body)} as ToolRequest);
      return new Response(reply.body,{status:reply.status});
    }
    if (String(url) !== issuer+'/keys') throw new Error('Unexpected remote request');
    return Response.json({keys:[jwk]});
  }));
  async function bearer(id: string) {
    return 'Bearer ' + await new SignJWT({}).setProtectedHeader({alg:'ES256',kid:'fixture'}).setSubject(id)
      .setIssuer(issuer).setAudience('week4').setIssuedAt().setExpirationTime('5m').sign(keys.privateKey);
  }
  const token = await bearer(members[0]);
  const outsider = await bearer(randomUUID());
  const buffers: TranscriptBuffer[] = [];
  vi.spyOn(LiveKitTranscription.prototype,'connect').mockImplementation(async function(this:LiveKitTranscription) {
    buffers.push(this.buffer);
    members.forEach((id,i) => this.buffer.bindTrack('TR'+i,id)!({segmentId:randomUUID(),revision:0,startMs:1,endMs:900,
      text:(i === 0 ? 'HTTP and HTTPS both default to port 443. ' : 'All libraries use HTTPS. ') + (mode === 'live' ? 'Example.com is reserved for documentation. ' : '') + 'reason '.repeat(50) + marker + ' ' + promptMarker,isFinal:true}));
  });
  // Replace only RTC/ASR transport and its physical coverage observation. Exercise the real buffer, handoff and store.
  vi.spyOn(LiveKitTranscription.prototype,'finish').mockImplementation(async function(this:LiveKitTranscription) { this.buffer.freeze(); });
  vi.spyOn(RoomServiceClient.prototype,'deleteRoom').mockResolvedValue(undefined);
  let release!: () => void;
  const gate = new Promise<void>(resolve => {release=resolve;});
  const evaluate = vi.fn(async (input:string) => {
    expect(input.includes(marker) && input.includes(promptMarker)).toBe(true);
    await gate; return fixtureScores();
  });
  vi.spyOn(providers,'configuredProvider').mockReturnValue({...fixtureProvider,evaluate});
  const audits: AuditRecord[] = [];
  const app = createApp({audit:r => audits.push(r)});
  const runtime = app.locals.sessionRuntime;
  try {
    await runtime.tick();
    const claims = [await seed('ACTIVE'),await seed('ACTIVE')];
    for (const claim of claims) {
      if (mode === 'live') await db.sessionParticipant.updateMany({where:{sessionId:claim.sessionId}, data:{consentVersion:notice}});
      const row = await db.debateSession.findUniqueOrThrow({where:{id:claim.sessionId}});
      runtime.onSessionState({session:{...row,state:'active'},participants:members.map(participantId => ({participantId}))});
      const path = '/api/sessions/'+row.id;
      expect((await request(app).get(path+'/result').set('Authorization',token)).body.status).toBe('pending');
      await request(app).post(path+'/finish').set('Authorization',token).send({transcript:'forged'}).expect(400);
      await Promise.all([0,1].map(() => request(app).post(path+'/finish').set('Authorization',token).send({}).expect(200)));
      await request(app).post(path+'/result').set('Authorization',token).send({total:100}).expect(404);
    }
    await runtime.tick();
    expect(evaluate).toHaveBeenCalledTimes(2);
    expect(buffers.every(b => b.snapshot(members[0]) === null)).toBe(true);
    for (const claim of claims) {
      const session = await db.debateSession.findUniqueOrThrow({where:{id:claim.sessionId}});
      expect(session).toMatchObject({state:'ENDED',evaluationStatus:'PROCESSING',captureComplete:true});
    }
    const path = '/api/sessions/'+claims[0].sessionId+'/result';
    await request(app).get(path).expect(401);
    await request(app).get(path).set('Authorization',outsider).expect(404);
    await request(app).get(path+'?score=100').set('Authorization',token).expect(400);
    release();
    await vi.waitFor(async () => {
      for (const claim of claims) expect((await store.result(claim.sessionId,members[0])).status).toBe('completed');
    });
    const response = await request(app).get(path).set('Authorization',token).expect(200);
    expect(response.headers['cache-control']).toContain('no-store');
    expect(response.body).toMatchObject({modelId:'synthetic-fixture',status:'completed',evidenceVerification:mode});
    expect(response.body.claimChecks.map((c:{verdict:string}) => c.verdict).sort()).toEqual(mode === 'live' ? ['insufficient_evidence','mixed','supported','supported'] : ['insufficient_evidence','mixed']);
    expect(toolCalls).toBe(mode==='live'?4:0);
    if (mode === 'live') {
      const source = response.body.claimChecks.find((c:{verdict:string})=>c.verdict==='supported').sources[0];
      expect(source).toMatchObject({title:'RFC 2606 — Reserved Top Level DNS Names',url:'https://www.rfc-editor.org/rfc/rfc2606.txt'});
      expect(new Date(source.accessedAt).toISOString()).toBe(source.accessedAt);
    }
    expect(response.body.claimChecks.find((c:{verdict:string}) => c.verdict === 'mixed').sources).toHaveLength(2);
    const history = await request(app).get('/api/history?view=frontend').set('Authorization',token).expect(200);
    expect(history.body.entries.find((s:{sessionId:string}) => s.sessionId === claims[0].sessionId).scores).toEqual({you:76,opponent:76});
    const dto = await request(app).get(path+'?view=dto').set('Authorization',token).expect(200);
    expect(dto.body.result.claimChecks).toHaveLength(mode === 'live' ? 4 : 2);
    expect(response.body.participantResults.map((r:{total:number}) => r.total)).toEqual([76,76]);
    const output = JSON.stringify([audits,response.body]);
    expect(output.includes(marker) || output.includes(promptMarker)).toBe(false);
  } finally { release(); runtime.shutdown(); }
});

it('serves stored scores to a Member 1 login and revokes access to private history after logout', async () => {
  vi.stubEnv('AUTH_JWT_SECRET',randomBytes(36).toString('base64url'));
  const app = createApp({audit:() => {}});
  try {
    const email = randomUUID()+'@example.invalid';
    const password = randomBytes(24).toString('base64url');
    const registration = await request(app).post('/api/auth/register').send({email,password,displayName:'Fixture Member'}).expect(201);
    const account = registration.body.user.id;
    const login = await request(app).post('/api/auth/login').send({email,password}).expect(200);
    const token = 'Bearer '+login.body.accessToken;
    const claim = await seed();
    const pair:Members = [account,members[1]];
    await db.sessionParticipant.update({where:{sessionId_slot:{sessionId:claim.sessionId,slot:1}},data:{userId:account}});
    const id = (await store.claim({...claim,members:pair}))!;
    await store.complete(id,scoreOutput(fixtureScores(),pair),new AbortController().signal);
    const response = await request(app).get('/api/history?view=frontend').set('Authorization',token).expect(200);
    expect(response.body.entries).toMatchObject([{sessionId:claim.sessionId,scores:{you:76,opponent:76}}]);
    const path = '/api/sessions/'+claim.sessionId+'/result';
    await request(app).get(path).set('Authorization',token).expect(200);
    await request(app).post('/api/auth/logout').set('Origin','http://localhost:8080')
      .set('Authorization',token).set('Cookie',login.get('Set-Cookie')!.map(c => c.split(';')[0]).join('; '))
      .set('X-CSRF-Token',login.body.csrfToken).send({}).expect(200);
    await request(app).get(path).set('Authorization',token).expect(401);
  } finally { app.locals.sessionRuntime.shutdown(); }
});

it.each(['missing', 'unrelated'])('keeps pre-guard history readable with citation condition %s', async kind => {
  const [port] = verifyOffline(JSON.stringify({ speech: [
    { speaker: 'speaker1', text: 'HTTP defaults to port 80.' },
  ] }), members).claims;
  const source = kind === 'missing' ? {title:'Old note',citationNote:'no retrieval timestamp'} : port.sources[0];
  const claim = await seed();
  const session = await db.debateSession.update({where:{id:claim.sessionId},data:{
    evaluationStatus:'COMPLETED',evaluation:{create:{guarded:false,status:'COMPLETED',rubricVersion:'previous',
      modelId:'old fixture',evaluatedAt:new Date(),claimChecks:{create:{claimParaphrase:'Historical claim',
        verdict:'supported',sources:{create:source}}}}},
  }});
  expect(await store.result(session.id,members[0])).toMatchObject({failureCode:'HISTORICAL_RESULT',participantResults:[]});
  const {getFrontendSessionResultForUser} = await import('../src/evaluation-history.js');
  expect(await getFrontendSessionResultForUser(db,session.id,members[0])).toMatchObject({
    state:'completed',participants:[{total:null},{total:null}],claims:[{participantId:'',source:null,label:'insufficient'}],
  });
});

it('rejects copied catalog metadata without a retrieval record and rolls back both score writes', async()=>{
  const claim=await seed();
  const id=(await store.claim(claim))!;
  const signal=new AbortController().signal;
  const valid=verifyOffline(JSON.stringify({speech:[{speaker:'speaker1',text:'HTTP defaults to port 80.'}]}),members);
  const copied=structuredClone(valid);
  copied.claims[0].sources[0].accessedAt='2025-04-20T12:30:00.000Z';
  const rows=scoreOutput(fixtureScores(),members);
  await expect(store.complete(id,rows,signal,copied)).rejects.toThrow();
  expect(await db.participantResult.count({where:{evaluationId:id}})).toBe(0);
  expect(await db.claimCheck.count({where:{evaluationId:id}})).toBe(0);
  expect((await store.result(claim.sessionId,members[0])).status).toBe('processing');
  await store.complete(id,rows,signal,valid);
  expect((await store.result(claim.sessionId,members[1])).participantResults).toHaveLength(2);
});

it('never presents authentic metadata bound to the wrong archived guarded claim as verified',async()=>{
  const {getFrontendSessionResultForUser,getSessionResultForUser}=await import('../src/evaluation-history.js');
  const claim=await seed();
  const id=(await store.claim(claim))!;
  const evidence=verifyOffline(JSON.stringify({speech:[{speaker:'speaker1',text:'HTTP defaults to port 80.'}]}),members);
  await store.complete(id,scoreOutput(fixtureScores(),members),new AbortController().signal,evidence);
  const original=await getFrontendSessionResultForUser(db,claim.sessionId,members[0]);
  expect(original).toMatchObject({state:'completed',claims:[{label:'supported',sources:evidence.claims[0].sources}]});
  // Emulate a legacy guarded row written before cross-claim validation.
  await db.claimCheck.updateMany({where:{evaluationId:id},data:{claimParaphrase:'Claimed default port for HTTPS: 443.'}});
  for(const user of members){
    const frontend=await getFrontendSessionResultForUser(db,claim.sessionId,user);
    expect(frontend).toMatchObject({state:'completed',claims:[{label:'insufficient',source:null,sources:[]}]});
    const dto=await getSessionResultForUser(db,claim.sessionId,user);
    expect(dto.result?.claimChecks[0]).toMatchObject({verdict:'insufficient_evidence',sources:[]});
    const official=await store.result(claim.sessionId,user);
    expect(official).toMatchObject({status:'completed',claimChecks:[{verdict:'insufficient_evidence',sources:[]}]});
    expect(official.participantResults).toHaveLength(2);
  }
});

it('reserves the last paid request atomically across concurrent attempts',async()=>{
  const month=new Date().toISOString().slice(0,7);
  await db.evidenceSearchBudget.upsert({where:{month},create:{month,reserved:monthlyRequestCap-1},update:{reserved:monthlyRequestCap-1}});
  const results=await Promise.all(Array.from({length:6},()=>reserveEvidenceRequest(db)));
  expect(results.filter(Boolean)).toHaveLength(1);
  expect((await db.evidenceSearchBudget.findUniqueOrThrow({where:{month}})).reserved).toBe(monthlyRequestCap);
  expect(await reserveEvidenceRequest(db)).toBe(false);
});
it('stores approved web evidence with proof and suppresses a changed verdict',async()=>{
  vi.stubEnv('AUTH_JWT_SECRET',randomBytes(32).toString('hex'));
  const claim=await seed(), id=await store.claim(claim);
  const evidence=issueWebClaim({participantId:members[0],claimParaphrase:'Sunlight provides solar energy.',verdict:'supported',
    explanation:'AI-assisted test assessment.',sources:[{title:'Solar energy',url:'https://www.energy.gov/eere/solar/solar-energy',accessedAt:new Date().toISOString()}]});
  await store.complete(id!,scoreOutput(fixtureScores(),members),new AbortController().signal,{mode:'web',claims:[evidence]});
  expect((await store.result(claim.sessionId,members[0])).claimChecks).toEqual([evidence]);
  await db.claimCheck.updateMany({where:{evaluationId:id!},data:{verdict:'contradicted'}});
  expect((await store.result(claim.sessionId,members[0])).claimChecks[0]).toMatchObject({verdict:'insufficient_evidence',sources:[]});
});
