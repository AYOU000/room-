# Member 5 integration review

See the [December 28 follow-up](#december-28-linux-and-media-follow-up) for current results and the latency finding.

**HOLD for merge and university submission.** The local engineering checks and the product acceptance gates have different scopes. This report supersedes the numerical baseline in SECURITY-TEST-REPORT.md and security-evidence.json for the integrated build. Use [the rehearsal guide](TWO-LAPTOP-TEST.md) for the next supervised test.

## Scope and provenance

Reviewed the 28-file Member 5 change at `94eab73` and integrated the nine main commits through `7b31018` from base `51c4661`. The sole conflict was AppShell.tsx. The resolution retains main’s Midnight & Lime grid, status semantics and account styling. The status is centered on small screens, names truncate earlier and the account link has an accessible name. Relative to main the only application source changes are this shell and the authentication changes for issuer, audience and token verification time. Member 4’s capture, cleanup, evaluation and recovery logic remain intact. Parakeet Compose now passes the existing worker setting, retaining a one-worker default outside the lab.

## Local verification

Linux x86-64, two-CPU quota and 8 GiB memory. Clean npm installs in a disposable copy, local Docker Engine with rootless VFS, separate project, ports and fresh PostgreSQL volume. The managed build proxy used an ephemeral CA mount. No live scoring or evidence service was called.

| Counted once per suite | Passed | Failed |
|---|---:|---:|
| Backend in 21 test files | 313 | 0 |
| Frontend in 26 test files | 146 | 0 |
| Disposable PostgreSQL integration | 10 | 0 |
| Stack security suite with log and dump inspection | 42 | 0 |
| Reverse proxy, log privacy, LiveKit management, backup restoration | 4 | 0 |
| Chromium 360 px keyboard login, poisoned cache removal and overflow check | 1 | 0 |
| **Comparable total against 477** | **516** | **0** |
| Python WhisperLiveKit guard | 9 | 0 |
| Native LiveKit Chromium checks | 18 | 0 |
| **Expanded total** | **543** | **0** |

The comparable increase is 35 backend and four frontend tests. The total excludes reruns, exploratory speech trials, latency observations, scans and builds. Both TypeScript checks and production builds passed. Vite warned about the main bundle (1,259 kB before gzip). Local API p95 was 60.2 ms for five joins and 85.8 ms for 100 reads across five rooms. Both meet the sampled thresholds. This short run excludes voice and providers.

The initial all-at-once Compose startup exhausted the small VFS disk. After removing temporary models the core was started in stages, releasing the completed migration container before creating the API. All 12 migrations were recorded. PostgreSQL, LiveKit, API and Nginx were healthy. One synthetic row was restored exactly once into a separate verification database. The runtime role lacked superuser, database creation and role creation privileges. The production and ASR overlays passed configuration validation. ASR ran separately on loopback. The complete laptop overlay still requires startup on a host with a private interface and sufficient space.

For reproduction use the disposable runner described in [operations](OPERATIONS.md) and `bash backend/scripts/ci.sh integration`. On a separate fresh local core run `python3 backend/scripts/mobile-smoke.py` and `node backend/scripts/room-latency.mjs`. The additional checks used `backend/scripts/m2-live-e2e.py` and `infra/test_room_asr_guard.py` with WhisperLiveKit 0.2.26. The speech experiments used a separate temporary browser harness and are observations outside CI.

## Security and operations

- **SEC-01–06**. Input and malformed-frame tests, replay and expiry, CSRF, origin checks, room isolation and rate controls are covered locally. Argon2id uses 19 MiB, two iterations and one lane. Token defaults are 15 minutes and seven days. Production requires exact HTTPS origins and WSS signaling. Production cookies need an actual trusted TLS browser rehearsal. Per-process limits reset on restart. Login lockout can temporarily deny legitimate access.
- **SEC-07–08**. Offline retrieval and evaluation fixtures cover rejection paths. Live source quality, provider retention, training terms and deletion behavior remain unverified. Both npm audits reported zero vulnerabilities. This excludes OS images, Python dependency advisories and model provenance. Gitleaks and the custom scanner target nonignored source, excluding vendored dependencies. They cannot establish that every historical commit is clean.
- **NFR-07**. The synthetic transcript and prompt were absent from the test dump, database logs, test output, data files and WAL with a positive control. Both browser clients cleared transcript cache on ending. Repeat across tabs, reload, crashes and real deployment volumes. Do not retain a transcript, audio, session grant or raw diagnostic dump in the submission.
- **OPS-01–03**. Reviewed health dependencies, separate migration role, private database and ASR networks, pinned images, non-root application processes, read-only filesystems where supported, bounded logs and Nginx forwarding. Caddy issued a trusted test IP certificate on both loopback TLS ports using its exported root. An off-origin media upgrade returned 403. With the isolated Compose upstreams, API health and LiveKit root both returned 200. The app event WSS upgrade passed with an allowed local development Origin. An inherited proxy initially intercepted internal traffic. The private overlay now excludes internal services from proxy routing. Full WSS media across two networks is pending.
- **CI**. ROOM verification uses read-only contents permission, pinned actions and Node 22 on push, PR or manual dispatch. It runs type checks, tests, builds, npm audits, source scans, database privacy and stack checks. It has no deployment step. The separate Chromium, Python ASR and latency runs below are outside that workflow.

## Media and acceptance limits

Two Chromium 156.0.8078.79 instances used fake microphone input through native loopback LiveKit 1.13.11, a production frontend build served by Vite preview, the Node API and disposable PostgreSQL. Both microphones replayed the same public Whisper speech test clip. This checks track ownership and plumbing. It cannot measure speaker recognition quality, physical audio delay or realistic conversation. Registration, creation and admission used the API. Login, consent, microphone connection, live panels, terminal state and history used the browser. An observer could not read the transcript or result and had no matching history entry. Participants lost transcript access on finish. With providers disabled the result was unavailable, without invented scores.

| Experiment | Observed result |
|---|---|
| WhisperLiveKit Tiny English, continuous replay | One run produced no final words on one track during observation. A single-thread trial froze after 30,197 ms with 38 and 19 words. Drain and summary timed out. |
| English Parakeet int8, two workers, one thread each, 1.5 s silence between repeated clips | 62 and 66 final words, 2,996 ms to freeze. SEGMENT_AFTER_END prevented scoring. |
| Parakeet with both microphones muted before finish during an image build | 67 and 68 words, 632 ms to freeze. PCM_CLOCK_GAP prevented scoring. |
| Parakeet repeat after build, six-second mute before finish | 75 and 67 words, 28 retained segments, 180 ms ASR drain, 265 ms to freeze, complete and eligible, no gap reasons. Offline result unavailable as expected. |

End-to-freeze time does not measure utterance-to-screen latency. A passing repeat does not close the intermittent capture findings. Keep incomplete input ineligible. Retest on the intended host under controlled load with independent voices.

## Before submission

1. M2/M4 should reproduce abrupt finish, mute, CPU contention and long speech. Verify attribution, end bounds, stable eligible capture, recovery and one persisted evaluation per eligible session. M4 and the operator must settle provider privacy and approved evidence provenance before any live external testing.
2. M2/M3/M5 should follow the private rehearsal guide on Wi-Fi and a routed VPN. Record both browser and OS versions, denied permission recovery, real bidirectional audio, ICE fallback, logout, cross-tab cleanup and outsider denial. Verify remaining target browsers and keyboard flows beyond sign-in.
3. All members should test five simultaneous rooms with ten human clients for 15 minutes. Record utilization, bandwidth, RTT and loss. Measure p95 one-way audio below 400 ms and final text within five seconds under the specified network conditions. Verify timer skew at most one second, grace reconnect and crash cleanup.
4. M5 should archive sanitized Actions results, check OS and Python advisories, repeat clean startup with transcription on the submission host, restore a synthetic backup and review the findings register before sign-off. No public deployment or automatic merge is part of this change.

## December 28 Linux and media follow-up

This is an update to the December 24 baseline above. The original Member 5 work entered main via PR #29 at `d650f05`. No published December 28 incident package or incident workload definitions were present in the checkout. The two reproducible workloads below use the project's existing synthetic fixtures. They do not establish equivalence to other team runs.

**Clean-start regression.** A new download from the old Parakeet URL failed the original encoder check. The upstream archive changed to a split encoder on December 25. The [installer](backend/scripts/install-parakeet.sh) verifies the archive before extraction. It checks the weights and all other files against a separate manifest. The five-file profile remains available for existing installations. Eight regression tests cover both layouts, rejected inputs and capture acceptance. A corrupt offline archive was rejected without publishing a model directory. The laptop helper accepted private and loopback test configurations and refused wildcard publication, including a modified environment file.

**Independent Ubuntu 24.04 host.** [Run 52258269694](https://github.com/AYOU000/room-/actions/runs/52258269694) on `e4d4346` passed both jobs. The [rehearsal job](https://github.com/AYOU000/room-/actions/runs/52258269694/job/161605567625) imported the split model, built the stack on a clean runner and reported PostgreSQL, LiveKit, transcription, backend and frontend healthy, migration exit 0 and TLS running. Only loopback ports were published. Both trusted HTTPS probes passed. The allowed event WSS handshake returned 101 and the foreign media upgrade returned 403. PostgreSQL and host clocks agreed within the documented sampling tolerance. A synthetic row restored exactly once into a separate database. The runtime role lacked elevated privileges. An earlier run on `d06c210` stopped at the upgrade probe. The replacement uses explicit HTTP/1.1 WebSocket handshakes with status reporting.

The runner then stopped Compose and used its LiveKit binary with native Parakeet. All four independent captures passed the same criteria as the local runs below. Pair 1 returned 59 / 60 final words in 933 ms to freeze and 175 / 180 in 14 ms. Pair 2 returned 59 / 60 in 884 ms and 175 / 180 in 14 ms. Maximum sampled clock change was 0.02 ms. This is an ephemeral independent host, not a persistent two-laptop endpoint. See [reproduction commands](LINUX-REHEARSAL.md).

**Local capture.** Linux x86-64, two CPU quota, 8 GiB, Node 24.22.3, Python 3.12.14, LiveKit 1.13.11, sherpa-onnx 2.0.4, two single-threaded English Parakeet workers. Clean source export with a fresh backend dependency installation. The native SFU binary matched the Compose image binary. On the first development attempt the harness stopped feeding its input pipe during a timeout and was stopped before any diagnostic was emitted. The corrected runner samples the clock in a separate thread. Both consecutive pairs below ran without restarts. Each produced complete frozen eligible input, no gap reasons and zero pending jobs. No evaluation provider was contacted.

| Pair | Synthetic speech | Final words per track | Segments | End to freeze | Max sampled wall vs monotonic change |
|---|---|---|---:|---:|---:|
| 1 | Simultaneous, finish muted | 59 / 60 | 2 | 2,625 ms | 0.14 ms |
| 1 | Alternating, automatic disconnect | 175 / 179 | 6 | 412 ms | 0.87 ms |
| 2 | Simultaneous, finish muted | 59 / 61 | 3 | 2,097 ms | 0.20 ms |
| 2 | Alternating, automatic disconnect | 176 / 177 | 6 | 2,067 ms | 20.18 ms |

**Local browser journey.** Two Chromium 156.0.8078.79 clients on the same Linux host used different synthetic voices, the API, an isolated PostgreSQL database, a production UI build served by Vite preview, native LiveKit and the split model. API registration and admission, UI login, consent, microphone connection, start, both transcript panels, finish and private history passed. The server froze seven segments with 116 and 102 final words in 2,034 ms. Both clients cleared cached transcripts, the API rejected post-finish transcript reads and an outsider could not access results or history. Both participants saw evaluation unavailable with external providers disabled. The separate 360 px keyboard and poisoned-cache check passed. Local p95 was 49.9 ms for five joins and 58.1 ms for 100 reads.

**Media harness.** The old M2 test waited for the start request to finish before publishing. With ASR enabled the server waits for both microphone streams first. This caused HTTP 409 and cascading failures. The fixture now reacts to the LiveKit publication grant on the prepared connection, validates both preflight and active grants, and requires six actual finish responses. Application permissions and capture eligibility rules are unchanged. The old fixture passed 7 of 15 checks before failed starts cut scenarios short. With permission-driven publication, 27 of 27 checks passed across audio, microphone denial and recovery, grace return, grace expiry and the 120-second server timer. An additional audio rerun verified the explicit grant mode assertions and is excluded from the count.

**Counting.** The [integration job](https://github.com/AYOU000/room-/actions/runs/52258269694/job/161605567839) passed 313 backend, 146 frontend, 10 PostgreSQL, 42 security, four stack and eight new Linux regression checks. Including the local mobile test gives 516 comparable to 477, plus eight Linux checks and 27 local media checks, for 551 passed in those suites. The eight native captures, browser journey, builds, scans and latency experiments are listed separately. The optional Whisper guard suite from the December 24 baseline is excluded. Both npm audits reported zero vulnerabilities. GitHub warned that the pinned actions use an older Node runtime and Vite warned about bundle size.

**Performance finding, NFR-03 (M2/M5).** A 90-second local synthetic media sample overlapped reconnect and timer testing on the two-CPU host. The existing M2 estimator returned p95 **464.5 ms**, above the 400 ms target (166 directional samples, RTT p95 43 / 73 ms, 0% observed packet loss, jitter-buffer delay p95 412.7 ms). This is a failed diagnostic under contention. It is an estimate derived from browser statistics, not an acoustic end-to-end measurement. Repeat under declared load with independent clients. Inspect CPU scheduling and receiver buffering. Do not count fast API reads, transcript freeze time or an idle repeat as evidence that this finding is resolved.

**Still open.** Run the two-laptop guide with real microphones and distinct networks, record ICE and fallback, verify browser and tab cleanup across the target matrix, measure utterance-to-screen timing and clock skew, and demonstrate the 15-minute five-room capacity target. Repeat incident-specific workloads if different. Keep provider-dependent quality checks separate and require operator approval. The synthetic runs do not cover independent human voices, fairness, source quality, retention terms or live scoring.
