# M2 network, failure and acceptance evidence (M2-W4 to M2-W6)

Status: **automated and PostgreSQL checks pass; live LiveKit, cross-network, TURN, browser and latency runs NOT yet performed.** M2-W5 and M2-W6 are not accepted until section 4 is filled in with real observations.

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

## 4. Live runs, to fill in with M3/M5 (not done)

For each run record: date, build commit, host/region, browsers + versions, networks (e.g. campus Wi-Fi / 4G hotspot), ICE candidate type selected (`host`/`srflx`/`relay` from `chrome://webrtc-internals`), RTT, loss, jitter.

| # | Scenario | Expected | Observed |
|---|---|---|---|
| L1 | Two browsers, different networks, UDP open | audio both ways, `srflx` or `host` | |
| L2 | One side UDP-blocked | connects via `relay` (TURN-TLS) | |
| L3 | Deny mic permission | start blocked, clear message | |
| L4 | Unplug/switch mic mid-session | recover via device select | |
| L5 | Disable Wi-Fi 20 s | reconnect, timer unchanged | |
| L6 | Disable Wi-Fi 70 s | ends `disconnect` | |
| L7 | `docker stop livekit` mid-session | ends `service_failure` | |
| L8 | ASR adapter stopped | evaluation `unavailable` | |
| L9 | Copy media token to a third account/browser | removed / 404 | |
| L10 | Publish camera with human grant | rejected by SFU | |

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

