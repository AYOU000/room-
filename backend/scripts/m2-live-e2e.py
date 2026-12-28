#!/usr/bin/env python3
"""M2-W5 / M2-W6 live acceptance harness: two real Chrome contexts, a real LiveKit SFU and the real API.

Synthetic accounts and synthetic (Chrome fake-device) audio only. Prints one PASS/FAIL line per check and a JSON
evidence file. Run it against an already started stack (API + LiveKit + PostgreSQL):

  API_BASE=http://127.0.0.1:4000 ORIGIN=http://localhost:8080 \
  LIVEKIT_CLIENT_JS=frontend/node_modules/livekit-client/dist/livekit-client.esm.mjs \
  CHROME=/usr/bin/google-chrome python3 backend/scripts/m2-live-e2e.py [scenario ...]

Scenarios: audio, grace_return, grace_expiry, timer, turn, latency, outage (default: audio, grace_return,
grace_expiry, timer). `turn` and `latency` need the settings described in their functions. `outage` stops the media
server through STOP_LIVEKIT_CMD and therefore only runs when named. Use a HARD kill, e.g.
STOP_LIVEKIT_CMD="pkill -9 -f 'livekit-server --config'": a plain SIGTERM makes LiveKit wait for connected participants
and keep serving, which is not an outage.

Limits (stated honestly in the evidence): both browsers share one host and loopback, so ICE is `host` and nothing
here proves a cross-network call, TURN, packet loss or one-way latency. Run the same checks from two networks for L1/L2.
"""
import http.server, json, os, secrets, shlex, subprocess, sys, threading, time, urllib.request, urllib.error
from playwright.sync_api import sync_playwright

API = os.environ.get("API_BASE", "http://127.0.0.1:4000")
ORIGIN = os.environ.get("ORIGIN", "http://localhost:8080")
LK_JS = os.environ.get("LIVEKIT_CLIENT_JS", "frontend/node_modules/livekit-client/dist/livekit-client.esm.mjs")
CHROME = os.environ.get("CHROME", "/usr/bin/google-chrome")
OUT = os.environ.get("EVIDENCE_OUT", "m2-live-evidence.json")
CONSENT = os.environ.get("CONSENT_VERSION", "privacy-v1")
PAGE_PORT = int(os.environ.get("PAGE_PORT", "8080"))
EXTRA_CHROME_ARGS = shlex.split(os.environ.get("CHROME_ARGS", ""))
LATENCY_SECONDS = int(os.environ.get("LATENCY_SECONDS", "300"))
UI_BASE = os.environ.get("UI_BASE", "http://localhost:8080")  # the built frontend with /api proxied to the API
RUN = secrets.token_hex(4)
PASSWORD = f"Synthetic-Pass-{RUN}-9"
results, failed = [], 0
EMAIL = {}


def check(name, ok, expected="", observed=""):
    global failed
    failed += 0 if ok else 1
    results.append({"check": name, "pass": bool(ok), "expected": str(expected), "observed": str(observed)})
    print(("PASS" if ok else "FAIL") + f": {name}" + ("" if ok else f" (expected {expected}; observed {observed})"), flush=True)


def call(path, method="GET", body=None, token=None):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(API + path, data=data, method=method, headers={
        "Origin": ORIGIN, **({"Content-Type": "application/json"} if data is not None else {}),
        **({"Authorization": f"Bearer {token}"} if token else {})})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            raw = r.read()
            return r.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, None


def register(name):
    status, body = call("/api/auth/register", "POST", {"email": f"{name}-{RUN}@m2.test", "displayName": name, "password": PASSWORD})
    assert status == 201, (status, body)
    EMAIL[body["user"]["id"]] = f"{name}-{RUN}@m2.test"
    return body["accessToken"], body["user"]["id"]


def snapshot(room_id, token):
    status, body = call(f"/api/rooms/{room_id}", token=token)
    return body if status == 200 else {"_status": status}


def wait_for(fn, timeout, step=0.5):
    end = time.time() + timeout
    while time.time() < end:
        value = fn()
        if value:
            return value
        time.sleep(step)
    return None


PAGE = """<!doctype html><meta charset=utf8><script type=module>
import { Room, RoomEvent, Track } from '/livekit-client.mjs';
window.lk = { room: null, log: [], reason: null };
window.join = async (url, token, publish, relay) => {
  const room = new Room(); window.lk.room = room;
  room.on(RoomEvent.Disconnected, r => { window.lk.reason = String(r); window.lk.log.push('disconnected:' + r); });
  room.on(RoomEvent.TrackSubscribed, t => { if (t.kind === 'audio') { const el = t.attach(); document.body.appendChild(el); } });
  // During ASR preparation /start waits for both microphone streams before
  // granting subscription. Publish on permission change, just like ROOM's UI.
  if (!publish) {
    let publishing = false;
    room.on(RoomEvent.ParticipantPermissionsChanged, async (_, participant) => {
      if (participant !== room.localParticipant) return;
      const permissions = participant.permissions;
      if (permissions?.canSubscribe) {
        room.remoteParticipants.forEach(peer => peer.audioTrackPublications.forEach(pub => {
          if (pub.source === Track.Source.Microphone) pub.setSubscribed(true);
        }));
      }
      if (!permissions?.canPublish || publishing || participant.audioTrackPublications.size) return;
      publishing = true;
      try { await participant.setMicrophoneEnabled(true); }
      catch { window.lk.reason = 'publish_failed'; }
      finally { publishing = false; }
    });
  }
  await room.connect(url, token, relay ? { rtcConfig: { iceTransportPolicy: 'relay' } } : undefined);
  if (publish) await room.localParticipant.setMicrophoneEnabled(true);
  return room.localParticipant.identity;
};
window.state = () => ({ connected: window.lk.room && window.lk.room.state === 'connected', reason: window.lk.reason });
window.rx = async () => {
  const room = window.lk.room; let bytes = 0, packets = 0, level = 0;
  if (!room) return { bytes, packets, level };
  for (const p of room.remoteParticipants.values()) for (const pub of p.audioTrackPublications.values()) {
    const t = pub.track; if (!t) continue; const s = await t.getReceiverStats();
    if (s) { bytes += s.bytesReceived || 0; packets += s.packetsReceived || 0; level = Math.max(level, s.audioLevel || 0); }
  }
  return { bytes, packets, level };
};
window.tryCamera = async () => { try { await window.lk.room.localParticipant.setCameraEnabled(true); return { published: window.lk.room.localParticipant.videoTrackPublications.size > 0 }; } catch (e) { return { error: String(e) }; } };
window.ice = async () => {
  const out = {};
  for (const [name, t] of [['publisher', window.lk.room.engine.pcManager.publisher], ['subscriber', window.lk.room.engine.pcManager.subscriber]]) {
    if (!t) continue; const stats = await t.getStats(); const byId = {}; let pair = null;
    stats.forEach(r => { byId[r.id] = r; });
    stats.forEach(r => { if (r.type === 'transport' && r.selectedCandidatePairId) pair = byId[r.selectedCandidatePairId]; });
    if (!pair) stats.forEach(r => { if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') pair = r; });
    const l = pair && byId[pair.localCandidateId], m = pair && byId[pair.remoteCandidateId];
    out[name] = { local: l && { type: l.candidateType, protocol: l.protocol, relayProtocol: l.relayProtocol }, remote: m && { type: m.candidateType, protocol: m.protocol }, rtt: pair && pair.currentRoundTripTime };
  }
  return out;
};
window.sample = async () => {
  const out = { rtt: [], jbDelay: 0, jbEmitted: 0, lost: 0, received: 0 };
  for (const t of [window.lk.room.engine.pcManager.publisher, window.lk.room.engine.pcManager.subscriber]) {
    if (!t) continue; const stats = await t.getStats();
    stats.forEach(r => {
      if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded' && r.currentRoundTripTime != null) out.rtt.push(r.currentRoundTripTime);
      if (r.type === 'inbound-rtp' && r.kind === 'audio') { out.jbDelay += r.jitterBufferDelay || 0; out.jbEmitted += r.jitterBufferEmittedCount || 0; out.lost += r.packetsLost || 0; out.received += r.packetsReceived || 0; }
    });
  }
  return out;
};
window.tx = () => window.lk.room ? window.lk.room.localParticipant.audioTrackPublications.size : 0;
window.leave = async () => { if (window.lk.room) await window.lk.room.disconnect(); };
document.title = 'ready';
</script>"""


class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith("/livekit-client.mjs"):
            body, kind = open(LK_JS, "rb").read(), "text/javascript"
        else:
            body, kind = PAGE.encode(), "text/html"
        self.send_response(200); self.send_header("Content-Type", kind); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)

    def log_message(self, *a):
        pass


def serve():
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", PAGE_PORT), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def new_page(browser):
    ctx = browser.new_context(permissions=["microphone"])
    page = ctx.new_page(); page.goto(f"http://localhost:{PAGE_PORT}/"); page.wait_for_function("document.title==='ready'")
    return ctx, page


def setup_room(name, duration=120):
    """Two accounts, a room, both ready. Returns dict with tokens/ids; the debate is not started."""
    a_tok, a_id = register(name + "a"); b_tok, b_id = register(name + "b")
    s, room = call("/api/rooms", "POST", {"title": f"M2 live {name} {RUN}", "durationSeconds": duration}, a_tok)
    assert s == 201, (s, room)
    s, joined = call("/api/rooms/join", "POST", {"inviteCode": room["inviteCode"]}, b_tok); assert s == 200, (s, joined)
    for t in (a_tok, b_tok):
        s, _ = call(f"/api/rooms/{room['room']['id']}/ready", "POST", {"consentVersion": CONSENT, "ready": True}, t); assert s == 200
    return dict(a=a_tok, b=b_tok, a_id=a_id, b_id=b_id, room=room["room"]["id"], session=room["session"]["id"])


def connect_preflight(g, page, who, relay=False):
    s, tok = call(f"/api/sessions/{g['session']}/media-token", "POST", {}, g[who])
    assert s == 200 and tok["grantMode"] == "preflight", "missing preflight grant"
    page.evaluate("([u,t,r])=>join(u,t,false,r)", [tok["serverUrl"], tok["token"], relay])
    s, _ = call(f"/api/sessions/{g['session']}/audio-preflight", "POST", {"microphoneReady": True}, g[who])
    return s, tok


def start_active(g, pa, pb, relay_b=False):
    """Keep the prepared tracks connected through the server's ASR start barrier."""
    for page, who in ((pa, "a"), (pb, "b")):
        status, _ = connect_preflight(g, page, who, relay_b and who == "b")
        assert status == 204, f"preflight returned {status}"
    s, started = call(f"/api/rooms/{g['room']}/start", "POST", {}, g["a"])
    if s != 200:
        return s, started
    for page, who in ((pa, "a"), (pb, "b")):
        status, grant = call(f"/api/sessions/{g['session']}/media-token", "POST", {}, g[who])
        assert status == 200 and grant["grantMode"] == "active", "missing active grant"
        page.wait_for_function("tx() === 1 && window.lk.room.localParticipant.permissions?.canSubscribe", timeout=15000)
    return 200, started


def rx_grows(page, seconds=4):
    first = page.evaluate("rx()"); time.sleep(seconds); second = page.evaluate("rx()")
    return second["bytes"] - first["bytes"], second["packets"] - first["packets"], second["level"]


def scenario_audio(browser):
    g = setup_room("audio")
    (ca, pa), (cb, pb) = new_page(browser), new_page(browser)
    s, started = start_active(g, pa, pb)
    check("start succeeds once both browsers are connected and preflighted (real LiveKit)", s == 200, 200, s)
    if s != 200:
        ca.close(); cb.close()
        return
    check("both humans publish microphone only", pa.evaluate("tx()") == 1 and pb.evaluate("tx()") == 1, "1 audio publication each", f"{pa.evaluate('tx()')},{pb.evaluate('tx()')}")
    time.sleep(3)
    for label, page in (("A hears B", pa), ("B hears A", pb)):
        dbytes, dpk, level = rx_grows(page)
        check(f"{label}: audio bytes keep arriving", dbytes > 1000, ">1000 bytes received in 4 s", f"{dbytes} bytes in 4 s")
    cam = pa.evaluate("tryCamera()")
    check("camera publish with a human grant is rejected by the SFU", not cam.get("published"), "not published", json.dumps(cam)[:160])
    # duration the server reports, independent of any browser clock
    snap = snapshot(g["room"], g["a"]); sess = snap["session"]
    dur = (time.mktime(time.strptime(sess["endsAt"][:19], "%Y-%m-%dT%H:%M:%S")) - time.mktime(time.strptime(sess["startedAt"][:19], "%Y-%m-%dT%H:%M:%S")))
    check("server-set duration equals the configured duration", abs(dur - 120) <= 1, "120 s", f"{dur} s")
    # non-member
    c_tok, _ = register("outsider")
    s, _ = call(f"/api/sessions/{g['session']}/media-token", "POST", {}, c_tok)
    check("nonmember media token request is refused", s in (403, 404), "403/404", s)
    s, _ = call(f"/api/rooms/{g['room']}", token=c_tok)
    check("nonmember room read is refused", s in (403, 404), "403/404", s)
    # finish twice from both members at once
    results_ = []
    ts = [threading.Thread(target=lambda t=t: results_.append(call(f"/api/sessions/{g['session']}/finish", "POST", {}, t)[0])) for t in (g["a"], g["b"], g["a"], g["b"], g["a"], g["b"])]
    [t.start() for t in ts]; [t.join() for t in ts]
    check("six concurrent finish calls all succeed", len(results_) == 6 and all(r == 200 for r in results_), "200 x6", results_)
    ended = wait_for(lambda: (lambda x: x if x["session"]["state"] in ("ended", "finishing") and x["session"]["endReason"] else None)(snapshot(g["room"], g["a"])), 15)
    check("one terminal session with reason user_end", bool(ended) and ended["session"]["endReason"] == "user_end", "user_end", ended and ended["session"]["endReason"])
    gone = wait_for(lambda: not pa.evaluate("state()")["connected"] and not pb.evaluate("state()")["connected"], 20)
    check("media is closed for both humans after finish", bool(gone), "both disconnected", f"{pa.evaluate('state()')},{pb.evaluate('state()')}")
    s, tok = call(f"/api/sessions/{g['session']}/media-token", "POST", {}, g["a"])
    check("no new media grant after finish", s in (409, 404), "409/404", s)
    ca.close(); cb.close()


def scenario_grace_return(browser):
    g = setup_room("grace")
    (ca, pa), (cb, pb) = new_page(browser), new_page(browser)
    s, _ = start_active(g, pa, pb); assert s == 200, s
    before = snapshot(g["room"], g["a"])["session"]
    pb.evaluate("leave()"); t0 = time.time(); time.sleep(12)
    mid = snapshot(g["room"], g["a"])["session"]
    check("B offline 12 s: debate still active, timer not paused", mid["state"] == "active" and mid["endsAt"] == before["endsAt"], "active, endsAt unchanged", f"{mid['state']} {mid['endsAt']}")
    s, tok = call(f"/api/sessions/{g['session']}/media-token", "POST", {}, g["b"]); assert s == 200, s
    pb.evaluate("([u,t,r])=>join(u,t,true,r)", [tok["serverUrl"], tok["token"], False])
    time.sleep(5)
    after = snapshot(g["room"], g["a"])
    check("B returns inside the 60 s grace: debate continues, deadline unchanged", after["session"]["state"] == "active" and after["session"]["endsAt"] == before["endsAt"], "active, same endsAt", f"{after['session']['state']} {after['session']['endsAt']}")
    check("B shows connected again", any(p["participantId"] == g["b_id"] and p["connection"] == "connected" for p in after["participants"]), "connected", after["participants"])
    dbytes, dpk, _ = rx_grows(pa, 4)
    check("audio from B reaches A again after the return", dbytes > 1000, ">1000 bytes", dbytes)
    call(f"/api/sessions/{g['session']}/finish", "POST", {}, g["a"]); ca.close(); cb.close()


def scenario_grace_expiry(browser):
    g = setup_room("expiry")
    (ca, pa), (cb, pb) = new_page(browser), new_page(browser)
    s, _ = start_active(g, pa, pb); assert s == 200, s
    pb.evaluate("leave()"); t0 = time.time()
    snap = wait_for(lambda: (lambda x: x if x["session"]["endReason"] else None)(snapshot(g["room"], g["a"])), 100, 1)
    took = time.time() - t0
    check("grace expires after about 60 s and ends the debate as disconnect", bool(snap) and snap["session"]["endReason"] == "disconnect" and 55 <= took <= 80, "disconnect after 55-80 s", f"{snap and snap['session']['endReason']} after {took:.0f} s")
    check("A's media is closed after the disconnect end", bool(wait_for(lambda: not pa.evaluate("state()")["connected"], 20)), "A disconnected", pa.evaluate("state()"))
    s, tok = call(f"/api/sessions/{g['session']}/media-token", "POST", {}, g["b"])
    check("late return cannot reopen the debate or get a grant", s in (409, 404), "409/404", s)
    ca.close(); cb.close()


def scenario_timer(browser):
    g = setup_room("timer", 120)
    (ca, pa), (cb, pb) = new_page(browser), new_page(browser)
    s, started = start_active(g, pa, pb); assert s == 200, s
    t0 = time.time()
    snap = wait_for(lambda: (lambda x: x if x["session"]["endReason"] else None)(snapshot(g["room"], g["a"])), 150, 1)
    took = time.time() - t0
    check("timer ends the debate at the server deadline (120 s)", bool(snap) and snap["session"]["endReason"] == "timer" and 110 <= took <= 130, "timer after 110-130 s", f"{snap and snap['session']['endReason']} after {took:.0f} s")
    check("media closed for both after the timer end", bool(wait_for(lambda: not pa.evaluate("state()")["connected"] and not pb.evaluate("state()")["connected"], 20)), "both disconnected", "")
    ca.close(); cb.close()


def pct(values, q):
    values = sorted(values)
    return values[min(len(values) - 1, int(round(q / 100 * (len(values) - 1))))] if values else None


def scenario_turn(browser):
    """Browser B is limited to relay candidates and the SFU offers only TURN over TLS (no TURN/UDP configured), which
    is what a UDP-blocked network sees. Needs LiveKit `turn.enabled` with tls_port, a certificate Chrome accepts
    (CHROME_ARGS with --ignore-certificate-errors-spki-list and a --host-resolver-rules mapping of the TURN domain)."""
    g = setup_room("turn")
    (ca, pa), (cb, pb) = new_page(browser), new_page(browser)
    s, _ = start_active(g, pa, pb, relay_b=True)
    check("start succeeds with B relay-only", s == 200, 200, s)
    time.sleep(4)
    ice_b, ice_a = pb.evaluate("ice()"), pa.evaluate("ice()")
    local = [v["local"] for v in ice_b.values() if v.get("local")]
    check("B's selected candidate is a relay allocated over TLS", bool(local) and all(c["type"] == "relay" and c.get("relayProtocol") == "tls" for c in local), "relay/tls", json.dumps(ice_b)[:300])
    check("A (unrestricted) is not forced onto a relay", any(v.get("local") and v["local"]["type"] != "relay" for v in ice_a.values()), "host/srflx", json.dumps(ice_a)[:300])
    for label, page in (("A hears B over the relay", pa), ("B hears A over the relay", pb)):
        dbytes, _, _ = rx_grows(page)
        check(label, dbytes > 1000, ">1000 bytes in 4 s", f"{dbytes} bytes in 4 s")
    call(f"/api/sessions/{g['session']}/finish", "POST", {}, g["a"]); ca.close(); cb.close()


def scenario_latency(browser):
    """Samples ICE RTT, jitter-buffer delay and loss once a second for LATENCY_SECONDS (default 300) while audio flows.
    one-way estimate = RTT(sender<->SFU)/2 + RTT(SFU<->receiver)/2 + receiver jitter-buffer delay + 30 ms capture/playout.
    Apply loss or delay outside this script (e.g. iptables statistic, tc netem) and record the conditions."""
    g = setup_room("latency", 1800)
    (ca, pa), (cb, pb) = new_page(browser), new_page(browser)
    s, _ = start_active(g, pa, pb); assert s == 200, s
    time.sleep(3)
    prev = {"a": pa.evaluate("sample()"), "b": pb.evaluate("sample()")}
    est, rtts, jbs, lost, recv = [], {"a": [], "b": []}, [], 0, 0
    t_end = time.time() + LATENCY_SECONDS
    while time.time() < t_end:
        time.sleep(1)
        cur = {"a": pa.evaluate("sample()"), "b": pb.evaluate("sample()")}
        rtt = {k: (sum(cur[k]["rtt"]) / len(cur[k]["rtt"]) * 1000 if cur[k]["rtt"] else None) for k in cur}
        for k in cur:
            if rtt[k] is not None:
                rtts[k].append(rtt[k])
        for k, other in (("a", "b"), ("b", "a")):  # receiver k hears sender other
            de = cur[k]["jbEmitted"] - prev[k]["jbEmitted"]
            if de > 0 and rtt["a"] is not None and rtt["b"] is not None:
                jb = (cur[k]["jbDelay"] - prev[k]["jbDelay"]) / de * 1000
                jbs.append(jb); est.append(rtt["a"] / 2 + rtt["b"] / 2 + jb + 30)
            lost += cur[k]["lost"] - prev[k]["lost"]; recv += cur[k]["received"] - prev[k]["received"]
        prev = cur
    loss = 100 * lost / max(1, lost + recv)
    summary = {"seconds": LATENCY_SECONDS, "samples": len(est), "rtt_ms_p50_p95": {k: [pct(v, 50), pct(v, 95)] for k, v in rtts.items()},
               "jitter_buffer_ms_p50_p95": [pct(jbs, 50), pct(jbs, 95)], "one_way_ms_p50_p95_max": [pct(est, 50), pct(est, 95), max(est) if est else None], "loss_percent": loss}
    check("latency measured for the full window", len(est) >= LATENCY_SECONDS * 0.9, f">={int(LATENCY_SECONDS*0.9)} samples", len(est))
    check("estimated one-way audio delay p95 < 400 ms (target applies at RTT <= 100 ms and loss < 1 %)", bool(est) and pct(est, 95) < 400, "<400 ms", json.dumps(summary))
    results.append({"check": "latency summary (data)", "pass": True, "expected": "", "observed": json.dumps(summary)})
    print("LATENCY", json.dumps(summary), flush=True)
    call(f"/api/sessions/{g['session']}/finish", "POST", {}, g["a"]); ca.close(); cb.close()


# ---- Real UI scenarios (need the built frontend at UI_BASE, proxying /api and /api/events to the API) ------------

CAPTURE_STREAMS = """(() => { const o = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); window.__streams = [];
  navigator.mediaDevices.getUserMedia = async c => { const s = await o(c); window.__streams.push(s); return s; }; })();"""


def ui_login(page, user_id):
    page.goto(UI_BASE + "/login")
    page.get_by_label("Email address").fill(EMAIL[user_id]); page.get_by_label("Password", exact=True).fill(PASSWORD)
    page.get_by_role("button", name="Sign in", exact=True).click()
    page.wait_for_function("() => !location.pathname.startsWith('/login')", timeout=15000)


def ui_ready(page, room_id):
    page.goto(f"{UI_BASE}/lobby?room={room_id}")
    page.get_by_label("I have reviewed").check(); page.get_by_role("button", name="Ready", exact=True).click()
    page.get_by_role("button", name="Connect microphone").wait_for(timeout=15000)


def alert_text(page, timeout=15000):
    try:
        page.get_by_role("alert").first.wait_for(timeout=timeout)
        return " | ".join(page.get_by_role("alert").all_inner_texts())
    except Exception:
        return ""


def scenario_ui_mic(p):
    # L3: microphone permission denied (a browser with no auto-accept fake UI and no granted permission)
    denied = p.chromium.launch(executable_path=CHROME, headless=True, args=["--no-sandbox", "--use-fake-device-for-media-stream", *EXTRA_CHROME_ARGS])
    ctx = denied.new_context(permissions=[]); page = ctx.new_page()
    a_tok, a_id = register("uimica"); b_tok, b_id = register("uimicb")
    s, room = call("/api/rooms", "POST", {"title": f"UI mic denied {RUN}", "durationSeconds": 120}, a_tok); assert s == 201
    s, _ = call("/api/rooms/join", "POST", {"inviteCode": room["inviteCode"]}, b_tok); assert s == 200
    s, _ = call(f"/api/rooms/{room['room']['id']}/ready", "POST", {"consentVersion": CONSENT, "ready": True}, b_tok)
    ui_login(page, a_id); ui_ready(page, room["room"]["id"])
    page.get_by_role("button", name="Connect microphone").click()
    text = alert_text(page)
    check("L3 UI: denied microphone shows a clear message", "Microphone blocked" in text, "Microphone blocked. Allow microphone access...", text)
    s, body = call(f"/api/rooms/{room['room']['id']}/start", "POST", {}, a_tok)
    check("L3 API: start is refused while the creator's microphone was never confirmed", s == 409, "409 (AUDIO_NOT_CONNECTED/NOT_READY)", f"{s} {json.dumps(body)[:120]}")
    start_disabled = page.get_by_role("button", name="Start discussion").is_disabled() if page.get_by_role("button", name="Start discussion").count() else True
    check("L3 UI: Start discussion stays unavailable", start_disabled, "disabled or absent", start_disabled)
    ctx.close(); denied.close()
    # L4: microphone unplugged mid-session (device-ended event simulated on the live capture track; Chrome cannot unplug a fake device)
    ok = p.chromium.launch(executable_path=CHROME, headless=True, args=["--no-sandbox", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", *EXTRA_CHROME_ARGS])
    ctx = ok.new_context(permissions=["microphone"]); page = ctx.new_page(); page.add_init_script(CAPTURE_STREAMS)
    c_tok, c_id = register("uimicc")
    s, room = call("/api/rooms", "POST", {"title": f"UI mic unplug {RUN}", "durationSeconds": 120}, c_tok); assert s == 201
    ui_login(page, c_id); ui_ready(page, room["room"]["id"])
    page.get_by_role("button", name="Connect microphone").click()
    page.get_by_text("Microphone connected").wait_for(timeout=20000)
    check("L4 UI: microphone connects and is reported ready", True, "Microphone connected", "Microphone connected")
    page.evaluate("() => window.__streams.forEach(s => s.getAudioTracks().forEach(t => t.dispatchEvent(new Event('ended'))))")
    text = alert_text(page)
    check("L4 UI: unplugged microphone is reported", "Microphone disconnected" in text, "Microphone disconnected. Select a microphone and reconnect.", text)
    page.get_by_role("button", name="Connect microphone").click()
    recovered = False
    try:
        page.get_by_text("Microphone connected").wait_for(timeout=20000); recovered = True
    except Exception:
        pass
    check("L4 UI: reconnecting restores the microphone", recovered, "Microphone connected", recovered)
    ctx.close(); ok.close()


def scenario_ui_asr(p):
    # L8: no ASR adapter is running (WhisperLiveKit is not started): the debate must end with evaluation `unavailable`, shown in the UI
    browser = p.chromium.launch(executable_path=CHROME, headless=True, args=["--no-sandbox", "--disable-features=WebRtcHideLocalIpsWithMdns", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required", *EXTRA_CHROME_ARGS])
    g = setup_room("uiasr")
    ca, pa = browser.new_context(permissions=["microphone"]), None
    ui = ca.new_page(); cb, pb = new_page(browser)
    ui_login(ui, g["a_id"]); ui.goto(f"{UI_BASE}/lobby?room={g['room']}")
    ui.get_by_role("button", name="Connect microphone").click(); ui.get_by_text("Microphone connected").wait_for(timeout=20000)
    connect_preflight(g, pb, "b")
    start = ui.get_by_role("button", name="Start discussion")
    wait_for(lambda: start.is_enabled(), 20)
    start.click()
    ui.wait_for_url(f"**/room/{g['room']}", timeout=20000)
    s, tok = call(f"/api/sessions/{g['session']}/media-token", "POST", {}, g["b"]); pb.evaluate("leave()")
    pb.evaluate("([u,t])=>join(u,t,true,false)", [tok["serverUrl"], tok["token"]])
    ui.get_by_text("LIVE DEBATE").wait_for(timeout=20000)
    check("UI: the real room page goes live for the creator", True, "LIVE DEBATE", "LIVE DEBATE")
    time.sleep(5)
    call(f"/api/sessions/{g['session']}/finish", "POST", {}, g["b"])
    text = ""
    try:
        ui.get_by_text("Evaluation unavailable").first.wait_for(timeout=30000); text = ui.get_by_text("Evaluation unavailable").first.inner_text()
    except Exception:
        text = ui.inner_text("body")[:300]
    check("L8 UI: with no ASR adapter running, the room shows evaluation unavailable (never implied success)", "Evaluation unavailable" in text, "Evaluation unavailable...", text[:160])
    snap = snapshot(g["room"], g["a"])
    check("L8 API: evaluationStatus is unavailable", snap["session"]["evaluationStatus"] == "unavailable", "unavailable", snap["session"]["evaluationStatus"])
    ca.close(); cb.close(); browser.close()


def scenario_outage(browser):
    cmd = os.environ.get("STOP_LIVEKIT_CMD")
    if not cmd:
        print("SKIP: outage needs STOP_LIVEKIT_CMD"); return
    g = setup_room("outage")
    (ca, pa), (cb, pb) = new_page(browser), new_page(browser)
    s, _ = start_active(g, pa, pb); assert s == 200, s
    subprocess.run(cmd, shell=True, check=False); t0 = time.time()
    snap = wait_for(lambda: (lambda x: x if x["session"]["endReason"] else None)(snapshot(g["room"], g["a"])), 120, 1)
    check("LiveKit outage ends the debate as service_failure (terminal, not silent)", bool(snap) and snap["session"]["endReason"] == "service_failure", "service_failure", f"{snap and snap['session']['endReason']} after {time.time()-t0:.0f} s")
    ca.close(); cb.close()


SCENARIOS = dict(audio=scenario_audio, grace_return=scenario_grace_return, grace_expiry=scenario_grace_expiry, timer=scenario_timer, ui_mic=scenario_ui_mic, ui_asr=scenario_ui_asr, turn=scenario_turn, latency=scenario_latency, outage=scenario_outage)

if __name__ == "__main__":
    names = sys.argv[1:] or ["audio", "grace_return", "grace_expiry", "timer"]
    srv = serve()
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=CHROME, headless=True, args=[
            "--no-sandbox", "--disable-features=WebRtcHideLocalIpsWithMdns", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required", *EXTRA_CHROME_ARGS])
        info = {"chrome": browser.version, "api": API, "date": time.strftime("%Y-%m-%d %H:%M:%S %z"), "network": "single host, loopback (host ICE)"}
        for name in names:
            print(f"== {name}", flush=True)
            try:
                SCENARIOS[name](p if name.startswith('ui_') else browser)
            except Exception as exc:  # a crashed scenario is a failed scenario
                check(f"{name} ran to completion", False, "no exception", repr(exc)[:300])
        browser.close()
    json.dump({"environment": info, "results": results}, open(OUT, "w"), indent=2)
    print(f"{len(results) - failed}/{len(results)} checks passed; evidence in {OUT}")
    sys.exit(1 if failed else 0)
