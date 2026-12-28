# Findings and release register
## Integration through 7b31018

See [integrated results](MEMBER-5-INTEGRATION.md) for measured outcomes. Earlier entries reflect their stated build.

| Finding | Severity and owner | Action and retest |
|---|---|---|
| M5-25 • Continuous speech backlog | High availability impact • M4/M5 | Whisper failed to drain on the two-CPU host. Parakeet provided a complete repeat. Retest Whisper at target capacity. |
| M5-26 • Capture gaps | High integrity impact • M2/M4 | Abrupt finish and concurrent build trials recorded late segments and clock drift. Scoring correctly failed closed. A quiet-host repeat passed. Investigate timing before submission. |
| M5-27 • Inherited proxy routing | High potential privacy impact • M5 | A standalone lab request used the managed proxy. No real grant was used. Exclude internal destinations from proxy routing. Retest reached both isolated upstreams and rejected foreign media origin. Repeat full TLS and RTC on target hosts. |

## SRS v1.1 review on 51c4661 plus Member 5 changes

| Finding | Severity and owner | Remediation and retest |
|---|---|---|
| M5-17 • GHSA-p4f5-76q4-ffq7 | Critical • M5/M3 | Replaced affected Vite versions in both locks. Audits returned zero findings. Builds and tests passed. |
| M5-18 • GHSA-wp8c-jm64-5g84 | High • M5/M3 | Updated frontend parse5. Clean install, audit and UI tests passed. |
| M5-19 • Failed row details in PostgreSQL logs | High privacy risk • M5/M1 | Set terse errors, suppress statements and parameter details. Repeated controlled constraint failure. No failed-row detail or SQL statement in the test log. |
| M5-20 • Database health passed without an application role | High availability impact • M5 | A 0700 checkout blocked the init script. Generator now sets 0755 only on that non-secret file. Health requires application-role TCP login. Fresh volume, 12 migrations, registration and restore passed. |
| M5-21 • Empty local issuer and audience | Medium • M5/M1 | Explicit Compose defaults and service fallback. Verified claims, validity before expiry and rejection at both expiry boundaries. |
| M5-22 • Integration coverage | Medium • M5 | Permitted the existing evidence directory and workflow, added frontend tests and database and stack checks. Local components passed. Hosted execution remains pending. |
| M5-23 • Duplicate proxy headers and narrow-screen overflow | Low • M5/M3 | Removed duplicate shared headers and wrapped the top bar. The proxy assertions and 360px keyboard flow passed. |
| M5-24 • Rootless container media | Release blocker • M2/M5 | LiveKit health and management passed, but WebRTC negotiation failed. Native loopback passed 18 checks. Retest the deployment with reachable ICE candidates and TURN on separate networks. |

M5-15 remains open for public media, named browser coverage and the optional model deployment. Local Compose and restore now pass. M5-16 remains open. The model bundle verifier and server-only provider settings do not establish consent, licensing, region, training or retention terms. M4 and the operator must document these before live use. M5-12 through M5-14 still need a team decision. No historical credential revocation is inferred from scanning current files.

## Historical findings and prior status


Member 5 • 6 November 2026 • main baseline `2d25d68`. Priorities below are SRS implementation/release triage, not independent exploit severity or CVSS claims. All tests use synthetic inputs; no credential values are retained.

| ID | Priority | Source/requirement and owner | Change or disposition | Retest / remaining gate |
| --- | --- | --- | --- | --- |
| M5-01 | Release blocking | SRS FR-04/09 requires authenticated membership; prototype accepted arbitrary room/identity — 1/2/5 | Token issuance denies by default; verified authorizer output supplies identity/room; development demo forbidden in production | Default denial and stub-authorizer identity/denial tests; real auth, two-human admission and consent still absent |
| M5-02 | Release blocking | FR-09/13 microphone-only and actual shutdown — 2/5 | Five-minute microphone-only room grants; data/admin/record/metadata update disabled | Signed-claim/wrong-key/expiry checks; active connection termination still Member 2 work |
| M5-03 | Release blocking if reused | SEC-08 public example credentials and prior history — operator/5 | Replace current template values with placeholders; generate unique ignored local secrets; reject production placeholders | Current-source scans pass; operator must rotate/revoke any reused historical values; history is not rewritten |
| M5-04 | High maintenance | SEC-08 dependency advisory and build provenance — 5 | Preserve original dependency files as requested; ignore them in contexts/CI; frozen official-registry locks and exact versions; retain reviewed deepmerge-ts 8.0.2 override | Fresh audits and Prisma-config/merge regression tests pass; clean native migration tested separately |
| M5-05 | Common control | INT-01/SEC-01/02 input and diagnostics — 5 | Strict schemas, content/size gates, stable safe errors/request IDs and metadata-only logging | API input, parser, error and log-marker tests; future endpoints must integrate helpers |
| M5-06 | Common control | SEC-05/06 framing, origins and abuse — 5 | Frame restrictions in static and development servers; CSRF helper; exact origins; bounded limiter, trusted proxy and HTTP timeouts | Unit/proxy tests; cookie/WS integration and account-specific counters await owners |
| M5-07 | Release blocking | FR-01–27 feature security and NFR-07 privacy — 1–4, review 5 | Explicit control/acceptance matrix and module handoffs; no fabricated end-to-end evidence | Accounts/replay/history, room state, transcript/cache/purge, AI/retrieval and outage journeys remain blocked or partial |
| M5-08 | Constraint retained | Main contains tracked Windows node_modules — repository owner/5 | Keep every original path/file and its folder layout; use clean disposable installs instead | check-layout.py forbids dependency edits/additions, missing main files and new folders; future cleanup needs a separately authorized layout change |
| M5-09 | Release blocking | OPS-01/SEC-07 inference/model/provider approval — 4/5/operator | Private optional WhisperLiveKit scaffold and explicit adapter/model/retention requirements | No ASR model/profile build, real speech processing or provider compliance is claimed |

## 11 December 2026 update (build `9004337`)

M5-01 and M5-07 are partly closed: accounts, membership, room state, cache cleanup and evaluation now exist and are tested. Real audio, ASR and providers are still unproven.

| ID | Severity | Finding and owner | Status |
| --- | --- | --- | --- |
| M5-10 | High | A LiveKit error while a debate was finishing discarded the transcript and evaluation (M2) | Fixed and retested (`session-recovery.test.ts`) |
| M5-11 | Medium | After a reload, members briefly saw sample data and lost typed input (M3) | Fixed and retested in Chromium |
| M5-12 | Low | Five wrong passwords from anyone lock that account's login for 15 minutes (M1) | Open, accepted for coursework |
| M5-13 | Medium | Rate and lock counters are in memory: reset on restart, single instance only (M1/M5) | Open; required before replicas |
| M5-14 | Low | The consent notice changed but its server version did not (M1/M4) | Open for team decision |
| M5-15 | Release blocking | No real audio, two-network, clean Compose, Firefox/Safari or ASR-model evidence for this build (M2/M3/M4/M5) | Open |
| M5-16 | Release blocking | Provider retention and training terms not approved (M4/operator) | Open; external scoring stays off unless approved |

The native Prisma migration now passes in the isolated clean-volume core deployment. The old branch's previous environment failure is historical evidence, not a current blocker. Full product acceptance still requires the feature owners' work and AT-01–10 evidence.

## 28 December 2026 · M5-17 · Clean-start blocker (M5/M4)

The December 25 Parakeet asset reuses the former URL. The previous five-file extraction omitted `encoder.int8.weights` and failed the encoder checksum. The installer now pins the upstream archive digest before extraction and verifies the split set. Existing verified monolithic installs retain their own manifest. Local regression coverage rejects missing weights, mixed versions, extra files and symlinks. The split model loaded locally and produced two eligible synthetic tracks. See [Linux rehearsal](LINUX-REHEARSAL.md) for the distinct deployment and repeatability checks. This fix does not close M5-15 or M5-16.
