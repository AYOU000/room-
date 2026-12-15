// Synthetic one-second silence, private local ASR only. Never evaluates speech.
const assert = require('node:assert/strict');
const {setTimeout:delay} = require('node:timers/promises');
const {whisperLiveKit} = require('../dist/whisper-livekit.js');
async function main() {
  assert.equal(process.env.EVALUATION_APPROVED,'false');
  assert.equal(process.env.EVIDENCE_LIVE_APPROVED,'false');
  const url = new URL(process.env.WHISPERLIVEKIT_URL);
  assert.ok(['transcription','127.0.0.1','localhost'].includes(url.hostname));
  const controller = new AbortController();
  const timeout = setTimeout(()=>controller.abort(),35000);
  const reasons = new Set();
  let segments = 0;
  try {
    const stream = await whisperLiveKit(url.toString())(()=>{segments++;},controller.signal,reason=>reasons.add(reason));
    for(let i=0;i<50;i++) {await stream.write(Buffer.alloc(640));await delay(20);}
    const began = performance.now();
    await stream.close();
    assert.equal(reasons.size,0);
    console.log(JSON.stringify({event:'capture.bridge.smoke',fixture:'synthetic_silence',pcmMs:1000,
      drainMs:Math.round(performance.now()-began),segments,drained:true,paidProvidersDisabled:true}));
  } finally {clearTimeout(timeout);controller.abort();}
}
main().catch(()=>{console.error('Local bridge smoke failed; no speech or exception content logged.');process.exitCode=1;});
