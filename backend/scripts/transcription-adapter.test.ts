import { LiveKitTranscription } from '../src/livekit-transcription.js';
import { describe, it, expect, vi } from 'vitest';
import { TranscriptBuffer, type Segment } from '../src/transcript-buffer.js';
import { TranscriptionAdapter } from '../src/transcription-adapter.js';
const s='00000000-0000-4000-8000-000000000001', a='00000000-0000-4000-8000-000000000002', b='00000000-0000-4000-8000-000000000003';
async function* frames() { yield new Uint8Array([0,0]); }
describe('Member 4 adapter core',()=>{
  it.each(['reading','closing'])('identifies the stalled %s stage before timeout abort changes it',async stage=>{
    vi.useFakeTimers();
    const buffer=new TranscriptBuffer(s,[a,b],1000);
    let release!:()=>void;
    const blocked=new Promise<void>(resolve=>{release=resolve;});
    let closing=false;
    async function* audio(){await blocked;}
    const adapter=new TranscriptionAdapter(buffer,async()=>({write:async()=>{},close:async()=>{
      closing=true;await new Promise<void>(()=>{});
    },diagnostics:()=>({audioMs:0,lastFinalEndMs:0,closeRequested:closing,summaryReceived:false,closeCode:null})}),()=>{},30);
    try {
      const consume=adapter.consume({trackId:'TR_a',ownerIdentity:a,source:'microphone',frames:audio(),
        stopFrames:stage==='closing'?release:()=>{}});
      await vi.advanceTimersByTimeAsync(0);
      const ending=adapter.drain();
      await vi.advanceTimersByTimeAsync(31);await ending;
      expect(adapter.diagnostics().timedOut).toMatchObject([{stage,asr:{closeRequested:stage==='closing',summaryReceived:false}}]);
      expect(buffer.diagnostics().reasons).toContain(stage==='reading'?'RTC_STOP_TIMEOUT':'ASR_SUMMARY_TIMEOUT');
      expect(buffer.evaluationInput()).toBeNull();
      // An uncooperative fixture is intentionally unresolved; production stays ineligible.
      void consume;release();
    } finally {adapter.stop();vi.useRealTimers();}
  });
  it('times out an unfinished drain and rejects its late final instead of scoring it',async()=>{
    const buffer=new TranscriptBuffer(s,[a,b],1000);
    let stop!:()=>void;
    let writing!:()=>void;
    const blocked=new Promise<void>(resolve=>{stop=resolve;});
    const reading=new Promise<void>(resolve=>{writing=resolve;});
    async function* audio(){writing();await blocked;}
    const output:Segment[]=[];
    const adapter=new TranscriptionAdapter(buffer,async(receive,signal)=>({write:async()=>{},close:async()=>{
      await new Promise<void>(resolve=>signal.addEventListener('abort',()=>resolve(),{once:true}));
      receive({segmentId:a,revision:0,startMs:0,endMs:100,text:'late private fixture',isFinal:true});
    }}),line=>output.push(line),30);
    try {
      const captured=adapter.consume({trackId:'TR_a',ownerIdentity:a,source:'microphone',frames:audio(),stopFrames:stop});
      await reading;await adapter.drain();await captured;
      expect(buffer.diagnostics()).toMatchObject({captureComplete:false,reasons:expect.arrayContaining(['ASR_DRAIN_TIMEOUT'])});
      expect(output).toHaveLength(0);expect(buffer.evaluationInput()).toBeNull();
    } finally {adapter.stop();}
  });
  it('waits for a valid CPU recognizer final that arrives after the former five-second cutoff', async () => {
    const buffer = new TranscriptBuffer(s,[a,b],1000);
    let stop!: () => void;
    let entered!: () => void;
    const reading = new Promise<void>(resolve => { entered=resolve; });
    const blocked = new Promise<void>(resolve => { stop=resolve; });
    async function* audio() { entered(); await blocked; }
    const adapter = new TranscriptionAdapter(buffer,async receive=>({write:async()=>{},close:async()=>{
      await new Promise<void>(resolve=>setTimeout(resolve,6000));
      receive({segmentId:a,revision:0,startMs:0,endMs:100,text:'Synthetic late-final fixture',isFinal:true});
    }}),()=>{});
    try {
      const capture=adapter.consume({trackId:'TR_a',ownerIdentity:a,source:'microphone',frames:audio(),stopFrames:stop});
      await reading;
      await adapter.drain();
      expect(buffer.captureComplete).toBe(true);
      expect(buffer.snapshot(a)).toHaveLength(1);
      await capture;
    } finally { adapter.stop(); }
  },10000);
  it('routes independent audio streams to separate recognizers with verified attribution',async()=>{
    const buffer=new TranscriptBuffer(s,[a,b],1000); const output: Segment[]=[]; let count=0;
    const adapter=new TranscriptionAdapter(buffer,async receive=>{const id=++count;return {write:async()=>receive({segmentId:id===1?a:b,revision:0,startMs:0,endMs:10,text:'fixture '+id,isFinal:true}),close:async()=>{}};},segment=>output.push(segment));
    try { await Promise.all([adapter.consume({trackId:'TR_a',ownerIdentity:a,source:'microphone',frames:frames()}),adapter.consume({trackId:'TR_b',ownerIdentity:b,source:'microphone',frames:frames()})]); expect(count).toBe(2);expect(output.map(x=>x.participantId).sort()).toEqual([a,b]);expect(buffer.snapshot(a)?.filter(x=>x.isFinal).length).toBe(2); } finally {adapter.stop();}
  });
  it('does not open a recognizer for nonmembers or nonmicrophone tracks',async()=>{const buffer=new TranscriptBuffer(s,[a,b],1000);let count=0;const adapter=new TranscriptionAdapter(buffer,async()=>{count++;return {write:async()=>{},close:async()=>{}};},()=>{});try{await adapter.consume({trackId:'TR_bad',ownerIdentity:s,source:'microphone',frames:frames()});await adapter.consume({trackId:'TR_screen',ownerIdentity:a,source:'other',frames:frames()});expect(count).toBe(0);expect(buffer.captureComplete).toBe(false);}finally{adapter.stop();}});
  it('marks provider failure and clears temporary data on stop',async()=>{const buffer=new TranscriptBuffer(s,[a,b],1000);const adapter=new TranscriptionAdapter(buffer,async()=>{throw new Error('fixture outage');},()=>{});await adapter.consume({trackId:'TR_a',ownerIdentity:a,source:'microphone',frames:frames()});expect(buffer.captureComplete).toBe(false);adapter.stop();expect(buffer.snapshot(a)).toBeNull();});
  it('stops a blocked PCM read, accepts final output during drain and freezes afterward', async () => {
    const buffer = new TranscriptBuffer(s, [a, b], 1000);
    let unblock!: () => void;
    let entered!: () => void;
    const blocked = new Promise<void>(resolve => { unblock = resolve; });
    const reading = new Promise<void>(resolve => { entered = resolve; });
    async function* blockedFrames() {
      entered();
      await blocked;
    }
    const final = { segmentId: a, revision: 0, startMs: 0, endMs: 10, text: 'final fixture', isFinal: true };
    const output: Segment[] = [];
    const adapter = new TranscriptionAdapter(buffer, async receive => ({
      write: async () => {},
      close: async () => receive(final),
    }), segment => output.push(segment));
    try {
      const capturing = adapter.consume({
        trackId: 'TR_a', ownerIdentity: a, source: 'microphone', frames: blockedFrames(), stopFrames: unblock,
      });
      await reading;
      await adapter.drain();
      await capturing;
      expect(output).toMatchObject([{ ...final, participantId: a }]);
      expect(buffer.captureComplete).toBe(true);
      expect(buffer.bindTrack('TR_b', b)).toBeNull();
    } finally { adapter.stop(); }
  });

  it('accepts a replacement track while cancelling its old recognizer and ignores late callbacks', async () => {
    const buffer = new TranscriptBuffer(s, [a, b], 1000);
    let release!: () => void;
    let writing!: () => void;
    const blocked = new Promise<void>(resolve => { release = resolve; });
    const entered = new Promise<void>(resolve => { writing = resolve; });
    let oldReceive!: (result: unknown) => void;
    const output: Segment[] = [];
    const adapter = new TranscriptionAdapter(buffer, async receive => ({
      write: async () => receive({ segmentId: a, revision: 0, startMs: 0, endMs: 10, text: 'replacement', isFinal: true }),
      close: async () => {},
    }), segment => output.push(segment));
    const track = { trackId: 'TR_a', ownerIdentity: a, source: 'microphone' as const, frames: frames() };
    try {
      const old = adapter.consume(track, async receive => {
        oldReceive = receive;
        return { write: async () => { writing(); await blocked; }, close: async () => {} };
      });
      await entered;
      adapter.cancel(track.trackId);
      await adapter.consume({ ...track, frames: frames() });
      oldReceive({ segmentId: b, revision: 0, startMs: 0, endMs: 10, text: 'late old track', isFinal: true });
      release();
      await old;
      expect(output.map(line => line.text)).toEqual(['replacement']);
      expect(output[0]?.participantId).toBe(a);
      expect(buffer.captureComplete).toBe(false);
    } finally {
      release();
      adapter.stop();
    }
  });
});


it('shortens the hard purge deadline when an earlier authoritative finish arrives', async () => {
  vi.useFakeTimers();
  const started = Date.now();
  const expired = vi.fn();
  const capture = new LiveKitTranscription(s, [a, b], started, started + 120000,
    async () => { throw new Error('Unexpected recognizer'); }, () => {}, expired);
  try {
    const accept = capture.buffer.bindTrack('TR_fixture', a)!;
    accept({ segmentId: b, revision: 0, startMs: 5, endMs: 20, text: 'temporary', isFinal: true });
    await vi.advanceTimersByTimeAsync(2000);
    await capture.finish(started + 2000);
    await capture.finish(started + 1000);
    await vi.advanceTimersByTimeAsync(298999);
    expect(capture.buffer.snapshot(a)?.length).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(capture.buffer.snapshot(a)).toBeNull();
    expect(expired).toHaveBeenCalledOnce();
  } finally {
    capture.dispose();
    vi.useRealTimers();
  }
});
