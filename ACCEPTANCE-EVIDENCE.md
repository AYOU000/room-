# Acceptance evidence, 11 December 2026

**Release status: blocked.** See "Not proven" and `SECURITY-FINDINGS.md`.

## Build and environment

Code at commit `9004337`, branch `fix/m2-complete`. Linux x86_64 (2 CPU, 7 GB), Node 22.23.5, PostgreSQL 16.15 installed locally (not Docker), Chromium 158 with Playwright 1.63. No LiveKit server: where one was needed it was replaced by an in-process fake. The database test hosts used Prisma's `pg` driver adapter in a scratch copy because the native engine could not be downloaded. Synthetic data only.

## Results

| Check | Expected | Observed |
| --- | --- | --- |
| Backend tests, typecheck, build, audit | pass | 233 tests pass; 0 type errors; 0 vulnerabilities |
| Frontend tests, typecheck, build, audit | pass | 124 tests pass; 0 type errors; 0 vulnerabilities |
| Database suite (`evaluation.postgres.spec.ts`) | pass | 10/10, including restart recovery and rejected browser-supplied transcript |
| Attack suite (`attack-suite.mjs`) against the running API | all refusals hold | all pass, including three concurrent joins admitting one |
| Seeded markers in API log and database dump | absent | absent |
| Seeded transcript/prompt markers in dump and PostgreSQL data files | absent | 0 hits |
| `secret-scan.py`, gitleaks 8.24.3, `check-layout.py` | pass | pass |
| Backup and restore scripts (local PostgreSQL, stand-in for `docker compose exec`) | record restored once, app role restricted | pass; existing backup and live database not overwritten; file mode 600 |

## By task

- **M1-W6 identity and database:** accounts, rotation and replay, family revocation, CSRF/origin, room admission and private history are covered by the tests and attack suite above. No open critical or high finding in this module.
- **M3-W4 cache and cleanup:** see `MEMBER-3-EVIDENCE.md`.
- **M4-W6 ASR/AI/privacy:** unit and database suites cover restart loss (evaluation marked unavailable, `INPUT_LOST`), server-only official input and unsafe retrieval refusal. Limitations are in `MEMBER-4-WEEK5-FINAL-REPORT.md`; real speech, a real ASR model and a real provider were not run today.
- **M5-W5 adversarial and recovery:** table above and the findings register. Open release blockers are listed there.

## The ten acceptance scenarios

| Scenario | Owner | Result | Missing |
| --- | --- | --- | --- |
| AT-01 Accounts | M1 | pass | |
| AT-02 Admission | M1/M2 | pass | |
| AT-03 Audio session | M2/M3 | partial: pass on one host with real LiveKit and two Chrome contexts (fake microphone, camera rejected, nonmember refused) | two networks, real microphones |
| AT-04 Timing and finish | M2 | pass on one host with real LiveKit: server timer, six concurrent finishes give one terminal session, media closed after finish and after timer | browser clock-change demo through the UI |
| AT-05 Transcript identity | M4 | partial: synthetic tracks | known two-speaker audio sample |
| AT-06 Deletion | M3/M4/M5 | partial: pass in browser and server tests | Docker volume and proxy log inspection, live transcript |
| AT-07 AI and evidence | M4 | pass offline with fixtures | real provider |
| AT-08 Outages | M2/M4 | partial: pass in tests | disabling real ASR, LLM and retrieval services |
| AT-09 Input attacks | M1-M5 | pass | |
| AT-10 Operations | M5 | partial | clean Compose start, Firefox, Safari on iOS, audio latency, 5-room media capacity |

## Load (NFR-01, NFR-02), API only

Five rooms, ten clients, 15 minutes on the 2-CPU host, one status poll per client every 5 s, all from one address: 1,800 requests, none refused, p50 45 ms, p95 83 ms, maximum 196 ms; room admission p95 79 ms. This meets the NFR-02 targets for these endpoints. No audio or recognition was running, so NFR-01 media capacity and NFR-03 latency are **not** measured. An earlier run polling every 2 s hit the 3,000 requests per 15 minutes per-address limit (`RATE_LIMIT_API_MAX`).

## Not proven

Real audio and cross-network calls, TURN, a clean `docker compose up` of this build, `ci.sh` end to end, Firefox and Safari, the ASR model, and any provider's retention terms.


## M2 live runs, 12 December 2026 (single host)

Results: `evidence/m2-live-evidence-2026-12-12.json`; harness `backend/scripts/m2-live-e2e.py`; tables in `NETWORK-TESTS.md` section 4. Real LiveKit 1.9.6 server, two Chrome 158 contexts with the fake audio device, PostgreSQL 16, built frontend for the UI checks.

- Audio, finish, grace, timer, outage: 22 of 22 checks passed.
- TURN over TLS, relay-only browser: 5 of 5 passed.
- Latency, two 300 s runs: p95 one-way estimate 60 ms (no impairment) and 80 ms (0.79 % loss); network RTT about 0 ms.
- Denied microphone, unplugged microphone (simulated `ended` event) and no ASR adapter through the real UI: 9 of 9 passed.

It does **not** cover different networks, a real UDP-blocking firewall, RTT up to 100 ms, Firefox/Safari or a clean `docker compose up` (Docker Hub was unreachable from the test host).
