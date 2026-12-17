# Member 4 submission readiness · December 14, 2026

The Week 5–6 change set on `feat/member-4-week-5-evidence` at base `766ef14` is prepared for team review. Keep automated scoring disabled for real debates. Transport completion and the 50-word gate can both be satisfied by a materially inaccurate transcript.

The integrated follow-up on team main is documented in [the main port report](MEMBER-4-MAIN-PORT.md). It restores audio-only startup and retains the real-scoring hold. The following findings and test counts describe the earlier branch.

## Critical release blockers on the earlier branch

1. **Scoring accuracy.** The existing Tiny English model omitted 39 of 60 words on one concurrent stream and 49 of 60 on a repeat with stream launch order reversed. Both streams acknowledged all PCM and closed normally. A separate concurrent stream missed the existing 30-second drain deadline. Recognition accuracy and drain reliability both limit real-debate acceptance. The exact cause of the earlier empty browser transcript remains unresolved.
2. **Default deployment compatibility.** Compose treats transcription as an optional profile and defaults the backend recognizer URL to empty. The reviewed runtime requires a capture object at room start and returns 503 without one. Core-stack health therefore cannot certify debate startup. For the Member 4 deployment, enable the transcription profile, provision the verified model and configure the backend URL as `ws://transcription:8000`. A team release supporting audio-only rooms needs an explicit decision and acceptance test for that mode.

## Final offline verification

| Check | Result |
| --- | --- |
| Backend application and test TypeScript checks, default regression suite | Passed, 248 tests in 19 files |
| PostgreSQL integration | Passed, 10 tests with synthetic accounts, local auth fixtures and fixture providers |
| Frontend regression suite and production build | Passed, 115 tests in 20 files and a production bundle |
| Installed decoder, bridge and guard | Passed, 9 tests, including actual endpoint failure cleanup |
| ASR packaging | Submitted packaging stage built on cached dependencies. Packaged entrypoint passed HTTP health with isolated networking, read-only filesystem and existing model |
| Model and service cleanup | All four model digests matched. Running guard counters settled at zero active sessions and native calls |

The PostgreSQL suite used a disposable RAM-backed database with loopback networking. My first setup used raw Prisma migration and failed on the historical UTF-8 BOM. A fresh fixture using ROOM's normal `npm run db:deploy` wrapper applied all migrations and passed the integration suite. Both fixture containers were removed. Database tests simulate RTC and provider responses. The earlier long native test separately exercised LiveKit, ASR and canonical freeze (179/112 words, 92 ms drain).

## Accuracy measurements

The benchmark generated the same two English passages with FFmpeg flite, streamed each fixed clip at 16 kHz in 20 ms frames and compared final words against the passage. Each ordinary stream had five seconds of leading and trailing silence. Each invocation has a five-minute deadline, a maximum of two concurrent streams and the existing 30-second drain. The control runner prints a synthetic PCM digest. WER is word edit distance divided by reference words. Each cell below represents one measurement.

| Voice / passage | Individual WER | Concurrent WER | Reversed stream launch order |
| --- | ---: | ---: | ---: |
| slt / libraries, 59 words | 1.7% | 1.7% | 1.7% |
| rms / parks, 60 words | 13.3% | 65.0% | 83.3% |
| rms / libraries, 59 words (voices exchanged) | 10.2% | 11.9% | — |
| slt / parks, 60 words (voices exchanged) | 48.3% | Partial 48.3%, no summary | — |

The solo rms/parks run had four substitutions, four insertions and zero deletions. Its concurrent runs had 39 and 49 deletions respectively. With 32 seconds of initial silence the solo rms/parks clip returned 8.3% WER. The solo slt/parks clip lost 25 words and took 28.9 seconds to drain. Ten of eleven streams received a matching summary and closed normally. The original six-stream benchmark exits nonzero for its one incomplete stream. The five additional controls completed successfully.

This reproduces large deletion errors under concurrent load and shows a passage/voice effect even in isolation. It does not isolate a decoder, VAD or scheduler cause for the historical 52.8%. The sample consists of four generated clips, with simultaneous speech in the paired trials. It cannot estimate a population error rate or establish fairness across people. No recognition settings or model artifacts changed.

Repeat from the repository root with `./infra/run-asr-quality.ps1`, then `./infra/run-asr-quality.ps1 -Controls`. Each run reports aggregates without retaining audio or transcript text.

## Deployment, privacy and cleanup review

- Confirmed the running Compose command and guard entrypoint match the reviewed override. Compose selects the submitted Dockerfile with build context `infra`. Its recipe-specific ignore file limits the context to the recipe and guard. BuildKit exercised the actual final COPY, ownership, user and ENTRYPOINT instructions with the cached dependency image substituted for the dependency stage. The packaged guard hash matched the working source.
- Python base pinned by digest. Pip, WhisperLiveKit, faster-whisper and CTranslate2 pinned to versions in the recipe (26.3, 0.2.26, 1.2.1 and 4.9.2 respectively). Registry resolution for remaining Python and Debian dependencies is not locked. A cold dependency rebuild or a bit-for-bit reproducibility claim still needs independently captured dependencies. Existing Node manifests and lockfiles were outside the change set.
- The historical image needs the read-only guard override. The new packaging embeds the guard. The corrected failure path was tested separately and packaged in the local verification image. An already running Python interpreter continues to use the code it loaded at startup until the service is updated.
- On decoder failure the installed endpoint previously left two asyncio tasks waiting on receive/error queues. The guard now signals disconnect through the ordinary receive loop after sending its failure response so the endpoint joins both tasks. The regression failed before and passed after this change. The cleanup watchdog can recycle the shared ASR process and interrupt other captures. Interrupted inputs remain ineligible.
- Server preflight denies publication and subscription. Preparation permits microphone publication only after readiness/consent validation. Activation revalidates before granting peer subscription. The recognizer has subscribe-only permissions. Prep PCM is discarded, and finalization freezes before the scoring handoff and purges transcript storage. The capture log carries a session ID and aggregate diagnostics, so access to it should follow session-metadata retention rules.
- Reviewed membership checks, bounded authenticated/IP polling, mutation limits and single-retry auth refresh. Tests cover token rotation, account switch, logout and terminal authorization errors. The running backend had paid evaluation and live evidence disabled. The benchmark called only the local recognizer.

## Submission scope and optional improvements

Use the exact repository-relative paths in [MEMBER-4-SUBMISSION-FILES.txt](MEMBER-4-SUBMISSION-FILES.txt). The updated list covers the port relative to team main. It includes portable offline Compose overrides and the separate Windows networking and dashboard invitation notes. The Windows-specific local override is optional for the native test runner. The one-off `backend/scripts/week56-smoke.cjs` uses a local account and signing secret for a historical smoke test and is excluded. Local configuration, tracked dependency churn, credentials, caches, models, volumes and build outputs are outside the manifest. Nothing was staged.

Optional follow-ups include locking transitive ASR build inputs and splitting the large frontend bundle. The signed-in dashboard on team main now creates and joins real rooms. Only the preview uses simulated invitations. The accuracy blocker requires a representative consented reference corpus and an agreed scoring-quality criterion. Model or settings comparisons require approval.
