# ROOM · Member 4 · Week 3 final report

## Objective and acceptance decision

Deliver authenticated, final-only text to both participants in the integrated room. Keep the authoritative transcript in bounded server memory, synchronize reconnecting clients and make interrupted capture explicit. The Member 4 path has local acceptance evidence. Full product acceptance for browser storage and production logout remains with Members 3 and 1 respectively.

The supplied *ROOM Software Requirements Specification* v1.0, pp. 5, 7–11, and *Team Roles and Responsibilities* v1.0, pp. 2–5, 7, are the requirements baseline. Both are dated 25 October 2026. The roles guide assigns the browser cache, deletion notifications and cache-expiry UI to Member 3. M2 owns authenticated session events. M4 owns the transcript contract and server lifecycle. M5 independently reviews privacy and security.

## Requirements and implementation status

| Requirement | Classification | What the evidence establishes |
|---|---|---|
| Authenticated speaker attribution · FR-14–15, INT-03 | Completed and verified for known speakers | Two distinct signed subjects produced separate microphone publications and transcripts. Both authenticated panels labeled each marker correctly. Unknown owners cannot supply official text. |
| Overlap and uncertainty · FR-15 | Implemented but not fully verified | Final ranges from different owners mark both overlapping rows, including a late range. A regression distinguishes touching endpoints. Unmapped microphone publications mark a gap and are excluded. The panel discloses unavailable recognition confidence. The provider's confidence field is a placeholder. Per-word uncertainty against annotated human speech remains unverified. |
| Canonical buffer · FR-14, FR-19 | Completed and verified | The adapter produces final segments in production. Server-owned bindings enforce membership, ID, revision, lengths, time ranges and final immutability. Tests cover forged identities, copied snapshots, replacement publications, UTF-8 byte and segment caps. |
| Transcript events and real frontend · INT-02, SEC-02 | Completed and verified | The active signed-in lobby renders M3's plain-text panel alongside M2's audio, timer and finish controls. Two Chromium processes displayed distinct recognized words. |
| Reconnect and snapshot · FR-04, INT-02 | Completed and verified | Closing the application event sockets triggered a fresh HTTP 200 transcript snapshot in the browser and restored text. The client queues events during snapshot loading and applies events beyond its sequence watermark. |
| Duplicate and stale events · FR-14, INT-02 | Completed and verified | Unit tests cover replay, stale revisions, immutable finals, sequence gaps, a delayed response after termination and cross-track segment takeover. |
| Unauthorized access · FR-04, INT-03 | Completed and verified | Missing authentication received HTTP 401, and a signed nonmember received HTTP 404 on transcript reads. The nonmember event subscription closed with code 1008. |
| Transcript tampering · FR-19, AT-05 | Completed and verified at the official-input boundary | The API rejected transcript POST and extra finish fields. An authenticated socket attempting to write a transcript closed with 1008. Mutating a returned snapshot leaves the canonical copy unchanged. No official-input route reads browser storage. |
| Session termination and local logout cleanup · FR-17, FR-20 | Completed and verified for the current view | Clearing the in-memory auth session removed one client's panel. The other client confirmed finish, reached ended and lost its panel. Subsequent snapshot access returned 409. |
| Production logout and cross-tab propagation · FR-02, FR-17, AT-06 | Blocked by another team member | M1 owns the production login/logout/refresh flow. M3 owns shared-tab deletion, account-switch handling and startup reconciliation. The fixture invokes the real auth-session setter. |
| Validated account/session localStorage, expiry and disclosure · FR-16–18 | Blocked by another team member | The production lobby transcript lives in component memory. The required namespaced, versioned, expiring cache and offline cleanup disclosure are missing from the integrated client. M3 owns implementation and a joint end/cancel/logout, blocked-storage and stale-reload demonstration. |
| Temporary server retention and privacy · FR-19–20, DATA-02, NFR-07 | Completed and verified within the inspected boundaries | Checked bounded memory, terminal access denial, five-minute hard expiry, and synthetic markers in the API audit output and a disposable database dump. The Compose service uses private networking, a read-only model mount and disabled ASR logging. |
| Backend restart and provider failure · FR-20, NFR-06, OPS-03 | Completed and verified | Provider recovery produced new attributed segments on both existing publications and kept capture degraded. Restart discarded old segment IDs. A recovered active session and the terminal record exposed unavailable evaluation. |
| Full AT-06 deployment evidence | Implemented but not fully verified | M5 still needs an independent review of deployment logs, all storage and backup paths. The outstanding browser portions are identified above. |

## Architecture and implementation

The ASR service subscribes only to microphone audio owned by members of the active room. A provider's new connection starts a new relative audio clock. The server anchors each final to the session's timeline and assigns a segment UUID. The snake_case event envelope uses the existing room contract. The camelCase segment DTO carries the corresponding session, segment, account, revision, range, text and finality fields. Browser edits have no path back to the canonical buffer.

| Files or components | Responsibility and verification |
|---|---|
| `backend/src/transcript-buffer.ts`, `transcript-buffer.test.ts` under `backend/scripts` | A 1 MiB UTF-8 text cap, 4,096 segments per session, 4,000 characters per segment and isolated snapshots. The server rejects obsolete binding callbacks and cross-owner revisions. |
| `backend/src/transcription-adapter.ts`, `livekit-transcription.ts` | Track-bound ingestion, drain up to five seconds, freeze, disposal and hard expiry. A corrected earlier end time also shortens the purge timer. |
| `backend/src/session-runtime.ts` | Verifies membership and bearer tokens, sequences deliveries, serves the active no-store snapshot and reconciles lost input after restart. The startup update only touches eligible unfinished sessions that predate this worker. |
| `frontend/src/features/debate-room/liveTranscript.ts`, `LiveTranscriptPanel.tsx`, `TranscriptPanel.tsx` | Authenticate, buffer during resync, deduplicate, derive overlap for display, render text and discard the view on termination or unmount. |
| `frontend/src/pages/LobbyPage.tsx`, `frontend/nginx.conf` | Mount the panel in the real discussion flow and proxy the WebSocket upgrade while preserving forwarding and buffering rules. |
| `backend/scripts/transcription-adapter.test.ts`, `frontend/src/features/debate-room/liveTranscript.test.ts`, `backend/scripts/transcription-browser.py` | Verify lifecycle deadlines, ordered UI reconciliation, authenticated browser integration and failure behavior. |

## Verification record

Implementation commits are `90feb2b` (capture and provider), `d0e0580` (browser and timing fixtures), and `ae9481d` (restart, retention and overlap). Merge `ed54d52` integrates upstream `b547629`. The branch preserves Member 4's original commits and the upstream PR #9 and #10 merges. The merge resolved conflicts in transaction-scoped membership, the readiness/consent/deadline checks, the ASR token handoff, the lobby components and the API origin. The session keeps one ordered event broadcaster. A shared proxy location handles both HTTP and WebSocket requests.

| Check | Observed result |
|---|---|
| Backend | Clean npm install and Prisma client generation on Node 24.22.3. TypeScript source and test checks passed. **107 tests passed across 9 suites.** Production compilation passed. |
| Frontend | Clean install, TypeScript check and production build passed. **28 tests passed across 6 suites.** Vite emitted a large-chunk warning. |
| Dependencies | Both npm audits reported zero vulnerabilities. The initial Python ASR image audit identified six distinct pip advisories against pip 25.0.1. The image now installs pip 26.3. A scan of the final image's complete installed Python distribution list covered 87 packages, with zero skips and zero known vulnerabilities. This is a Python package audit. |
| Container integration | Isolated Compose stack, database migrations, frontend/CSP and health, private model health, fail-closed API, synthetic privacy-log smoke, authenticated LiveKit service smoke and backup/restore checks passed. The backup fixture restored exactly once and the runtime database role remained unprivileged. Real inference in the submitted ASR image recognized both synthetic voice markers. |
| Admission regression | M2's PostgreSQL AT-02 fixture passed. Three racing join attempts produced 200/409/409 and two distinct stored slots. Permissions, retry, settings reset, guest replacement, creator cancellation and expiry checks passed. |
| Browser integration | Signed RS256 fixture accounts, local HTTPS JWKS, PostgreSQL, real LiveKit, real WhisperLiveKit and the real Vite lobby. Tested separate browser processes, independent microphone inputs, snapshots, sign-out handoff, terminal cleanup, provider stop/start and API restart. |
| Privacy and failure handling | A fake-clock test checked retained data just before expiry and purge at the corrected end plus 300,000 ms. The browser fixture checked that terminal capture was incomplete and evaluation unavailable. Source secret and layout checks are recorded in the evidence supplement. |

Earlier evidence at `cc760c4` also records real timer-expiry cleanup and model-backed attribution before integration. The signed auth fixture uses an increased test-only request budget for polling. Default rate limits across a full-duration deployment and the production identity provider remain external verification items. The application-level tests ran the backend and frontend locally with an isolated PostgreSQL container. The separate Compose smokes exercised the built services and nginx. [Week 2 measurements](MEMBER-4-WEEK2-FINAL-REPORT.md) · [Prior evidence and verification supplement](MEMBER-4-WEEKS2-3-EVIDENCE.md)

## Reproducing the browser run

1. Use a disposable migrated PostgreSQL database named `m4_acceptance`. Set `DATABASE_URL` for that database. Supply `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `LIVEKIT_INTERNAL_URL` and `LIVEKIT_PUBLIC_URL` for a local LiveKit server with reachable ICE candidates. On the acceptance host, the pinned image's LiveKit executable used loopback HTTP 17980, TCP 17981 and UDP 17982. The fixture uses a separate database from the Compose API.
2. Install each package lock in a disposable source copy. The repository tracks platform-specific files in `backend/node_modules`. Run backend `npm run db:generate`, `npm run db:deploy` and `npm run build`. The fixture launches the compiled API and the frontend's installed Vite.
3. Supply Chromium, FFmpeg with Flite, OpenSSL and Python with Playwright, PyJWT, cryptography and websockets (sync client with the proxy option). Set `WLK_BIN` to the WhisperLiveKit 0.2.26 executable and `MODEL_DIR` to the verified four-file model. The fixture starts its own provider, TLS key server and API. Reserve localhost ports 14004, 15173, 17443 and 18726. Local signaling must reach LiveKit directly.
4. From the repository root run `python backend/scripts/transcription-browser.py`. To check the terminal dump in the same Compose PostgreSQL deployment, set its project/file environment and `M4_CHECK_COMPOSE_DUMP=1`. The script creates synthetic users and temporary WAV/TLS files and removes them on exit. Logs contain only synthetic verification results. Run with `--timing` for the separate Week 2 NFR-03 probe.

## Final acceptance checklist

- [x] Canonical, attributed, final-only text reaches both authenticated panels.
- [x] Reconnect, revision handling, access control and rejected writes have test evidence.
- [x] Provider and backend restarts, finish, local logout and bounded server purge have test evidence.
- [ ] M1/M3 demonstrate production login/logout, cross-tab cleanup and the FR-16–18 cache lifecycle.
- [ ] M2/M3/M5 verify physical devices, separate networks and the deployment configuration. M5 reviews privacy, security and provider provenance.


## Windows compatibility follow-up

A Windows Vite startup exposed an extensionless module-resolution collision between `LiveTranscript.tsx` and `liveTranscript.ts`. Renamed the React component module to `LiveTranscriptPanel.tsx` and updated the lobby import without changing the component or recognition logic. The verification results above predate this rename; Windows browser confirmation and fresh test execution remain pending.
