// Two concurrent synthetic English utterances. The measured boundary is the ROOM
// recognizer transport, so browser capture and WebRTC transit are outside the clock.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { whisperLiveKit } from '../src/whisper-livekit.js';
import type { Recognition } from '../src/transcript-buffer.js';

const fixtures = [
  { voice: 'slt', reference: 'The library has lots of books' },
  { voice: 'rms', reference: 'City parks are open to everyone' },
];
const words = (s: string) => s.toLowerCase().match(/[a-z0-9']+/g) ?? [];

function wordErrors(reference: string[], heard: string[]) {
  let row = Array.from({ length: heard.length + 1 }, (_, i) => i);
  for (const word of reference) {
    const next = [row[0] + 1];
    for (const [i, candidate] of heard.entries()) {
      next.push(Math.min(row[i + 1] + 1, next[i] + 1, row[i] + Number(candidate !== word)));
    }
    row = next;
  }
  return row[heard.length];
}

async function main() {
  const open = whisperLiveKit(process.env.WHISPERLIVEKIT_URL ?? 'ws://127.0.0.1:18725');
  const audio = fixtures.map(({ voice, reference }) => execFileSync('ffmpeg', [
    '-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', `flite=text=${reference}:voice=${voice}`,
    '-ar', '16000', '-ac', '1', '-f', 's16le', 'pipe:1',
  ]));
  const results = await Promise.all(fixtures.map(async ({ voice, reference }, i) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    const finals: { text: string; at: number }[] = [];
    let failed = false;
    try {
      const stream = await open(value => {
        const line = value as Recognition;
        assert.equal(line.isFinal, true);
        finals.push({ text: line.text, at: performance.now() });
      }, controller.signal, () => { failed = true; controller.abort(); });
      const pcm = Buffer.concat([audio[i], Buffer.alloc(4 * 32000)]);
      const start = performance.now();
      for (let offset = 0; offset < pcm.length; offset += 640) {
        const frame = pcm.subarray(offset, offset + 640);
        await delay(Math.max(0, start + (offset + frame.length) / 32 - performance.now()));
        await stream.write(frame);
      }
      await stream.close();
      assert.ok(!failed && !controller.signal.aborted, 'Provider did not drain');
      const heard = finals.map(line => line.text).join(' ');
      const referenceWords = words(reference).length;
      const errors = wordErrors(words(reference), words(heard));
      const speechFileMs = audio[i].length / 32;
      return { voice, reference, heard, referenceWords, errors, wer: errors / referenceWords,
        speechFileMs, finals: finals.length, lastFinalAfterClipMs: finals.length
          ? Math.round(finals[finals.length - 1].at - start - speechFileMs) : null };
    } finally {
      clearTimeout(timeout);
      controller.abort();
    }
  }));
  console.log(JSON.stringify(results, null, 2));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
