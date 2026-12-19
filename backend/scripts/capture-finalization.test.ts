import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveKitTranscription } from '../src/livekit-transcription.js';
import { finalizeCapture } from '../src/capture-finalization.js';
import { randomUUID } from 'node:crypto';
import type { Recognition } from '../src/transcript-buffer.js';

// Only the RTC transport is simulated. Real adapter, buffer and finalizer run.
const rtc = vi.hoisted(()=>({room:null as any,feeds:new Map<string,ReadableStreamDefaultController<any>>(),Track:null as any}));
vi.mock('@livekit/rtc-node', async()=>{
 const {EventEmitter}=await import('node:events');
 class Room extends EventEmitter {
  remoteParticipants=new Map();
  constructor(){super();rtc.room=this;}
  async connect(){}
  async disconnect(){this.emit('disconnected');}
 }
 class RemoteAudioTrack {constructor(readonly owner:string){}}
 rtc.Track=RemoteAudioTrack;
 class AudioStream {
  private readonly stream:ReadableStream;
  constructor(track:RemoteAudioTrack){this.stream=new ReadableStream({start(controller){rtc.feeds.set(track.owner,controller);},cancel(){rtc.feeds.delete(track.owner);}});}
  getReader(){return this.stream.getReader();}
 }
 const RoomEvent=Object.fromEntries(['TrackPublished','TrackSubscribed','TrackUnsubscribed','TrackMuted','TrackUnmuted','ParticipantDisconnected','TrackSubscriptionFailed','Reconnecting','Disconnected'].map(k=>[k,k==='Disconnected'?'disconnected':k]));
 return {Room,RemoteAudioTrack,AudioStream,RoomEvent,TrackKind:{KIND_AUDIO:1},TrackSource:{SOURCE_MICROPHONE:1}};
});
const s='00000000-0000-4000-8000-000000000001',a='00000000-0000-4000-8000-000000000002',b='00000000-0000-4000-8000-000000000003';
let capture:LiveKitTranscription;
let clock:ReturnType<typeof setInterval>;
beforeEach(()=>{vi.useFakeTimers();rtc.feeds.clear();});
afterEach(()=>{clearInterval(clock);capture?.dispose();vi.useRealTimers();});
async function fixture(skip:(owner:string,elapsed:number)=>boolean=()=>false,finalWord=true,drainDelay=0) {
 const started=Date.now();
 const published:unknown[]=[];
 capture=new LiveKitTranscription(s,[a,b],started,started+8000,async(receive)=>{
  let ms=0;
  return {write:async(frame)=>{
   ms+=frame.byteLength/32;
   if(ms===1000) receive({segmentId:randomUUID(),revision:0,startMs:0,endMs:1000,text:'synthetic '.repeat(49),isFinal:true});
  },close:async()=>{
   if(drainDelay) await new Promise(resolve=>setTimeout(resolve,drainDelay));
   if(finalWord) receive({segmentId:randomUUID(),revision:0,startMs:Math.max(1000,ms-100),endMs:ms,text:'final',isFinal:true});
  }};
 },line=>published.push(line),()=>{});
 await capture.connect('fixture',async()=>'fixture');
 for(const owner of [a,b]) rtc.room.emit('TrackSubscribed',new rtc.Track(owner),{sid:'TR_'+owner,source:1},{identity:owner});
 clock=setInterval(()=>{
  const elapsed=Date.now()-started;
  for(const owner of [a,b]) if(!skip(owner,elapsed)) rtc.feeds.get(owner)?.enqueue({data:new Int16Array(16000)});
 },1000);
 await vi.advanceTimersByTimeAsync(0);
 return {started,published};
}
describe('canonical capture finalization',()=>{
 it.each([['timer',false],['timer',true],['manual',false],['manual',true]] as const)('accepts final words after participant teardown on %s end, deliberate mute: %s',async(mode,toggled)=>{
  const {started}=await fixture(()=>false,true,6000);
  await vi.advanceTimersByTimeAsync(1000);
  if(toggled) for(const owner of [a,b]) rtc.room.emit('TrackMuted',{source:1},{identity:owner});
  await vi.advanceTimersByTimeAsync(1000);
  if(toggled) for(const owner of [a,b]) rtc.room.emit('TrackUnmuted',{source:1},{identity:owner});
  await vi.advanceTimersByTimeAsync(mode==='timer'?6000:2500);
  clearInterval(clock);
  const end=started+(mode==='timer'?8000:4500);
  const finishing=finalizeCapture(capture,end,'fixture',[a,b]);
  // Browser stops its track and disconnects as soon as it sees FINISHING.
  for(const owner of [a,b]) {
   rtc.room.emit('TrackMuted',{source:1},{identity:owner});
   rtc.room.emit('ParticipantDisconnected',{identity:owner});
  }
  // No new PCM arrives to unblock a pending read. Cancellation must do that.
  await vi.advanceTimersByTimeAsync(1);
  expect(capture.diagnostics().transport.pending.map(job=>job.stage)).toEqual(['closing','closing']);
  await vi.advanceTimersByTimeAsync(6000);
  const result=await finishing;
  expect(result.diagnostics).toMatchObject({captureComplete:true,eligible:true,mutedSlots:toggled?[1,2]:[],
   transport:{pendingJobs:0},speakers:[{finalWords:50},{finalWords:50}]});
 });
 it.each(['timer','manual'])('drains and snapshots diagnostics before purging on %s termination',async mode=>{
  const {started,published}=await fixture(()=>false,true,6000);
  await vi.advanceTimersByTimeAsync(mode==='timer'?8000:4500);
  clearInterval(clock);
  const ending=finalizeCapture(capture,started+(mode==='timer'?8000:4500),'private-topic',[a,b]);
  await vi.advanceTimersByTimeAsync(6000);
  const result=await ending;
  expect(result.captureComplete).toBe(true);
  expect(result.input).not.toBeNull();
  expect(result.diagnostics).toMatchObject({eligible:true,reasons:[],speakers:[{slot:1,finalWords:50},{slot:2,finalWords:50}]});
  expect(published).toHaveLength(4);
  expect(capture.buffer.snapshot(a)).toBeNull();
  expect(JSON.stringify(result.diagnostics)).not.toMatch(/private-topic|synthetic|00000000|TR_/);
 });
 it.each([5000,5001])('reports the five-second SRS boundary without dropping valid finals at %i ms',async delay=>{
  const {started}=await fixture(()=>false,true,delay);
  await vi.advanceTimersByTimeAsync(4500);
  clearInterval(clock);
  const ending=finalizeCapture(capture,started+4500,'fixture',[a,b]);
  await vi.advanceTimersByTimeAsync(delay);
  const result=await ending;
  expect(result.diagnostics).toMatchObject({
   asrDrainMs:delay,endToFreezeMs:delay,withinSrsDrainLimit:delay<=5000,
   eligible:true,captureComplete:true,frozen:true,speakers:[{finalWords:50},{finalWords:50}]
  });
  expect(result.input).not.toBeNull();
 });

 it('includes a delayed finish notification in the end-to-freeze measurement',async()=>{
  const {started}=await fixture(()=>false,true,4500);
  await vi.advanceTimersByTimeAsync(4000);
  clearInterval(clock);
  await vi.advanceTimersByTimeAsync(800);
  const ending=finalizeCapture(capture,started+4000,'fixture',[a,b]);
  await vi.advanceTimersByTimeAsync(4500);
  expect((await ending).diagnostics).toMatchObject({
   asrDrainMs:4500,endToFreezeMs:5300,withinSrsDrainLimit:false,eligible:true
  });
 });

 it('distinguishes insufficient words from incomplete audio capture',async()=>{
  const {started}=await fixture(()=>false,false);
  await vi.advanceTimersByTimeAsync(4500);clearInterval(clock);
  const result=await finalizeCapture(capture,started+4500,'topic',[a,b]);
  expect(result.captureComplete).toBe(true);
  expect(result.input).toBeNull();
  expect(result.diagnostics.reasons).toEqual(['MINIMUM_WORDS_NOT_MET']);
 });
 it('keeps visible attributed speech but rejects PCM gaps during microphone mute',async()=>{
  const {started,published}=await fixture((owner,elapsed)=>owner===a && elapsed>=2000 && elapsed<=5000);
  await vi.advanceTimersByTimeAsync(1000);
  rtc.room.emit('TrackMuted',{source:1},{identity:a});
  await vi.advanceTimersByTimeAsync(6000);clearInterval(clock);
  const result=await finalizeCapture(capture,started+7000,'topic',[a,b]);
  expect(published.length).toBeGreaterThan(0);
  expect((published[0] as Recognition)).toHaveProperty('attributionStatus','verified');
  expect(result.captureComplete).toBe(false);expect(result.input).toBeNull();
  expect(result.diagnostics).toMatchObject({mutedSlots:[1],reasons:expect.arrayContaining(['PCM_CLOCK_GAP','END_COVERAGE_GAP'])});
 });
 it('rejects a late-starting microphone even if both speakers have enough words',async()=>{
  const {started}=await fixture((owner,elapsed)=>owner===a && elapsed<4000);
  await vi.advanceTimersByTimeAsync(7000);clearInterval(clock);
  const result=await finalizeCapture(capture,started+7000,'topic',[a,b]);
  expect(result.captureComplete).toBe(false);expect(result.input).toBeNull();
  expect(result.diagnostics.reasons).toContain('START_COVERAGE_GAP');
 });
 it('reports absent capture without fabricating input',async()=>{
  const result=await finalizeCapture(undefined,Date.now(),'private-topic',[a,b]);
  expect(result).toMatchObject({input:null,captureComplete:false,diagnostics:{reasons:['CAPTURE_MISSING']}});
 });
});

describe('capture startup barrier acceptance', () => {
  async function prepare(owners: string[]) {
    const started = Date.now();
    const write = vi.fn(async (_frame: Uint8Array) => {});
    capture = new LiveKitTranscription(
      s, [a, b], started, started + 8000,
      async () => ({ write, close: async () => {} }),
      () => {}, () => {}, true
    );

    await capture.connect('fixture', async () => 'fixture');

    for (const owner of owners) {
      rtc.room.emit(
        'TrackSubscribed',
        new rtc.Track(owner),
        { sid: 'TR_' + owner, source: 1 },
        { identity: owner }
      );
    }

    clock = setInterval(() => {
      for (const owner of owners) {
        rtc.feeds.get(owner)?.enqueue({
          data: new Int16Array(320)
        });
      }
    }, 20);

    await vi.advanceTimersByTimeAsync(0);
    return write;
  }

  it('prepares both microphones without sending pre-start PCM', async () => {
    const write = await prepare([a, b]);
    const ready = capture.waitUntilReady(500);

    await vi.advanceTimersByTimeAsync(200);
    await ready;

    expect(capture.isPreparing).toBe(true);
    expect(capture.preparingFor([b, a])).toBe(true);
    expect(capture.preparingFor([a, a])).toBe(false);
    expect(write).not.toHaveBeenCalled();

    const started = Date.now();
    capture.activate(started, started + 8000);

    await vi.advanceTimersByTimeAsync(100);

    expect(capture.isPreparing).toBe(false);
    expect(capture.preparingFor([a, b])).toBe(false);
    expect(write).toHaveBeenCalled();
    expect(capture.buffer.captureComplete).toBe(true);
  });

  it('rejects startup when a participant microphone is missing', async () => {
    await prepare([a]);

    const rejected = expect(
      capture.waitUntilReady(120)
    ).rejects.toThrow('Capture startup barrier failed');

    await vi.advanceTimersByTimeAsync(140);
    await rejected;
  });
});

describe('manual end while the database transition is pending', () => {
  async function finishDuringSpeech(lagMs: number, invalidFinal = false) {
    const start = Date.now();
    const sent: number[] = [];
    capture = new LiveKitTranscription(s, [a, b], start, start + 8000, async receive => {
      const index = sent.push(0) - 1;
      return {
        async write(pcm) { sent[index] += pcm.byteLength; },
        async close() {
          receive({ segmentId: randomUUID(), revision: 0, startMs: 0,
            endMs: sent[index] / 32 + (invalidFinal ? 1 : 0), text: 'word '.repeat(50), isFinal: true });
        }
      };
    }, () => {}, () => {});
    await capture.connect('fixture', async () => 'fixture');
    for (const owner of [a, b]) {
      rtc.room.emit('TrackSubscribed', new rtc.Track(owner), { sid: 'TR_' + owner, source: 1 }, { identity: owner });
    }
    clock = setInterval(() => {
      for (const owner of [a, b]) rtc.feeds.get(owner)?.enqueue({ data: new Int16Array(320) });
    }, 20);
    await vi.advanceTimersByTimeAsync(4000);
    clearInterval(clock);
    const end = start + 4000 - lagMs;
    const result = await finalizeCapture(capture, end, 'fixture', [a, b]);
    return { sent, result };
  }

  it.each([0, 31, 33, 42, 80])('sends exactly the authorized PCM through a %i ms late notification', async lag => {
    const { sent, result } = await finishDuringSpeech(lag);
    expect(sent).toEqual([(4000 - lag) * 32, (4000 - lag) * 32]);
    expect(result.diagnostics).toMatchObject({ eligible: true, reasons: [], endToFreezeMs: lag });
    expect(result.input).not.toBeNull();
  });

  it('still rejects an ASR final one millisecond beyond the cutoff', async () => {
    const { result } = await finishDuringSpeech(33, true);
    expect(result.diagnostics.reasons).toContain('SEGMENT_AFTER_END');
    expect(result.input).toBeNull();
  });

  it('cannot retract PCM already submitted before an unusually late end notification', async () => {
    const { result } = await finishDuringSpeech(180);
    expect(result.diagnostics.reasons).toContain('SEGMENT_AFTER_END');
    expect(result.input).toBeNull();
  });
});

// Timing markers in the RTC fixture stand for whole or partial words.
// Simulate a pause without PCM, then a new marker strictly after the authorized end.
describe('manual cutoff after a gap in the microphone clock', () => {
  async function withPause(lag: number, missing: number, marker: boolean, tighten = false) {
    const started = Date.now();
    const end = started + 4000;
    let slot = 0;
    capture = new LiveKitTranscription(s, [a,b], started, started+8000, async receive => {
      const i = slot++;
      let samples = 0, marked = 0;
      return {
        async write(bytes) {
          const pcm = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2);
          samples += pcm.length;
          for (const v of pcm) if (v === 30001) marked++;
        },
        async close() {
          receive({segmentId:randomUUID(),revision:0,startMs:0,endMs:2000,
            text:'word '.repeat(i || !marker ? 50 : 49),isFinal:true});
          if (!i && marked && marker) {
            receive({segmentId:randomUUID(),revision:0,startMs:(samples-marked)/16,
              endMs:samples/16,text:'endmarker',isFinal:true});
          }
        }
      };
    }, () => {}, () => {});
    await capture.connect('fixture',async () => 'fixture');
    for (const owner of [a,b]) {
      rtc.room.emit('TrackSubscribed',new rtc.Track(owner),{sid:'TR_'+owner,source:1},{identity:owner});
    }
    clock = setInterval(() => {
      const ms = Date.now()-started;
      if (ms === 1020) rtc.room.emit('TrackMuted',{source:1},{identity:a});
      if (ms === 1620) rtc.room.emit('TrackUnmuted',{source:1},{identity:a});
      for (const owner of [a,b]) {
        if (owner===a && ms>1000 && ms<=1000+missing) continue;
        const data = new Int16Array(320).fill(marker && ms>4000 ? 30001 : 1);
        rtc.feeds.get(owner)?.enqueue({data});
      }
    },20);
    await vi.advanceTimersByTimeAsync(4000+lag);
    clearInterval(clock);
    if (tighten) await capture.finish(end+lag);
    return finalizeCapture(capture,end,'fixture',[a,b]);
  }

  it.each([60,180,500])('blocks a post-end marker shifted earlier by a 600 ms gap with %i ms late notice', async lag => {
    const r = await withPause(lag,600,true);
    expect(r.diagnostics.reasons).toContain('PCM_CLOCK_GAP');
    expect(r.input).toBeNull();
  });
  it('checks the earlier authoritative end even after a previous drain',async () => {
    const r = await withPause(60,600,true,true);
    expect(r.diagnostics.reasons).toContain('PCM_CLOCK_GAP');
    expect(r.input).toBeNull();
  });
  it.each([0,600])('retains safely earlier speech with %i ms of omitted PCM',async missing => {
    const r = await withPause(60,missing,false);
    expect(r.diagnostics.reasons).toEqual([]);
    expect(r.input).not.toBeNull();
  });
});
