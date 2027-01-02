import { afterEach, expect, it, vi } from 'vitest';
import * as transcription from '../src/groq-transcription.js';
import { configuredProvider } from '../src/evaluation-provider.js';
import { fixtureScores } from './evaluation-fixture.js';
import { roomSnapshotSchema } from '../src/room-contracts.js';

const config = { ROOM_GROQ_ENABLED:'true', GROQ_API_KEY:'fixture-only', CONSENT_VERSION:'privacy-groq-v1',
  EVALUATION_APPROVED:'true', EVALUATION_PROVIDER:'groq', EVALUATION_MODEL:'openai/gpt-oss-120b', EVALUATION_CONSENT_VERSION:'privacy-groq-v1' };
afterEach(() => vi.unstubAllGlobals());
it('requires explicit activation and matching consent for cloud recognition', () => {
  for (const k of ['ROOM_GROQ_ENABLED','GROQ_API_KEY','CONSENT_VERSION']) {
    expect(transcription.configuredGroqRecognizer({...config,[k]:''})).toBeUndefined();
  }
  expect(transcription.configuredGroqRecognizer(config)).toBeTypeOf('function');
});
it('routes the exact reviewed scoring model to Groq only and rejects stale consent', async () => {
  const transport = vi.fn(async (_url: string, _init: RequestInit) => Response.json({
    choices:[{finish_reason:'stop',message:{content:JSON.stringify(fixtureScores())}}]
  }));
  vi.stubGlobal('fetch', transport);
  expect(configuredProvider({...config,EVALUATION_CONSENT_VERSION:'privacy-v1'})).toBeUndefined();
  expect(configuredProvider({...config,EVALUATION_MODEL:'unreviewed/model'})).toBeUndefined();
  expect(configuredProvider({...config,ROOM_GROQ_ENABLED:'false'})).toBeUndefined();
  await expect(configuredProvider(config)!.evaluate('{}',new AbortController().signal)).resolves.toEqual(fixtureScores());
  const [url,init] = transport.mock.calls[0];
  expect(url).toBe('https://api.groq.com/openai/v1/chat/completions');
  expect(init.redirect).toBe('error');
  expect(JSON.parse(String(init.body))).toMatchObject({model:'openai/gpt-oss-120b',response_format:{type:'json_schema'},reasoning_effort:'low'});
});
it('flushes per-track WAV chunks and offsets timestamps across chunks without blocking PCM writes', async () => {
  const transport = vi.fn(async (_url: string, _init: RequestInit) =>
    Response.json({segments:[{start:0.1,end:0.6,text:'Synthetic words'}]}));
  vi.stubGlobal('fetch',transport);
  const receive = vi.fn(), failure = vi.fn();
  const rec = await transcription.configuredGroqRecognizer(config)!(receive,new AbortController().signal,failure);
  const frame=Uint8Array.from({length:64000},(_,i)=>i % 2 ? 5 : 50);
  for(let i=0;i<15;i++) await rec.write(frame);
  await new Promise(resolve=>setTimeout(resolve,10));
  await rec.write(frame);
  await rec.close();
  expect(transport).toHaveBeenCalledTimes(2);
  const [url,init] = transport.mock.calls[0];
  const form=init.body as FormData;
  expect(url).toBe('https://api.groq.com/openai/v1/audio/transcriptions');
  expect(form.get('model')).toBe('whisper-large-v3-turbo');
  expect(form.get('response_format')).toBe('verbose_json');
  const bin=Buffer.from(await (form.get('file') as File).arrayBuffer());
  expect(bin.toString('ascii',0,4)).toBe('RIFF');
  expect(bin.readUInt32LE(24)).toBe(16000);
  expect(bin.readUInt32LE(40)).toBe(960000);
  expect(receive.mock.calls.map(x=>x[0])).toEqual([
    expect.objectContaining({startMs:100,endMs:600,isFinal:true,text:'Synthetic words'}),
    expect.objectContaining({startMs:30100,endMs:30600,isFinal:true,text:'Synthetic words'})
  ]);
  expect(failure).not.toHaveBeenCalled();
});
it('does not persist or send an all-zero PCM chunk',async()=>{
  const transport=vi.fn();vi.stubGlobal('fetch',transport);
  const rec=await transcription.configuredGroqRecognizer(config)!(vi.fn(),new AbortController().signal,vi.fn());
  await rec.write(new Uint8Array(32000));await rec.close();
  expect(transport).not.toHaveBeenCalled();
});
it('fails closed on provider errors or impossible timestamps',async()=>{
  for(const reply of [new Response('private',{status:429}),Response.json({segments:[{start:0,end:77,text:'forged'}]})]){
    vi.stubGlobal('fetch',vi.fn(async()=>reply));
    const failure=vi.fn(),receive=vi.fn();
    const rec=await transcription.configuredGroqRecognizer(config)!(receive,new AbortController().signal,failure);
    await rec.write(Uint8Array.from({length:32000},()=>1));
    await expect(rec.close()).rejects.toThrow();
    expect(failure).toHaveBeenCalledOnce();expect(receive).not.toHaveBeenCalled();
  }
});
it('accepts the provider-specific consent version in room events',()=>{
  expect(roomSnapshotSchema.shape.requiredConsentVersion.safeParse('privacy-groq-v1').success).toBe(true);
});
