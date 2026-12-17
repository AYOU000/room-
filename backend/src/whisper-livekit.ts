import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import { z } from 'zod';
import type { OpenRecognizer } from './transcription-adapter.js';
import { hasSpeechText } from './transcript-quality.js';
import type { CaptureGap } from './capture-diagnostics.js';

const TIMESTAMP_TOLERANCE_MS = 100;

const result = z.object({
  type: z.literal('Results'),
  start: z.number().nonnegative(),
  duration: z.number().nonnegative(),
  is_final: z.literal(true),
  channel: z.object({ alternatives: z.tuple([z.object({ transcript: z.string() })]) }),
});

/** WhisperLiveKit 0.2.26 Deepgram-compatible PCM endpoint. */
export function whisperLiveKit(base: string): OpenRecognizer {
  const url = new URL('/v1/listen', base);
  if (!['ws:', 'wss:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('WHISPERLIVEKIT_URL must be a WebSocket URL without credentials');
  }
  url.search = new URLSearchParams({
    encoding: 'linear16', sample_rate: '16000', channels: '1',
    interim_results: 'false', endpointing: 'true',
  }).toString();

  return async (receive, signal, onFailure) => {
    signal.throwIfAborted();
    const socket = new WebSocket(url, { handshakeTimeout: 3000, maxPayload: 262144, perMessageDeflate: false });
    const abort = () => socket.terminate();
    signal.addEventListener('abort', abort, { once: true });

    let closing = false;
    let ready = false;
    let summary = false;
    let failed = false;
    let closeCode: number | null = null;
    let keepAlive: ReturnType<typeof setInterval> | undefined;
    let lastAudioAt = Date.now();
    const fail = (reason: CaptureGap = 'ASR_TRANSPORT_ERROR') => {
      if (failed || signal.aborted) return;
      failed = true;
      onFailure(reason);
      socket.terminate();
    };
    const finished = new Promise<boolean>(resolve => {
      socket.on('error', () => fail('ASR_TRANSPORT_ERROR'));
      socket.once('close', code => {
        closeCode = code;
        signal.removeEventListener('abort', abort);
        clearInterval(keepAlive);
        const drained = closing && summary && !failed && code === 1000;
        if (!drained) fail('ASR_PREMATURE_CLOSE');
        resolve(drained);
      });
    });
    let audioMs = 0;
    let lastEnd = 0;
    let lastLexicalEndMs = 0;
    let lexicalFinals = 0;
    let nonSpeechFinals = 0;
    let lastResult: { start: number; end: number; text: string } | undefined;
    let markReady!: () => void;
    const startup = new Promise<void>((resolve, reject) => {
      markReady = resolve;
      void finished.then(() => reject(new Error('ASR connection closed')));
    });
    const startupTimer = setTimeout(() => fail('ASR_STARTUP_TIMEOUT'), 3000);
    socket.on('message', (data, binary) => {
      if (failed || signal.aborted) return;
      try {
        if (binary) throw new Error();
        const message = JSON.parse(data.toString());
        if (message.type === 'Error' && ['ASR_DECODER_NO_PROGRESS','ASR_INFERENCE_FAILED'].includes(message.code)) {
          fail(message.code as CaptureGap); return;
        }
        if (message.type === 'Metadata') {
          const duration = z.number().nonnegative().parse(message.duration);
          if (!ready && duration === 0) {
            ready = true;
            markReady();
          } else if (closing && ready && Math.abs(duration * 1000 - audioMs) <= 1) {
            summary = true;
          } else {
            fail('ASR_SUMMARY_MISMATCH'); return;
          }
          return;
        }
        if (!ready || summary) throw new Error();
        const payload = result.parse(message);
        const words = payload.channel.alternatives[0].transcript.trim();
        if (!words) return;
        const reportedStart = Math.round(payload.start * 1000);
        const endMs = Math.round((payload.start + payload.duration) * 1000);
        // An identical delivery is not additional speech. Distinct time ranges
        // remain intact, including legitimate rhetorical repetition.
        if (lastResult?.start === reportedStart && lastResult.end === endMs && lastResult.text === words) return;
        // LocalAgreement can shift a newly committed word back across the previous boundary.
        if (reportedStart < lastEnd - TIMESTAMP_TOLERANCE_MS || endMs < lastEnd ||
            endMs > audioMs + TIMESTAMP_TOLERANCE_MS || reportedStart > audioMs) { fail('ASR_INVALID_TIMING'); return; }
        const startMs = Math.max(lastEnd, reportedStart);
        lastEnd = Math.min(endMs, Math.floor(audioMs));
        lastResult = { start: reportedStart, end: endMs, text: words };
        if (!hasSpeechText(words)) { nonSpeechFinals++; return; }
        lexicalFinals++;
        lastLexicalEndMs = lastEnd;
        receive({ segmentId: randomUUID(), revision: 0, startMs, endMs: lastEnd, text: words, isFinal: true });
      } catch {
        fail('ASR_INVALID_MESSAGE');
      }
    });

    try { await startup; } finally { clearTimeout(startupTimer); }
    // Muted RTC tracks may deliver no PCM. Keep the ASR socket alive without
    // inventing silence samples or treating missing audio as captured coverage.
    keepAlive = setInterval(() => {
      if (!closing && socket.readyState === WebSocket.OPEN && Date.now() - lastAudioAt >= 10000) {
        socket.send(JSON.stringify({type:'KeepAlive'}), error => { if (error) fail(); });
      }
    }, 10000);
    keepAlive.unref();
    return {
      diagnostics: () => ({audioMs,lastFinalEndMs:lastEnd,lastLexicalEndMs,lexicalFinals,nonSpeechFinals,
        closeRequested:closing,summaryReceived:summary,closeCode}),
      async write(frame) {
        if (socket.readyState !== WebSocket.OPEN || socket.bufferedAmount + frame.byteLength > 64000) {
          fail('ASR_BACKPRESSURE');
          throw new Error('ASR stream unavailable');
        }
        audioMs += frame.byteLength / 32;
        lastAudioAt = Date.now();
        // Enqueue synchronously. Waiting on a network callback per frame would allow
        // the RTC SDK's readable stream to accumulate unbounded audio.
        socket.send(frame, { binary: true }, error => { if (error) fail(); });
      },
      async close() {
        if (signal.aborted) return;
        if (socket.readyState !== WebSocket.OPEN) throw new Error('ASR stream unavailable');
        closing = true;
        clearInterval(keepAlive);
        socket.send(JSON.stringify({ type: 'CloseStream' }), error => { if (error) fail(); });
        if (!await finished) throw new Error('ASR drain incomplete');
      },
    };
  };
}
