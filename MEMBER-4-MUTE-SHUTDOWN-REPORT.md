# Member 4: browser mute and shutdown investigation

2026-12-11. Continues the existing uncommitted Week 5–6 work on
`feat/member-4-week-5-evidence`; no commit, push or merge.

## Outcome and limits

**The reported browser `ASR_DRAIN_TIMEOUT` is not yet reproduced or fixed.**
The historical `pendingJobs:2` record does not say whether those jobs were
reading native PCM or awaiting Whisper finalization. Neither deliberate mute
nor automatic browser teardown is established as its root cause. No change to
the 30-second drain, 1,500-ms coverage tolerance, or 50-word-per-speaker minimum
was made. No capture is forced eligible.

Reviewed all current source diffs and untracked source/tests/docs before changing
the drain diagnostics, including the manually added `diagnostics()` method,
startup tests and server permission changes. These and the previous lobby,
polling, authentication and capture-startup fixes are preserved.

## Confirmed ordering

- `LobbyPage` awaits the authenticated finish response before applying its
  FINISHING state. Its audio component exists only in WAITING/ACTIVE.
- Removing `DiscussionAudio` stops its local track and disconnects LiveKit.
  Cleanup does **not** invoke the component's `mute()` control. The SDK/server
  may still report track state events during teardown; `mutedSlots` records an
  observed event, not which user action caused it.
- The finish route commits the authoritative end and invokes `onSessionState`
  before returning its response. `finish()` synchronously stops accepting PCM
  and requests reader cancellation; ASR drains asynchronously afterward.
- Native reader cancellation and later participant disconnection must not abort
  that ASR drain. Delayed finals remain bound to their original speaker until
  freeze. Media room deletion happens after `finishCapture()` completes.
- Disconnect **before** authoritative finish is different: it correctly marks
  interrupted input ineligible. Tests do not convert that loss into silence.

## Verification performed this turn

32 targeted backend tests passed across capture finalization (12), adapter (10),
Whisper transport (7), and server media permissions (3). Three new frontend
microphone lifecycle tests passed. Backend application/test typechecks passed.
The previously successful broad 106-test run and frontend build were not rerun.

The deterministic tests cover manual/timer termination, with/without preceding
mute/unmute; no subsequent PCM to unblock the reader; participant teardown
while final words arrive six seconds later; preserved 50-word eligibility;
and timeout fault injection at the native-read and ASR-summary stages. The
fault injections reproduce a timeout signature, **not proof of the historical
browser failure's cause**.

Local native RTC fixtures reuse the existing LiveKit/Whisper containers and
cached backend image. Each creates only an isolated temporary media room,
then deletes that room. They do not create database sessions or call scoring.

| Fixture | Drain | Result |
| --- | ---: | --- |
| Mute/unmute/mute, then disconnect after finish; deterministic recognizer | 75 ms | Complete, eligible, 50/50 words, zero pending jobs, muted slots 1/2 |
| Mute/unmute/mute with real Whisper | 8,072 ms | Complete; ineligible at 59/22 words; zero pending jobs |
| Automatic disconnect without deliberate mute, real Whisper | 8,337 ms | Complete; 61/65 words; ineligible due to `ZERO_DURATION_SEGMENT`; zero pending jobs |
| Disconnect before finish; deterministic recognizer | 62 ms | Correctly incomplete: `PCM_STREAM_ENDED`, `TRACK_INTERRUPTED`; zero pending jobs |
| Final one-command runner check, finish while muted | 38 ms | Complete, eligible, 50/50 words, zero pending jobs; `-RequireEligible` passed |

The first real-Whisper fixture used wall-clock PCM indexing, which could skip
synthetic samples under scheduling delays. The harness now sends sequential
PCM; the automatic-disconnect measurement used this correction. The 59/22
result is not a reliable accuracy benchmark. Likewise, these two voices do not
represent real microphones, accents, echo, background noise or two browsers on
one Windows audio device. Inference can take seconds, but these measurements do
not establish a CPU backlog as the cause of the historical 30-second timeout.

The zero-duration lexical final is an independently observed bridge limitation
already guarded by the canonical buffer. It remains rejected; no text was
discarded or given invented timing to obtain eligibility. No larger model was
downloaded or assessed, and no model settings were changed.

## Server permission verification

Unit tests exercise the actual runtime's permission-update calls. The native
fixture also reads permissions back from the existing LiveKit server:

| Phase | Publish | Subscribe | Data publish | Sources |
| --- | --- | --- | --- | --- |
| Human preflight | false | false | false | Microphone only |
| Capture preparation | true | false | false | Microphone only |
| Active discussion | true | true | false | Microphone only |

The hidden ASR subscriber has subscribe permission without publication. Failed
initial authorization/readiness causes no grants; failed consent revalidation
revokes publication/subscription. Preparation audio is still discarded before
the authoritative debate clock begins. Existing permission changes were retained.

## Added privacy-safe diagnostics

`transport.pending` shows bounded job stages and numeric/boolean ASR state.
`transport.timedOut` snapshots those states **before abort**, so subsequent
socket closure cannot erase the evidence. There are no transcript strings,
audio samples, account/track IDs, URLs, credentials or exception payloads.

`ASR_DRAIN_TIMEOUT` remains the umbrella code, with a more specific code:

| Code | Evidence |
| --- | --- |
| `RTC_STOP_TIMEOUT` | Job still waiting for native PCM iterator after stop |
| `ASR_OPEN_TIMEOUT` | Recognizer opening still pending |
| `ASR_WRITE_TIMEOUT` | PCM write still pending |
| `ASR_SUMMARY_TIMEOUT` | Closing recognizer has not received the matching processed-duration summary |
| `ASR_CLOSE_TIMEOUT` | Summary received but recognizer close still pending |

`closeRequested` means ROOM invoked/enqueued CloseStream, not proof the server
processed it. `audioMs` and `lastFinalEndMs` measure submitted audio and final
speech timing; their difference is **not** an inference queue measurement
because silence also advances audio time.

## Repeatable short harness

From the repository root, no rebuild, installation or model download:

```powershell
# Deterministic recognizer + actual native RTC, usually a few seconds.
powershell -File backend/scripts/run-capture-mute.ps1 -Mode disconnect-after
powershell -File backend/scripts/run-capture-mute.ps1 -Mode disconnect-before

# Existing Whisper model + two generated speech clips, usually under one minute.
powershell -File backend/scripts/run-capture-mute.ps1 -Mode automatic-disconnect -RealAsr
powershell -File backend/scripts/run-capture-mute.ps1 -Mode finish-muted -RealAsr
```

These are **transport** assertions by default. Output separately reports
`transportPassed` and `acceptancePassed`. Add `-RequireEligible` to require the
unchanged canonical eligibility rules as an acceptance gate. An ineligible
real-ASR result must not be reported as full acceptance. Generated speech stays
in memory. Fake recognized text exists only in the explicitly selected fixture
recognizer; it never enters a real session or evaluation.

The harness covers native RTC through ASR and canonical freeze, not browser
hardware or the HTTP/database lifecycle. Browser lifecycle unit tests cover the
component behavior separately. Reproducing the historical browser timeout still
requires a failing capture with the new stage diagnostics; a short manual finish
is sufficient to inspect drain and does not need 50 words or five minutes.

## Files changed in this investigation

- `backend/src/transcription-adapter.ts`, `whisper-livekit.ts`,
  `capture-diagnostics.ts`: timeout-stage evidence and safe reason codes.
- `backend/scripts/capture-finalization.test.ts`,
  `transcription-adapter.test.ts`, `media-permissions.test.ts`: targeted regressions.
- `frontend/src/pages/DiscussionAudio.test.tsx`: automatic cleanup, manual mute,
  server publication grant and stable activation/token rotation.
- `backend/scripts/capture-mute-native.cjs`, `run-capture-mute.ps1`,
  `infra/capture_acceptance.py`: repeatable short native/ASR fixtures.
- This report. Previous reports are retained as historical test records.

No tracked dependency files, local configuration, credentials, models or volumes
were modified. Paid DeepSeek and live evidence stayed disabled. Tests use
read-only source mounts. A backend-only diagnostic rebuild uses the cached
dependency layer; no local dependency installation is required. No other
application or infrastructure service was recreated. The backend update passed
its health check; an in-memory before/after comparison verified its entire
runtime environment unchanged. No environment values were printed or persisted
to a new configuration file. The new diagnostics are enabled in the running backend.
