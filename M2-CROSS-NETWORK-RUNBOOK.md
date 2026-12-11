# M2 cross-network runbook (closes M2-W5 / M2-W6 live gaps)

Goal: two people on two different networks complete one debate through the real UI, with one of them behind a network that blocks UDP, and the results are recorded. Everything below uses synthetic accounts. Record every run in `NETWORK-TESTS.md` section 4 and attach the evidence files to the Notion tasks.

## 0. What you need

- A public host (VPS) with a public IP and two DNS names: `app.<domain>` and `turn.<domain>` (the TURN name may point to the same host).
- Docker with access to Docker Hub on that host (this is also the clean `docker compose up` check).
- A certificate for both names (Let's Encrypt). Do not use self-signed certificates for the real run.
- Person A on network 1 (any normal network). Person B on network 2 that blocks UDP (campus or corporate Wi-Fi, or a hotspot whose firewall drops outbound UDP). Two Chrome profiles, one per person.

## 1. Clean `docker compose up` (M2-W6)

On the host, from a fresh `git clone` of the branch under test (do not reuse a working tree):

```
git clone https://github.com/AYOU000/room-.git && cd room-
python3 backend/scripts/configure-local.py      # creates .env and .local/livekit.yaml with generated secrets
```

Edit `.env`: `APP_DOMAIN`, `MEDIA_DOMAIN`, `ALLOWED_ORIGINS=https://app.<domain>`, `LIVEKIT_PUBLIC_URL=wss://<MEDIA_DOMAIN>`, `MEDIA_BIND_IP=0.0.0.0`.
Edit `.local/livekit.yaml` from `infra/livekit/livekit.production.example.yaml` (see section 2), then:

```
docker compose up -d --build
docker compose ps                      # every service healthy
docker compose logs --no-log-prefix migrate | tail -20
curl -fsS https://app.<domain>/health
```

Record: commit (`git rev-parse HEAD`), `docker compose ps` output, date, host/region. The transcription service may fail to start without its model; note that honestly, it does not block the audio checks.

## 2. LiveKit and firewall

`.local/livekit.yaml` must contain the media settings below (this is from the example file; keep your generated `keys:`):

```yaml
rtc:
  tcp_port: 7881
  udp_port: 7882
  use_external_ip: true
turn:
  enabled: true
  domain: turn.<domain>
  tls_port: 5349          # or 443 on a dedicated IP; see the note below
  udp_port: 3478
  cert_file: /certs/turn.crt
  key_file: /certs/turn.key
```

Open on the host firewall: 443/tcp, 80/tcp, 7881/tcp, 7882/udp, 3478/udp+tcp, 5349/tcp (or 443/tcp on the TURN IP). Never open 5432, 4000 or the ASR port.

Note from the single-host run: LiveKit advertised TURN/TLS on port 443 to the browser during my test, so networks that only allow 443 need TURN-TLS reachable on 443. Use a second public IP (or a dedicated host name) for TURN so Caddy keeps 443 for the web app.

Verify from outside before testing: `openssl s_client -connect turn.<domain>:5349 -servername turn.<domain>` shows your certificate.

## 3. Run (L1, L2, AT-03, AT-04)

Both people open `https://app.<domain>`, register, and:

1. A creates a room (duration 5 to 10 minutes), copies the invite code; B joins with it. Both tick consent and press Ready. Both press Connect microphone and allow the browser prompt.
2. A presses Start discussion. Both land on the live room. Open the room with `?stats=1` appended to the URL on both machines (it samples RTT, jitter-buffer delay, loss and the ICE candidate type every second).
3. Speak for at least 5 minutes, alternating. Confirm each side hears the other.
4. On both machines open `chrome://webrtc-internals`, find the active candidate pair, and screenshot it. Expected: A `host` or `srflx`; B (UDP blocked) `relay` with TLS. If B shows `srflx` the network did not block UDP, so the L2 result does not count.
5. In the `?stats=1` panel press the download button on both sides and keep the JSON files (name them `latency-A.json`, `latency-B.json`).
6. Record the networks: ISP or network name, public IP, measured RTT to the host (`ping`), whether UDP is blocked (test with `nc -u` or a STUN test page).

## 4. Failure runs (same debate or new ones)

| Run | How | Expected | Record |
| --- | --- | --- | --- |
| L5 | B turns Wi-Fi off for 20 s, then on | B reconnects, timer not paused, audio returns, session still `active` | screenshot of timer before and after |
| L6 | B turns Wi-Fi off and leaves it off for 70 s | session ends `disconnect` about 60 s after the drop; B cannot rejoin | final screen, `endReason` |
| L7 | On the host `docker stop room-livekit-1` (use the real container name) during a debate | session ends `service_failure` within seconds; both UIs show an end state | final screen, `docker compose logs backend` |
| L8 | `docker compose stop transcription` before starting | debate runs; result shows `Evaluation unavailable` | result page screenshot |
| L9 | Copy A's media token (from the browser network tab) into a third profile logged in as C | C is removed or refused; C cannot publish | note what happened |
| L10 | Not possible from the UI; covered by the harness `audio` scenario | n/a | n/a |
| L4 | B unplugs a USB headset mid-debate (or disables the microphone in OS settings) | `Microphone disconnected. Select a microphone and reconnect.`; reselecting restores audio | screenshot |
| L3 | A new profile with the microphone permission blocked for the site | `Microphone blocked.` message; Start is not possible | screenshot |

## 5. Latency with RTT up to 100 ms

The target applies at RTT up to 100 ms and loss under 1 %. If the real networks are faster, add delay on the host (all traffic to the host's media ports) and keep it for the 5-minute run:

```
sudo tc qdisc add dev eth0 root netem delay 50ms          # about 100 ms RTT
# run the 5-minute stats session, then:
sudo tc qdisc del dev eth0 root
```

For loss: `sudo tc qdisc add dev eth0 root netem delay 50ms loss 0.8%`. Report p50, p95 and max of the one-way estimate (RTT/2 per leg + jitter-buffer delay + 30 ms), plus the loss percentage and the conditions. If conditions exceed RTT 100 ms or loss 1 %, write "target not applicable", not "failed".

## 6. Evidence to collect and where it goes

- Commit hash and `docker compose ps` (section 1).
- `chrome://webrtc-internals` screenshots for A and B (candidate types).
- `latency-A.json`, `latency-B.json`, the networks table, and the p50/p95 numbers.
- A screen recording of the full debate from both sides, including finish and the result page.
- Results of the failure runs (section 4).
- Fill the L1 to L10 table in `NETWORK-TESTS.md` section 4 with real observations, with date, build, host, browsers and networks.

## 7. When M2-W5 and M2-W6 can be marked Done

W5 (deadline passed on 9 Dec): L1 and L2 pass on two real networks with B on `relay`/TLS; L3 to L9 recorded; latency table filled; TURN/firewall requirements already documented in `NETWORK-TESTS.md` section 1. Then set Status Done, check Completed, and put the evidence link in the Evidence field.

W6 (deadline 16 Dec): clean compose start recorded; AT-02 to AT-04 with the three-person admission race, unauthorized tokens, grace reconnect and repeated finish already repeatable with `backend/scripts/m2-live-e2e.py`, now also demonstrated on the release build; the closed-media check after finish; API/state/event docs (`ROOM-TIMER-MEDIA-CONTRACTS.md`) attached. Then set Done with the evidence link.

Do not mark either task Done on the strength of the single-host results alone.
