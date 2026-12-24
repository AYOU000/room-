# Member 5 verification • ROOM SRS v1.1

See [Member 5 integration results](MEMBER-5-INTEGRATION.md) for the merged build and [private laptop setup](TWO-LAPTOP-TEST.md) for the rehearsal. Earlier test counts are historical.

**Local core verified. Release remains blocked.** Scope follows TEAM p. 6 and the acceptance conditions on SRS pp. 10–12 and 27. All inputs were synthetic. The following results supersede the earlier v1.0 baseline for this working tree.

## Build and environment

Base commit `51c4661bb4062679d64c879b7015d520cd72db7e` plus the changes identified in [security-evidence.json](security-evidence.json). Linux x86-64, 2 CPU quota, 8 GiB memory limit, host Node 24.22.3 and npm 11.19.1. Docker 29.9.2 with rootless VFS, Compose 2.40.3, container Node 22.23.4, PostgreSQL 16.15, LiveKit 1.13.11 and Chromium 156.0.8078.79.

The test used a separate project, ports and subnet. The build used the managed proxy CA as a temporary secret. Disk pressure required clearing intermediate layers from this build and starting the resulting images separately. PostgreSQL used a new volume after the init-script fix. The final nginx configuration and compiled frontend were mounted read-only for the last retest. The stock clean-clone workflow and hosted runner therefore still need a separate run.

## Acceptance record

| Scenario and owners | Procedure and expected result | Observation and disposition |
|---|---|---|
| AT-01 • M1, review M5 | Register, repeat email, sign in, rotate and replay, expire tokens, logout and inspect SQL. Only hashes should persist. | **Pass locally.** Duplicate denied, family access revoked, exact expiry tests passed. All 38 accounts at inspection used Argon2id and refresh hashes were 64 characters. No sampled secret in dump or service logs. |
| AT-02 • M1/M2, review M5 | Race three joiners, then try private reads, events, history and grants as an outsider. | **Pass locally.** One additional human admitted. No outsider received room data or credentials. |
| AT-03 • M2/M3/M5 | Exchange microphone audio across two networks, reject other tracks and recover denied permission. | **Partial.** LiveKit management and grant tests passed. See media observations below. Physical devices and separate networks remain open. |
| AT-04 • M2/M4, review M5 | Exercise finish races, server deadlines, reload and 60-second disconnect recovery. Expect one terminal state and one evaluation. | **Partial.** Lifecycle, recovery and PostgreSQL deadline and duplicate-claim tests passed. Repeat complete disconnect flow on deployed media. |
| AT-05 • M4/M3, review M5 | Attribute two speakers, deduplicate revisions and reject browser-supplied official text. | **Partial.** Adapter, buffer and database tamper tests passed. Earlier synthetic model evidence in MEMBER-4-WEEKS2-3-EVIDENCE.md is separate. No current model replay. |
| AT-06 • M3/M4/M5 | Seed transcript and prompt, checkpoint SQL, inspect dump, logs and volume, verify browser cleanup. | **Partial.** Both markers absent from dump, database logs, test output, data files and WAL. Durable control present. Poisoned browser cache removed. Earlier cross-tab evidence is in MEMBER-3-EVIDENCE.md. Repeat terminal cleanup in both clients with live ASR and inspect deployment backups. |
| AT-07 • M4/M5 | Reject fabricated citations, illegal scores and unsafe retrieval. Missing evidence must remain unknown. | **Partial.** Offline claim, provider and scoring fixtures passed. Live provider quality and source provenance remain unverified. |
| AT-08 • M4/M5 | Interrupt evaluation, expire work and simulate dependency failures. Expect bounded retries and unavailable results after input loss. | **Partial.** Recovery fixtures, database fencing, API restart and repeated migrations passed. Live dependency outages still need deployment tests. |
| AT-09 • M5/all | Exercise malformed bodies and frames, SQL and markup strings, CSRF, replay, cache poisoning and cross-room denials. | **Pass for local cases.** All 42 stack checks passed. Chromium removed poisoned cache before sign-in. No sampled secret disclosure. |
| AT-10 • M5/all | Start services, restore synthetic metadata once, verify role restrictions, keyboard use and p95 targets. | **Partial.** Four healthy services, 12 successful migrations and one restored row. Application role cannot create databases or roles and lacks superuser rights. Keyboard sign-in reached dashboard at 360 px without overflow. See load limits below. |

## Timing and test boundaries

Five simultaneous two-person waiting rooms on loopback yielded **392.9 ms p95** for five joins (target below 5 s) and **279.2 ms p95** for 100 authenticated reads (target below 500 ms). These are nearest-rank estimates, so admission p95 is the slowest of five samples. Initial overlapping runs exceeded the 120 polling reads per IP per minute and repeated registrations reached the credential cap. Both returned 429. The measured run used a fresh process and ten rounds of ten reads. Production limits were unchanged.

These measurements exclude media, ASR, external providers and public network time. NFR-01 still needs five active audio rooms for 15 minutes with bandwidth and RTT recorded. NFR-03 needs one-way audio and final-text measurements. NFR-05 needs broader keyboard coverage, Firefox and iOS Safari.

## Reproduction

On a disposable machine with the prerequisites in [OPERATIONS.md](OPERATIONS.md), run `bash backend/scripts/ci.sh integration`. It installs from lockfiles, scans source, runs both application suites and the isolated database test, then starts and checks a synthetic stack. It removes its own test volumes on exit.

For interactive evidence use a separate disposable source copy without tracked node_modules, install both lockfiles with npm ci, generate Prisma and follow the clean start in OPERATIONS.md. Run the following in sequence with the default local ports. Install Python Playwright and Chromium for the mobile step. Use a fresh rate-limit window for the performance sample.

```sh
bash backend/scripts/verify-stack.sh
python3 backend/scripts/mobile-smoke.py
node backend/scripts/room-latency.mjs
python3 backend/scripts/privacy-db.py
```

## Media observations

The rootless Docker stack passed health and authenticated LiveKit management checks. The Chromium client received a grant but could not establish its WebRTC peer connection with either loopback or host-address ICE configuration. The microphone prompt and reconnect path could not be verified there. This is an open deployment blocker for M2/M5. Check advertised ICE addresses, port parity, client reachability and TURN before release.

For comparison, the same pinned LiveKit 1.13.11 binary ran directly on the host with loopback ICE enabled, a local API, a migrated disposable PostgreSQL database and the built frontend served through Vite preview. The existing `m2-live-e2e.py audio ui_mic` harness passed **18 of 18** checks in Chromium. It observed 34,238 and 37,639 incoming bytes over four seconds, rejected camera publication and outsider access, and closed both media connections after six concurrent finish requests. Permission denial prevented start. A simulated microphone disconnect and reconnect recovered. This establishes single-host application behavior only. No physical microphone, remote link or ASR model was used.

## Automated checks

`bash backend/scripts/ci.sh checks` passed with clean lockfile installs, both type checks and production builds, 278 backend tests, 142 frontend tests, layout and current-source secret scans, Gitleaks 8.24.3 and zero npm audit findings. The separate real PostgreSQL suite passed 10 tests. The browser and service checks are recorded separately from those 430 tests. The frontend build warned about bundle size. No historical credential revocation was performed.
