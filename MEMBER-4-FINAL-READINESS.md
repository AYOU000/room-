# Member 4 technical readiness · December 17, 2026

**Ready for source review and a controlled synthetic demonstration. Keep ordinary scoring and live evidence disabled.** Physical two-computer acceptance, sustained ASR quality and a strict five-second freeze guarantee remain open.

[Draft PR #24](https://github.com/AYOU000/room-/pull/24) contains the 62-file integration on `feat/member-4-capture-finalization-followup` at `aac540ca472c5a1fa415cc338a2f9aa7ae0255f4`. GitHub reported it mergeable against main `8d2a105ee2e4909255e5ca02d7bd93c35aedec80`, its ancestor. The [13-path follow-up](MEMBER-4-RECOVERY-SUBMISSION-FILES.txt) was applied and revised in a separate detached checkout. Only the local application containers have this revision. The remote PR is unchanged. See the [acceptance checklist](MEMBER-4-DEMO-ACCEPTANCE.md).

## Deployed review build

Two independent Edge 159 profiles registered and logged in through the same-origin API and used a real invitation. Both completed browser consent, Ready, microphone connection and preflight. Generated Web Audio fed the microphone tracks on one PC. The creator started the debate, both profiles showed matching timers at every sample, and the creator ended it manually.

| Measure | Slot 1 | Slot 2 |
| --- | ---: | ---: |
| Startup delay | 11 ms | 24 ms |
| PCM duration | 65,740 ms | 65,740 ms |
| Inbound audio packets at last sample | 1,657 | 1,346 |
| Words in last live verified snapshot | 64 | 65 |
| Live snapshot WER against 65 / 67 reference words | 3.1% | 13.4% |
| Frozen words on the server | 64 | 70 |
| Frozen segments | 7 | 12 |

Both profiles received nonzero audio energy over UDP and displayed 18 live rows with both speaker labels. The server froze 19 segments. The WER sample preceded the final segment. Frozen WER was not measured. Capture was complete, frozen and eligible with no gap codes, pending jobs or timeouts. Both signed-in accounts retrieved the same `PROVIDER_DISABLED` outcome and rendered evaluation unavailable with zero scores. This is expected in the deployed offline configuration. The test created two synthetic accounts and one debate in the existing project.

### Five-second acceptance decision

For USER_END, ASR drain took **1,451 ms** and the authoritative end-to-freeze interval was **1,492 ms**. Result polling first observed the terminal response 2,488 ms after the finish response. These measure different boundaries. The SRS timing check passed for this run.

The release contract still specifies up to **5,000 ms**. The adapter can wait **30,000 ms** for the existing transport safety limit. A hard guarantee is unresolved. A late valid final must retain its real timestamp and stay subject to the same coverage, summary, close and word checks. Diagnostics record `asrDrainMs`, `endToFreezeMs` and `withinSrsDrainLimit`. The last field compares the actual server end through freeze, including delayed finish notification, with the five-second budget. It is null when unmeasured. An overrun fails timing acceptance even if coverage is complete. Drain failures still block incomplete input.

**Decision requested from Members 2 and 4 and the SRS owner.** Retain the original requirement until formally revised. A possible revision would make five seconds the measured target, explicitly record each miss and allow final processing of pre-end audio up to the current safety limit. If a hard ceiling remains mandatory, require demonstrated bounded performance before sign-off. Tests preserve a valid late final, cover 5,000 and 5,001 ms, and count a delayed finish notification. No timeout, timestamp, eligibility or scoring policy changed.

## Earlier controlled evidence

| Inputs | Observations | Scope |
| --- | --- | --- |
| Native synthetic tracks, real WhisperLiveKit, fixture evaluation and offline evidence | Two 76/100 fixture scores. Both account views rendered the scores, two fixture claim cards and one citation link per view. | Demonstrated storage, access control and presentation with fixtures. |
| Operator-verified synthetic tracks, real WhisperLiveKit and live DeepSeek Flash | WER 9.2% and 13.4%. Complete, frozen, eligible capture with 27 segments and zero pending or timed-out jobs. Scores 49/100 and 45/100. Both accounts retrieved persisted results. Frontend component test passed. | Evidence remained offline. The combined 8.429 s included evaluation. The current review deployment made no paid calls. |

One successful pair does not resolve Tiny English concurrency failures. Earlier identical-fixture runs lost 39 and 49 of 60 words. A second process used more CPU and a repeat lost all reference words for one speaker. The current deployment retains the single recognizer, guard and existing model. Keep physical microphones and actual cross-network performance separate from generated speech.

## Requirements and owner review

The signed-off status of later drafts is unconfirmed. The requirements baseline used by the submitted work is ROOM SRS v1.0 and Team Roles v1.0 (25 October 2026). The matching original PDFs were checked against the hashes in the [Week 5 report](MEMBER-4-WEEK5-FINAL-REPORT.md). The 6 December SRS v1.1 explicitly labels itself a team review draft. Its requirements and acceptance tables were cross-checked. Team Roles page 5 assigns FR-14–15, FR-19–27 and the transcription portion of INT-03 to Member 4, with AT-05–08 shared with Members 3 and 5.

| Requirement | Evidence | Remaining decision or check |
| --- | --- | --- |
| FR-14–15, INT-03, AT-05 — adapter and identity | Per-track authenticated owners, server segment IDs/revisions and relative timestamps, duplicate/conflict handling and member-only reconnect snapshots. Historical synthetic RTC tests checked both owners, overlap handling, track replacement and cache-tamper isolation. | Members 2/3/4 to verify physical playback, speaker labels and reconnect on the integrated build. Ownership identifies the microphone track. A shared microphone can capture both voices. |
| FR-19–20, AT-06 — server input and purge | Bounded memory, server-only scoring input, freeze on finish, restart marks lost input unavailable, purge on terminal outcome or five-minute cap. Historical synthetic marker checks covered database dump and audit logs. FR-16–18 browser cache is Member 3's handoff. | Members 3/5 to complete integrated multi-tab/browser lifecycle and retention review. A marker scan covers its exercised paths only. |
| Finish contract, AT-04/08 | End-to-freeze measured 1,492 ms. Delayed and late finals have regression coverage. | One pass. The 30 s transport bound still permits a miss. See the decision above. |
| FR-21–23, DATA-01, AT-07 — rubric, result and fairness | Four bounded subscores, server totals, one result per session, the complete-input and 50-final-words-per-speaker gate. Two real provider scores persisted and were retrieved. | Member 1 owns persistence and access control review. A passing word count and a single synthetic score pair cannot establish representative recognition accuracy, rubric fairness or scoring validity. |
| FR-24–26, SEC-07, AT-07 — factual evidence and safe processing | Bounded claim selection and approved source catalog, retrieved citation IDs, unknown/missing-evidence handling, prompt and fabricated-citation fixture coverage. A separate historical CLI Search/Fetch trial had live provenance. | Member 5 owns provider retention, egress and cost review. The latest full debate used offline evidence. Open-domain extraction and real-debate live evidence quality remain unaccepted. |
| FR-27, AT-08 — outage handling | Bounded request timeout/retry, late-write fencing, terminal failure codes, cleanup and fixture coverage for ASR, evidence and worker failures. | A watchdog recycling the shared process may interrupt another capture. Release measurements should distinguish stale sessions, decoder backlog and lost input. |
| NFR-01/03/07, AT-03/10, OPS-01–03 — shared release checks | Local Docker, guard, authenticated browser, native RTC, migrations and security configuration checked. | Five rooms for 15 minutes, cross-network physical audio, p95 one-way audio below 400 ms and final text within 5 s under the SRS network conditions have not been demonstrated here. Provider-side retention needs independent confirmation. |

## Implementation and verification

- Waiting-room JWTs stay in preflight. The validated pair receives direct microphone-only publication on its existing connections while preparing. Subscription follows activation. A reconnect that misses a grant may fail the start safely. Rollback revokes temporary rights and requests removal if the permission update fails. The waiting-room sweep rechecks current state before stripping stale rights after rejoin. A LiveKit control outage can delay cleanup until a later poll.
- The signed publication handler accepts a microphone during preparation only for the same two ready, consenting members. ASR authorization checks the same pair. Active publication must still be within the debate deadline. Signature, body digest, event deduplication and membership checks remain. The host has no configured webhook sender. Signed fixtures exercised the handler. Live provider webhook delivery remains unverified.
- Local overlays select the same reviewed backend image for migrations and the API, specify the loopback origin and signaling URL and require healthy private ASR when enabled. Production compiler settings stay unchanged. The temporary Node result spec belongs outside frontend application sources. Both Docker contexts exclude the temporary recovery fixtures.
- The submitted revision previously passed 277 backend, 142 frontend and 10 PostgreSQL tests (429). The follow-up passed **238 targeted backend tests in 15 files, 30 frontend tests in four files and 10 PostgreSQL tests in one file** (278). The isolated PostgreSQL run used a disposable memory-backed database. Both backend TypeScript checks and the frontend TypeScript/Vite production build passed. Vite reported a large chunk warning.
- Offline builds reused cached images and installed dependencies. Direct dependency versions matched the locks and the generated database client matched the schema. This verifies the local packaging route. A registry rebuild and fully pinned transitive ASR dependencies remain separate checks. The replacement backend excludes the old native harness. Only the backend and frontend were replaced. Environment parity, database volume identity and unchanged PostgreSQL, LiveKit and ASR container IDs were checked.

## Submission and ownership

The [original manifest](MEMBER-4-SUBMISSION-FILES.txt) remains scoped to the submitted PR. Use the [follow-up manifest](MEMBER-4-RECOVERY-SUBMISSION-FILES.txt) for the uncommitted delta. Keep recovery scripts, demo helpers, experimental ASR changes, downloaded dependencies, models, private configuration, transcripts, backups and build outputs outside the submission.

Member 1 should review migration/API parity and result access. Member 2 should review grants, timing, reconnect and signed webhook behavior. Member 3 should verify physical playback, labels and browser cleanup. Member 5 should review network scope, provider retention and the scoring hold. Keep the current PR in draft until the follow-up is reviewed and included. Code review can proceed independently of physical acceptance.

## Historical verification before the main integration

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
