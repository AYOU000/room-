import { webConsent } from './public-evidence-contract.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { hasSpeechText } from './transcript-quality.js';
import type { OpenRecognizer } from './transcription-adapter.js';
import type { CaptureGap } from './capture-diagnostics.js';

export const groqConsent = 'privacy-groq-v1';
export function approvedGroqConsent(env:NodeJS.ProcessEnv,consent=env.CONSENT_VERSION){
  return consent===env.CONSENT_VERSION&&(consent===groqConsent||
    (consent===webConsent&&env.ROOM_DEEPSEEK_EVIDENCE_ENABLED==='true'&&!!env.EVIDENCE_API_KEY?.trim()));
}
const bytesPerMs = 32;
const chunkBytes = 30_000 * bytesPerMs;
const resultSchema = z.object({segments:z.array(z.object({
  start:z.number().finite().nonnegative(),end:z.number().finite().nonnegative(),
  text:z.string().max(4000),no_speech_prob:z.number().optional(),
})).max(512)});

function wav(pcm: Uint8Array): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(44 + pcm.length);
  const view = Buffer.from(bytes.buffer);
  view.write('RIFF',0);view.writeUInt32LE(bytes.length-8,4);view.write('WAVEfmt ',8);
  view.writeUInt32LE(16,16);view.writeUInt16LE(1,20);view.writeUInt16LE(1,22);
  view.writeUInt32LE(16000,24);view.writeUInt32LE(32000,28);
  view.writeUInt16LE(2,32);view.writeUInt16LE(16,34);view.write('data',36);view.writeUInt32LE(pcm.length,40);
  bytes.set(pcm,44);return bytes;
}

async function readResult(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('ASR_INVALID_MESSAGE');
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if (done) break;
      size += value.length;
      if (size > 128*1024) throw new Error('ASR_INVALID_MESSAGE');
      chunks.push(value);
    }
    return resultSchema.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
  } finally { chunks.length=0; await reader.cancel().catch(()=>{}); }
}

/** Cloud inference is explicit, server-only, and requires the corresponding consent notice. */
export function configuredGroqRecognizer(env: NodeJS.ProcessEnv = process.env, consent = env.CONSENT_VERSION): OpenRecognizer | undefined {
  const key = env.GROQ_API_KEY?.trim();
  if (env.ROOM_GROQ_ENABLED !== 'true' || !approvedGroqConsent(env,consent) || !key) return;
  return async (receive,signal,onFailure) => {
    signal.throwIfAborted();
    let buffer = new Uint8Array(chunkBytes);
    let length=0, submitted=0, audioMs=0, lastEnd=0, lexicalFinals=0, nonSpeechFinals=0;
    let closing=false, summary=false, failed=false;
    let pending: Promise<void> | undefined;
    const abort=()=>{ buffer.fill(0); length=0; };
    signal.addEventListener('abort',abort,{once:true});
    const fail=(reason:CaptureGap)=>{if(!failed && !signal.aborted){failed=true; onFailure(reason);} };
    async function send(pcm: Uint8Array, offset: number) {
      try {
        signal.throwIfAborted();
        // An exactly silent PCM chunk contains no speech; retain its time offset.
        if (!pcm.some(value=>value!==0)) return;
        const form=new FormData();
        form.set('file',new Blob([wav(pcm)],{type:'audio/wav'}),'chunk.wav');
        form.set('model','whisper-large-v3-turbo');
        form.set('response_format','verbose_json');
        form.append('timestamp_granularities[]','segment');
        form.set('temperature','0');
        const response=await fetch('https://api.groq.com/openai/v1/audio/transcriptions',{
          method:'POST',redirect:'error',headers:{Authorization:'Bearer '+key},body:form,
          signal:AbortSignal.any([signal,AbortSignal.timeout(12_000)]),
        });
        if (!response.ok) {
          console.warn(JSON.stringify({event:'transcription.groq_failure',httpStatus:response.status}));
          await response.body?.cancel();fail('ASR_INFERENCE_FAILED');throw new Error('ASR_INFERENCE_FAILED');
        }
        const {segments}=await readResult(response);
        signal.throwIfAborted();
        const duration=pcm.length/bytesPerMs;
        let previous=0;
        const validated=segments.map(segment=>{
          const start=Math.round(segment.start*1000), end=Math.round(segment.end*1000);
          if(start<previous || end<=start || end>duration+100 || start>=duration) throw new Error('ASR_INVALID_TIMING');
          previous=Math.min(end,Math.floor(duration));
          return {start, end:previous, text:segment.text.trim(), nonSpeech: !hasSpeechText(segment.text) || (segment.no_speech_prob ?? 0)>0.95};
        });
        for (const segment of validated) {
          if (segment.nonSpeech) {nonSpeechFinals++;continue;}
          const startMs=offset+segment.start,endMs=offset+segment.end;
          lastEnd=endMs; lexicalFinals++;
          receive({segmentId:randomUUID(),revision:0,startMs,endMs,text:segment.text,isFinal:true});
        }
      } catch {
        fail('ASR_INFERENCE_FAILED');
        throw new Error('Cloud transcription failed');
      } finally { pcm.fill(0); }
    }
    function flush() {
      if (!length) return;
      if (pending) {fail('ASR_BACKPRESSURE');throw new Error('Cloud transcription backlog');}
      const pcm=buffer.slice(0,length);
      const offset=Math.floor(submitted/bytesPerMs);
      submitted+=length; buffer.fill(0); length=0;
      // Do not await HTTP in the PCM read loop: the SDK otherwise queues frames.
      const task=send(pcm,offset);
      pending=task;
      void task.then(()=>{if(pending===task)pending=undefined;},()=>{if(pending===task)pending=undefined;});
    }
    return {
      diagnostics:()=>({audioMs,lastFinalEndMs:lastEnd,lastLexicalEndMs:lastEnd,lexicalFinals,nonSpeechFinals,
        closeRequested:closing,summaryReceived:summary,closeCode:summary?1000:null}),
      async write(frame) {
        signal.throwIfAborted();
        if(failed || closing || frame.length % 2 || frame.length>64000) throw new Error('Cloud transcription unavailable');
        audioMs+=frame.length/bytesPerMs;
        let offset=0;
        while(offset<frame.length) {
          const count=Math.min(chunkBytes-length,frame.length-offset);
          buffer.set(frame.subarray(offset,offset+count),length);length+=count;offset+=count;
          if(length===chunkBytes)flush();
        }
      },
      async close() {
        if (signal.aborted) return;
        closing=true;
        try {
          if(pending)await pending;
          if(failed)throw new Error('Cloud transcription failed');
          flush();
          if(pending)await pending;
          if(failed)throw new Error('Cloud transcription failed');
          summary=true;
        } finally {
          signal.removeEventListener('abort',abort);buffer.fill(0);buffer=new Uint8Array(0);length=0;
        }
      },
    };
  };
}
