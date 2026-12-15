# Canonical capture / INPUT_INELIGIBLE investigation

2026-12-10. Continues the uncommitted Week 5/6 fixes on
`feat/member-4-week-5-evidence`. No push or merge.

## Findings and confidence

The reported database row establishes a capture failure, not a DeepSeek error.
`EvaluationWorker.submit()` checks capture completeness and eligible input before
calling the scoring provider. `captureComplete=false` selects `INPUT_INELIGIBLE`.
Evidence retrieval only follows scoring, so the unavailable evaluation retains
the default `evidenceMode=disabled` even when live evidence was configured.

**Confirmed implementation defect:** `TranscriptionAdapter` imposed two
five-second deadlines, one on recognizer close and one on the overall drain.
The installed WhisperLiveKit 0.2.26 bridge does not promise a five-second drain.
Its CloseStream path sends EOF into the audio processor, awaits results, drains
the ordered event queue, emits remaining final output, sends processed-audio
Metadata, and then closes with code 1000. CPU inference can still be processing
the final audio after the microphone has stopped.

A controlled recognizer returning a valid final after six seconds reproduced
the false-incomplete outcome on the prior source: the assertion failed after
about five seconds with `captureComplete=false`. The same fixture passes after
the fix. Timer and manual fixtures also pass through the actual RTC capture
class, adapter, canonical buffer and finalization helper with a six-second tail.
Only RTC transport and recognition output are simulated in these unit fixtures;
they never enter the real database or an AI provider.

**Additional confirmed transport defect:** the installed bridge closes a socket
if it receives neither audio nor KeepAlive for 30 seconds. ROOM previously sent
only PCM and CloseStream. A muted track that supplies no PCM could therefore
lose its ASR socket and final output. KeepAlive messages now prevent this avoidable
transport failure without adding samples or crediting missing audio coverage.

**Historical limitation:** the failing session recorded only a completeness
boolean and the coarse failure code. Its transient canonical transcript and
coverage state have already been purged. These fixtures prove real failure paths,
but cannot identify which path, or combination, affected that specific session.
Do not label the original acceptance test fixed until a new run has diagnostics.

## Changes

- Allow a bounded **30 seconds** for final processing. Both close/drain deadlines
  use the same constant. A missing final summary, duration mismatch, malformed
  output, premature close, or timeout still rejects the capture. Late callbacks
  after timeout cannot add segments or turn the input eligible.
- Send KeepAlive every ten seconds while no PCM is being sent. Stop the timer on
  CloseStream/transport close. The PCM duration counter is unchanged.
- Extract `finalizeCapture()` so awaiting drain, checking canonical eligibility,
  preparing input, collecting diagnostics, and purging in `finally` have a tested
  order. `session-runtime.ts` emits `capture.finalized` immediately before the
  durable evaluation claim, only when evaluation is pending.
- Replace anonymous gap flags with bounded reason codes. Recognizer error
  callbacks carry codes, never exception text. Buffer diagnostics separate
  audio completeness from scoring eligibility.

No transcript text, timing, speaker attribution, minimum-word requirement or
missing audio is fabricated. No credential, provider approval, model, schema,
dependency manifest or fairness threshold was changed.

## Completeness is different from visible transcription

The live UI can display attributed segments before capture is frozen. A later
gap permanently invalidates completeness even when earlier segments look good.
Attribution verifies microphone ownership; it is not a guarantee of full coverage.

The following requirements remain enforced:

| Check | Behavior |
| --- | --- |
| Known, authorized microphone/participant | Reject unknown or interrupted ownership |
| PCM timeline and initial/final coverage | Existing 1,500 ms tolerance retained |
| Complete recognizer drain | Matching processed-PCM duration and clean close required |
| Canonical revisions and ranges | Reject conflicts, invalid ranges and overflow |
| Frozen, final, positive-duration, nonoverlapping segments | Required for input eligibility |
| Recognized words | At least **50 word-like tokens per participant**, counted with Intl.Segmenter |
| Retention | Existing five-minute purge boundary retained |

Short speech alone produces `captureComplete=true` with ineligible input and
`MINIMUM_WORDS_NOT_MET`. It cannot by itself explain the reported false
completeness boolean. Provisional or zero-duration final segments also block
eligibility independently of the audio completeness flag.

The installed bridge may flush `_latest_buffer` as a final with no word timings;
that result has zero duration at the last word boundary. ROOM continues to reject
it for scoring and now reports `ZERO_DURATION_SEGMENT`. Inventing a duration or
dropping meaningful unresolved speech would mask incomplete input. A bridge
change that supplies genuine final word timings remains separate work.

Late punctuation-only revisions use the last final word boundary. A regression
confirms that these do not break the existing punctuation filtering or drain.
They were not established as the cause of the historical failure.

## Timer versus manual termination

The capture owns a timer that stops audio at `endsAt`; the runtime reconciliation
tick also transitions the database session to FINISHING with the clamped deadline.
Manual finish invokes `onSessionState()` and supplies the earlier authoritative
`endedAt`. Both paths share the same idempotent `finish()`/drain promise.

Fixtures verify that both paths accept delayed final results, freeze the correct
audio interval, inspect eligibility before disposal, and then purge. Processing
after the deadline does not admit audio recorded after the deadline. The existing
test for shortening the hard purge deadline on an earlier finish still passes.

## Muting and remaining coverage limitations

Muting is observed from authenticated RTC publication events and reported by
slot. It is not itself a completeness exemption. If the muted track supplies no
PCM, the current sample-clock coverage model can detect a gap on resumption or
at the end. The corresponding fixture displays attributed speech but rejects
evaluation with `PCM_CLOCK_GAP`/`END_COVERAGE_GAP`, reproducing the visible-speech /
incomplete-capture distinction.

KeepAlive fixes idle ASR disconnection; it does **not** make mute gaps eligible.
Supporting intentionally muted intervals as complete requires an explicit,
tested mute/timestamp coverage contract. Likewise, initial microphone publication
delays beyond 1,500 ms, track replacement, RTC reconnection, or missing final
audio remain fail-closed. These guards were not relaxed to obtain a score.

## Privacy-safe diagnostics

`capture.finalized` logs an opaque session ID for correlation, the end reason,
completeness/eligibility flags, bounded reason codes, per-slot word and segment
counts, PCM milliseconds/start offsets, and slots where mute was observed.
It contains no topic, transcript, PCM, account IDs, track IDs, token, provider
payload or exception text. Tests assert that private fixture text and identifiers
are absent. Diagnostics are collected before purge and are not stored as speech
or added to the public result API. Existing bounded Docker log retention applies.

Useful codes:

| Code | Meaning / next check |
| --- | --- |
| `ASR_DRAIN_TIMEOUT` | Final processing did not finish inside the bounded drain |
| `ASR_PREMATURE_CLOSE` | Socket closed without the required completed drain |
| `ASR_SUMMARY_MISMATCH` | Provider processed duration differs from PCM sent |
| `ASR_INVALID_TIMING` / `ASR_INVALID_MESSAGE` | Provider output violates the bridge contract |
| `NO_AUDIO` / `START_COVERAGE_GAP` | Missing or late initial microphone audio |
| `PCM_CLOCK_GAP` / `END_COVERAGE_GAP` | Midstream or final PCM coverage shortfall |
| `TRACK_INTERRUPTED` / `RTC_RECONNECT` / `RTC_DISCONNECTED` | Media interruption |
| `RUNTIME_RECOVERY` / `CAPTURE_MISSING` | Original transient capture was unavailable |
| `NONFINAL_SEGMENT` / `ZERO_DURATION_SEGMENT` / `OVERLAPPING_SEGMENTS` | Canonical segments cannot be scored safely |
| `MINIMUM_WORDS_NOT_MET` | Inspect final word counts per slot; threshold remains 50 |

Read the final record for a fresh test with:

```powershell
docker logs room-member4-acceptance-backend-1 --since 30m 2>&1 | Select-String '"event":"capture.finalized"'
```

The old unavailable result is unchanged and cannot be re-evaluated after its
canonical input was purged. A new session is required to verify live acceptance.

## Validation / local environment

- **97 focused tests passed** across capture finalization, transcription adapter,
  canonical buffer, Whisper bridge, transcription quality, session handoff and
  evaluation. This includes a pre-fix failing / post-fix passing six-second final.
- Backend application and test TypeScript checks passed. The RTC test fixture
  uses a stream wrapper to avoid a TypeScript DOM/Node constructor ambiguity.
- Tests used cached Docker dependencies, read-only source mounts and
  `--network none`. No local dependency installs or local test-cache writes.
- Paid evaluation and live evidence were verified enabled at the beginning,
  then disabled using the existing `infra/compose.debug.yml` override. `.env` and
  `.local` were not edited. Keep that override last during further debugging.
- One backend-only rebuild enables the fixes and diagnostics. Frontend, LiveKit,
  WhisperLiveKit, downloaded models and database volumes are preserved.
- The local bridge smoke script sends one second of synthetic silence to the
  existing private ASR service, logs only counts/timing, and never evaluates it.
  It verifies protocol drain compatibility, not speech accuracy or score fairness.
  **Observed result: PASS**, 1,000 ms PCM, zero segments, clean drain in 86 ms.
  This short silence fixture does not measure long-debate CPU tail latency.

The rebuilt backend passed its health check. The new reason codes are enabled
in the running debug deployment. For a fresh real capture with providers still
disabled, `eligible:true` followed by `PROVIDER_DISABLED` is the expected outcome;
`INPUT_INELIGIBLE` should instead have explanatory capture diagnostics. A 30-second
drain can still be insufficient under heavy load and remains fail-closed. The
single-instance reconciliation tick awaits finalization, so a slow drain can
also delay that tick; multi-session/load acceptance remains separate work.

No paid DeepSeek acceptance request was made. The prior lobby, polling, auth and
punctuation fixes remain present. All changes remain local and unstaged.
