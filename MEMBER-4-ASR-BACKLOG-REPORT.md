# Member 4: ASR backlog and abandoned drain investigation

December 13, 2026. Continues the existing Week 5–6 source changes. No commit,
push, merge, dependency installation or model download.

## Outcome

Two concrete defects were reproduced against the installed implementation and
guarded: a non-advancing faster-whisper decoder window, and a WhisperLiveKit
CloseStream drain that no longer observes client disconnection. Cancellation
also cannot interrupt an already running native inference call.

**The exact trigger of the historical browser failure is not confirmed.** The
unaltered service passed the new 185.48-second fixture before the guard was
installed. The guarded service subsequently passed both that fixture and a
185.5-second native LiveKit → ROOM → Whisper → canonical-buffer acceptance test.
These results do not establish that every browser microphone input will now
transcribe successfully. Failed/incomplete recognition still fails closed.

## Installed runtime inspected

- WhisperLiveKit 0.2.26; faster-whisper 1.2.1; CTranslate2 4.9.2; Python 3.12.
- Existing local model directory `/models/model`, approximately 73 MB model.bin.
  No model replacement or download. Docker memory allowance: 6.682 GiB.
- Existing arguments: `wlk serve --host 0.0.0.0 --port 8000 --model_dir
  /models/model --backend-policy localagreement --backend faster-whisper
  --pcm-input --warmup-file '' --log-level WARNING`.
- Installed defaults: minimum chunk 0.1 s, ASR coalescing disabled, VAD/VAC on;
  beam size 5, word timestamps, previous-text conditioning, device/compute auto.
  Faster-whisper defaults to four CPU threads and one worker. No new thread,
  precision, language, beam, VAD or model settings were applied.
- Model mount remains read-only; internal ASR network, non-root user,
  read-only filesystem, dropped capabilities and existing restart policy remain.

## Confirmed mechanisms

### Decoder can repeat the same audio window

The installed `WhisperModel.generate_segments()` can receive consecutive
zero timestamp tokens, produce no advancing word boundary and revisit the same
seek position. A deterministic fixture executes the **real installed decoder
loop and timestamp splitter**, stubbing only model inference/alignment output.
Without the guard it repeats decoding until the fixture stops it on call three;
with the guard it raises `ASR_DECODER_NO_PROGRESS` on call two. Ordinary output
and timestamps compare equal with/without the guard.

The guard checks the next iteration's actual cursor, after word alignment has
had its opportunity to advance it. It does not skip samples, alter text, invent
timestamps or mark the stream complete. This is scoped to ROOM's default
contiguous clip and explicitly version-gated dependencies.

The historical browser's decoder tokens were not recorded. This is a confirmed
implementation failure mechanism, **not proof that those exact tokens caused
the December 13 browser incident**.

### CloseStream blocks disconnect handling while waiting for inference

The installed Deepgram-compatible endpoint handles CloseStream by sending the
terminal audio signal, awaiting its results task, draining its event queue,
finishing the adapter, then sending processed-duration Metadata and closing.
It does not receive WebSocket disconnects during that wait. If inference never
finishes, neither the summary nor normal cleanup is reached. The ROOM snapshot
`stage=closing`, `summaryReceived=false` is consistent with this path; it rules
out a native reader still waiting to be stopped in that snapshot.

A regression runs the **actual installed endpoint** with a deterministically
stalled result generator. After CloseStream and client disconnect, unguarded
cleanup remains blocked. The guarded endpoint cleans up. Active-session
disconnects are tested separately and leave no pending test tasks.

The ASGI guard continues receiving disconnects while draining. Ordinary active
disconnects are forwarded to the installed receive loop; a blocked CloseStream
handler is cancelled. Native calls are tracked and shielded from cancellation
of their Python awaiters. If session cleanup/native work still remains 20 seconds
after termination/abort, the process exits with code 78 and the existing Docker
restart policy recycles it. A subprocess regression proves this exits even with
an uncancellable worker thread. No further inference is queued for a cancelled
handler. A native exception cannot be swallowed and followed by a successful
summary: a separate regression verifies failure propagation and close 1011.

**Tradeoff:** recycling the shared ASR process interrupts other captures using
it. Those captures also fail closed; this is recovery from abandoned work,
not a way to complete their transcripts. Production session isolation would be
a separate design change, outside this deadline-focused fix.

An initial experiment applied a 20-second limit to active native calls. It
restarted a streaming fixture and was rejected. The final implementation has
**no new active-inference deadline**. The 20-second watchdog bounds cleanup only;
ROOM's existing 30-second drain deadline is unchanged.

### CPU use and empty live transcripts

Before any restart, approximately 406% ASR CPU was observed with no established
ASR TCP clients. This demonstrates work/spinning outliving client connections;
it does not alone distinguish orphan inference from native worker spinning.
The initial long fixture completed and idle CPU subsequently fell to 0.3%.
Thus persistent overload was **not** reproduced by duration/cadence alone.

ROOM and both acceptance harnesses use 16-kHz mono PCM16, 640-byte/20-ms frames:
50 WebSocket audio messages per second per speaker, 100 combined. Each direct
185.48-second stream sends 9,274 messages. No material frame-cadence difference
was found. Content, microphone acoustics, browser audio processing and silence
patterns remain different from synthetic speech.

`lastFinalEndMs` was updated before punctuation-only text was filtered. It was
therefore not proof of recognized words, canonical segments or inference queue
progress. New counters distinguish `lexicalFinals`, `nonSpeechFinals`, and
`lastLexicalEndMs`. A regression advances the decoder cursor with punctuation
while correctly publishing zero speech. This explains how an empty live UI can
coexist with a nonzero decoder cursor, but original payloads were not retained
to establish which messages the historical recognizer produced.

## Measurements

Synthetic fixtures have alternating speech, long pauses, and trailing silence.
Their reference text and audio remain in memory; only numeric results are output.
The native fixture uses isolated temporary media participants and removes their
media room afterward. It does not create database debates or call scoring.

| Run | Submitted audio per speaker | Final words | Drain | Outcome |
| --- | ---: | --- | --- | --- |
| Original ASR, before guard | 185,480 ms | 174 / 50 | 51 / 54 ms | Both matching summaries, close 1000; browser timeout not reproduced |
| Guarded ASR, direct WebSocket | 185,480 ms | 177 / 98 | 32 / 43 ms | Both matching summaries, close 1000 |
| Guarded native LiveKit + ROOM canonical capture | 185,500 ms | 179 / 112 | 92 ms total | Complete, frozen, eligible; 46 segments, no gap reasons, zero pending jobs |

The direct guarded run averaged approximately 456.6% CPU through 180 seconds,
then 0.3% over the post-run idle interval. It completed 124 native calls with a
15,796-ms maximum; active sessions/calls returned to zero. The native run's
observed maximum call was 16,833 ms; subsequent idle Docker CPU was 0.22% and
memory 523.3 MiB. These are measurements of this local synthetic workload, not
a maximum-concurrency guarantee or proof of improved recognition accuracy.

Direct guarded word error rates were **2.3% / 52.8%** against the two known TTS
references (177 / 180 reference words). That substantial second-voice error rate
is an independent quality/fairness blocker. The difference from baseline word
counts is not established as an accuracy improvement caused by this guard.
Passing 50 words alone does not establish faithful transcription.

No larger model was downloaded. Memory alone might permit a larger model, but
high CPU use and 15–17-second individual calls provide insufficient latency
evidence to justify a model upgrade during this fix. Real microphone/echo/accent
accuracy remains unmeasured; a model comparison would need approved artifacts
and a representative accuracy/latency benchmark.

## Tests and deployment

- 35 targeted backend regressions passed: Whisper transport (10), transcription
  adapter (10), capture finalization (12), server media permissions (3).
- The final transport change was rechecked with its 10 tests. Backend source and
  test typechecks passed; final source compilation also passed.
- 8 Python regressions passed, including the installed decoder, installed bridge
  with both active/closing disconnects, swallowed-error rejection, and an actual
  subprocess exit for uncancellable aborted work.
- Final deployed-backend smoke: 1,000 ms synthetic silence, 51-ms drain, zero
  fabricated speech segments; ASR reported one completed session, zero active
  sessions/calls. Backend, ASR, LiveKit, frontend and PostgreSQL were healthy.
- The long native fixture verified server permissions by reading them back:
  preparation allows microphone publication without subscription/data; activation
  allows subscription; the hidden recognizer cannot publish.
- Earlier successful broad tests/frontend builds were not rerun. No frontend,
  permission policy, startup barrier or fairness rule was changed this turn.

The current ASR image was reused with `infra/compose.asr-guard.yml`, mounting the
guard read-only and retaining its exact existing command. The Dockerfile now
includes the same guard and pins the already-installed faster-whisper version
for future builds; that full ASR image build was deliberately not performed.

A standard backend offline build encountered a missing cached system-package
layer and stopped before installation. The successful backend update instead
compiled source on top of the existing local backend image, reusing all installed
dependencies with build-step networking disabled. Backend health passed, and
an in-memory before/after comparison verified the entire runtime environment
unchanged without printing or persisting its values. Paid evaluation and live
evidence remain disabled. Existing source fixes, local configuration, credentials,
models and database volumes are preserved; nothing was staged.

## Repeat without a manual debate

```powershell
# Installed decoder/bridge regressions, seconds; no model inference.
./infra/run-asr-tests.ps1

# Two concurrent streams, 185.48 seconds each, no backend/DB/providers.
./infra/run-asr-soak.ps1

# Actual native LiveKit, existing ASR and canonical eligibility, about 3 minutes.
./backend/scripts/run-capture-mute.ps1 -Mode automatic-disconnect -RealAsr -Soak -RequireEligible
```

The direct soak checks transport completion; it is not a canonical eligibility
test. The native command explicitly requires the existing eligibility rules.
The guard Compose override must accompany the existing Compose files until the
updated ASR Dockerfile is built; an old image recreated without the override
would omit the guard. No manual browser debate is required to repeat these tests.

## Files changed in this investigation

- `infra/room_asr_guard.py`, `infra/test_room_asr_guard.py`: version-scoped runtime
  guard and deterministic installed-code regressions.
- `infra/compose.asr-guard.yml`, `infra/WhisperLiveKit.Dockerfile`: activation with
  the existing image and inclusion in future builds.
- `infra/asr_soak.py`, `infra/run-asr-soak.ps1`, `infra/run-asr-tests.ps1`: repeatable
  long concurrent measurements and tests.
- `backend/src/whisper-livekit.ts`, `transcription-adapter.ts`,
  `capture-diagnostics.ts`, `backend/scripts/whisper-livekit.test.ts`: safe error
  codes, lexical/punctuation counters, late-message rejection and tests.
- `backend/scripts/capture-mute-native.cjs`, `run-capture-mute.ps1`: long native
  fixture option, using the existing startup/permissions/finalization harness.
- This report. Earlier reports remain historical records, including the separate
  Windows LiveKit private-IP workaround and the [current dashboard invitation status](DASHBOARD-INVITATION-STATUS.md).

The browser incident is not declared fully resolved: no retained real input or
decoder-token evidence links it conclusively to the reproduced decoder defect.
The fix prevents the reproduced loop from silently completing and bounds stale
work after abort; it cannot recover missing words or make poor ASR output fair.
