# M2 network, failure and acceptance evidence (M2-W4 to M2-W6)

Status: **automated, PostgreSQL and single-host live LiveKit/Chrome checks pass; cross-network, TURN and latency runs NOT yet performed.** M2-W5 and M2-W6 are not accepted until section 4 is filled in with real observations.

## 1. TURN / firewall requirements

| Port | Proto | Purpose | Exposure |
|---|---|---|---|
| 443 | TCP | HTTPS app + WSS `/api/events` + WSS LiveKit signaling (Caddy) | public |
| 80 | TCP | ACME HTTP-01 only | public |
| 7881 | TCP | LiveKit ICE/TCP fallback | public on media host |
| 7882 | UDP | LiveKit ICE/UDP (single-port mux) | public on media host |
| 3478 | UDP/TCP | TURN (if enabled) | public on media host |
| 5349 or 443 | TCP/TLS | TURN-TLS for UDP-blocked networks (campus/corporate) | public; needs its own cert/domain |
| 7880 | TCP | raw LiveKit HTTP/WS | loopback only, behind Caddy |
| 5432, 4000, ASR | TCP | Postgres, API, ASR | **never** published |

Required LiveKit runtime config (ignored `.local/livekit.yaml`) for remote ICE:

```yaml
rtc:
  tcp_port: 7881
  udp_port: 7882
  use_external_ip: true        # or node_ip: <public IP> behind 1:1 NAT
turn:
  enabled: true
  domain: turn.<MEDIA_DOMAIN>
  tls_port: 5349               # or 443 on a dedicated IP
  udp_port: 3478
  cert_file: /certs/turn.crt
  key_file: /certs/turn.key
```

Set `MEDIA_BIND_IP=0.0.0.0` (or the public interface) deliberately; the default `127.0.0.1` makes remote ICE impossible. LiveKit issues TURN credentials inside the join response, so they are short-lived and tied to the media grant; no static TURN secret goes to browsers. Without TURN-TLS, users on UDP-blocked networks (common on campus Wi-Fi in CN) will fail to connect. This is expected, not a bug.

## 2. Failure behaviour (code-verified)

| Case | Expected outcome | Where |
|---|---|---|
| Mic permission denied / no device | "Audio connection failed. Allow microphone access…"; no preflight=true sent, so start stays blocked (409) | `DiscussionAudio.tsx` connect catch; `startRoom` audio check |
| Mic unplugged / track ended | preflight(false), "Microphone disconnected…", user reselects device | `onended` handler |
| Device change | selecting another device reconnects with `deviceId: exact` | `device` effect dep |
| Temporary network loss (<60 s) | LiveKit reconnects; server sets disconnectDeadline = +60 s; timer **not** paused; return clears deadline | `session-runtime.ts` tick |
| Loss ≥60 s | session ends `disconnect`; media room deleted, new grants cannot publish (state ≠ ACTIVE) | tick, `endSession`, `humanToken` |
| Short LiveKit/database blip | debate continues | tick failure counter |
| LiveKit API outage (5 consecutive passes) | active session ends `service_failure` (terminal, not silent) | tick catch |
| Access token expires mid-debate | renewed without dropping audio; event socket reopens | `auth-api.ts`, `session-events.ts`, `liveTranscript.ts` |
| ASR outage / no adapter | evaluationStatus `unavailable`, never implied success | tick finalization |
| WS drop (non-1008) | client reconnects after 1.5 s, keeps sequence floor, lobby re-GETs room | `session-events.ts` |
| WS 1008 (auth/membership) | one reconnect with a renewed token, then stops | `session-events.ts` |

## 3. Automated tests added

- `frontend/src/lib/session-events.test.ts` (5): duplicate/late/reordered events applied once; gap applied (full snapshot reconciles); wrong session/type/malformed/non-integer ignored; reconnect on 1006 not 1008; sequence floor survives reconnect so replays aren't reapplied; unsubscribe stops delivery.
- `backend/scripts/service-identity.test.ts` (3): `asrAccess` creates no participant row and lists exactly the two human owners; ASR bot, camera and screen-share tracks are never attributed; a track-SID change after reconnect maps to the same account/slot.

All use synthetic fixtures (no real LiveKit/Postgres).

## 4. Live runs

**Run of 12 December 2026 (single host, loopback).** Harness: `backend/scripts/m2-live-e2e.py`; raw results: `evidence/m2-live-evidence-2026-12-12.json`. Build: branch `fix/m2-complete` + this change. Host: Linux x86_64, 2 CPU. Browsers: two Chrome 158 contexts with the fake audio device. SFU: LiveKit 1.9.6, advertising the host IP. API on PostgreSQL 16. Synthetic accounts. **Both browsers and the SFU shared one host, so ICE was `host`: this proves the application path, not a cross-network call, TURN, packet loss or latency.**

| # | Scenario | Expected | Observed (12 Dec, single host) | Status |
|---|---|---|---|---|
| L1 | Two browsers, different networks, UDP open | audio both ways, `srflx` or `host` | Audio both ways on one host: about 38 KB received per direction in 4 s. **Different networks not tested.** | partial |
| L2 | One side UDP-blocked | connects via `relay` (TURN-TLS) | B limited to relay candidates and the SFU offered only TURN over TLS (no TURN/UDP). B's selected candidate: `relay`, relay protocol `tls`; audio both ways (more than 1 KB in 4 s each). TLS used a self-signed certificate that Chrome was told to trust. | pass on one host (a real UDP-blocking firewall was not used) |
| L3 | Deny mic permission | start blocked, clear message | Real UI (built frontend, Chrome with the permission denied): alert `Microphone blocked. Allow microphone access in the browser, then try again.`; API `start` returned 409; the Start button stayed unavailable. | pass |
| L4 | Unplug/switch mic mid-session | recover via device select | Real UI: microphone connected, then the capture track's `ended` event was fired (Chrome cannot unplug a fake device): alert `Microphone disconnected. Select a microphone and reconnect.`; pressing Connect microphone restored `Microphone connected`. | pass (simulated unplug) |
| L5 | Network loss inside the grace | reconnect, timer unchanged | B left for 12 s: session stayed `active`, `endsAt` unchanged; B rejoined, showed `connected`, and A received B's audio again (38.6 KB in 4 s) | pass (media server path; no real Wi-Fi drop) |
| L6 | Network loss over the grace | ends `disconnect` | B left and did not return: ended `disconnect` after 60 s; A's media closed; B's later token request refused with 409 | pass |
| L7 | LiveKit stopped mid-session | ends `service_failure` | LiveKit killed with `kill -9`: ended `service_failure` after 5 s. (A plain SIGTERM is not an outage: LiveKit keeps serving until participants leave, and the debate then ended by its timer.) | pass |
| L8 | ASR adapter stopped | evaluation `unavailable` | Real UI, no WhisperLiveKit adapter running: the creator's room page showed `Evaluation unavailable for this debate.` and the API reported `unavailable`. | pass (adapter absent, not stopped mid-debate) |
| L9 | Media token for a third account | refused | A non-member's token request returned 404 and its room read 404. Copying a member's own token to another browser was not tested. | partial |
| L10 | Publish camera with human grant | rejected by SFU | `PublishTrackError: insufficient permissions` | pass |

Also observed (AT-03/AT-04): both humans published exactly one microphone track; server-set duration was 120.0 s; six concurrent finish calls from both members all returned 200 and left one terminal session (`user_end`); both browsers were disconnected after finish and a new media token returned 409; the timer ended a 120 s debate after 118 s as `timer` and closed both browsers' media.

**Latency (measured 12 Dec, single host, 300 s each, 598 samples).** Sampled every second from `getStats()` in both browsers: ICE RTT, receiver jitter-buffer delay (jitterBufferDelay / jitterBufferEmittedCount) and packet loss. One-way estimate = RTT(A to SFU)/2 + RTT(SFU to B)/2 + jitter-buffer delay + 30 ms capture and playout.

| Condition | RTT p50 / p95 | Jitter buffer | Estimated one-way p50 / p95 / max | Packet loss |
| --- | --- | --- | --- | --- |
| No impairment | 0.0 / 0.5 ms | 30 ms | 60 / 60.5 / 60.8 ms | 0 % |
| 0.8 % random UDP loss (iptables, both directions) | 0.0 / 0.5 ms | 50 ms | 80 / 80.3 / 80.5 ms | 0.79 % |

Both runs are under the 400 ms p95 target, but the network RTT was about 0 ms because no delay could be added here (`tc` is not installable in this sandbox). So the figures show what the application and jitter buffer add, not the target condition of RTT up to 100 ms. This is an estimate from receiver statistics, not mouth-to-ear measurement. Repeat with `LATENCY_SECONDS=300` between two real networks (or with `tc netem delay 50ms` on each side) and add the rows.

**Still open before M2-W5/W6 can be accepted:**

- L1 and L2 across two real networks (a real campus or corporate UDP block, a public TURN host and a certificate Chrome trusts without flags).
- The latency table above with RTT up to 100 ms.
- A clean `docker compose up` of this build. It was **not run**: the sandbox could start Docker, but Docker Hub (`registry-1.docker.io`) is blocked, so the postgres, livekit and caddy images could not be pulled. `docker compose config` also needs the secrets from `configure-local.py`.
- L4 with a physically unplugged microphone and L8 with the adapter stopped mid-debate.
- Firefox and Safari.

**Latency (proposed target p95 one-way <400 ms at RTT ≤100 ms, loss <1%).** Measure, don't eyeball: read `remote-inbound-rtp.roundTripTime` and `inbound-rtp.jitterBufferDelay/jitterBufferEmittedCount` from `getStats()` every second for ≥5 min. One-way ≈ RTT/2 + jitter-buffer delay + ~20–40 ms capture/playout. Report p50/p95 and state the estimate method. If conditions exceed RTT 100 ms / loss 1%, record them and mark the target "not applicable", not "failed".

## 5. Implemented since the first draft

- **Live room (M3):** `/room/:roomId` is now `DebateRoomPage` backed by the server (HTTP snapshot + `/api/events`). The sample UI moved to `/room/preview`. Timer = `endsAt - serverTime` advanced by `performance.now()` (wall-clock changes cannot extend it). Lobby navigates both members to the room when the server reports `active`. Mic denial, device list/change, mute, reconnecting banner, opponent-drop banner, end-confirmation, terminal states and evaluation status are wired.
- **Transcript:** the live room embeds Member 4's `LiveTranscript` panel (`transcript.segment` events + snapshot reconciliation). M2's earlier `transcript.revision` proposal was dropped after Member 4's implementation landed.
- **Latency probe:** open the room with `?stats=1` to sample receiver-side WebRTC stats every second (RTT, jitter-buffer delay, loss, ICE candidate type), see p50/p95 and download JSON. One-way = RTT/2 + jitter buffer + 30 ms: an estimate, not mouth-to-ear.
- `infra/livekit/livekit.production.example.yaml`: remote ICE + TURN template.

## 6. Still open (cannot be closed from code)

- **L1–L10 and the p95 <400 ms measurement** need two real networks, a public LiveKit host and TURN-TLS from M5. Run them with `?stats=1`, attach the JSON and fill in section 4.
- **M4 live checks:** real WhisperLiveKit attribution on two tracks and DeepSeek evaluation are Member 4's acceptance gates (see MEMBER-4 reports).
- **Auth:** the room page uses the existing bearer session (`useAuthSession`); registration/login is M1's.
- Unverified against a real LiveKit/Postgres/browser: everything above is unit/mocked-tested only.

## 7. Evidence run, 11 December 2026

Environment: Linux sandbox, Node 22, PostgreSQL 16 from system packages, **LiveKit replaced by an in-memory fake**. All 12 migration SQL files were applied with `psql` and Prisma ran with the `pg` driver adapter because the engine download was blocked. This does **not** verify `npm run db:deploy`, the native Prisma engine, Docker images or the SFU.

Passed over real HTTP and WebSocket:

- Registration stores an Argon2id hash.
- Three concurrent joins: exactly one admitted, two participants stored.
- Start refused before readiness; create, join, ready, preflight and start succeed.
- Event socket delivers the active server state.
- Members get a microphone-only publish grant; an outsider gets 404.
- Leaving and rejoining inside the grace keeps the debate and its deadline.
- Six concurrent finish calls: one end instant, one terminal session, media room deleted, no new grant.
- Expired grace ends `disconnect`; expired timer ends `timer`; lasting LiveKit failure ends `service_failure`.
- A new API instance reads the live session from the database.

Still needed for acceptance: `docker compose up` on a clean checkout, then L1 to L10 with two browsers and the latency measurement.

