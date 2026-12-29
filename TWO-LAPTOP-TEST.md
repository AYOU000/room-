# ROOM private staging on a team laptop

## Start and keep the same installation

Use a private, stable IPv4 address on the host laptop. Connect the other laptop to the same trusted Wi-Fi or an authorized private VPN. Reserve the host address and limit incoming access to the two devices as described under **Limit network access** below. Use a dedicated directory on a local disk outside cloud synchronization. Keep the laptop awake and enable Docker startup at login. Do not forward any router ports.

The launcher requires Python 3.10 or later and Docker with Linux containers and Compose 2.24.4 or newer. It was designed for Linux. On Windows use Docker Desktop in Linux container mode and replace `python3` with `py -3` in the commands below. On a fresh machine enable Docker access for the user first. Avoid running the launcher as root. Use the laptop's actual Wi-Fi or VPN address, never the Docker bridge, a guest VM address or a public IP.

From the extracted staging bundle or a fresh checkout, run the following command. It prompts for the host address on first start. You can also pass the address after `start`.

```sh
python3 backend/scripts/staging.py start
```

The first run downloads the pinned model, installs a private Compose project with local credentials, runs migrations and checks service health, trusted HTTPS, the event WebSocket handshake and media Origin restrictions. Allow time for the model download, image builds and recognizer warmup. If you already have the approved model files, place them in `.local/parakeet` before first start. The checks fail on mismatches. The launcher refuses to replace the established address. It never changes the firewall or trusts certificates on your behalf.

Use the HTTPS address printed **after successful verification** on both devices. Transfer only the public `.local/laptops/room-lab.crt` to the second laptop. Compare its SHA-256 fingerprint with the host output and follow **Start and establish trust** below on both laptops. Use a dedicated browser profile. The address `127.0.0.1` is for single-host testing only.

```sh
python3 backend/scripts/staging.py verify
python3 backend/scripts/staging.py stop
python3 backend/scripts/staging.py start
```

Use `verify` to check the running installation. Use `stop` only when you intend to take it offline. Docker restarts the long-running services unless explicitly stopped. After an explicit stop, run `start` in the **same directory**. The project name in `.local/laptops/lab.env` selects the existing PostgreSQL and Caddy volumes. Keep that file private and intact. Do not remove the volumes. Recheck after a host reboot. Changing the host IP requires planning a new installation and certificate trust.

Use synthetic accounts and non-sensitive speech. The two participants must still verify physical microphone audio in both directions. Scoring and live evidence stay disabled.

## Manual setup and network reference

Use a dedicated Linux laptop running Docker Engine with Compose **2.24.4 or newer**, Git, Python 3, Bash, OpenSSL and curl. Reserve sufficient CPU, RAM and disk for two local English Parakeet workers. Both laptops need current browsers, headphones and microphones. Keep the existing demonstration host untouched. No public domain, paid AI, public port forwarding or external evidence calls are needed. Use synthetic accounts and non-sensitive test phrases.

## 1. Prepare laptop A

Connect both laptops to trusted Wi-Fi without guest/client isolation. Find A’s Wi-Fi IPv4 address with `ip -4 addr` and confirm B can reach it. Reserve that address for the rehearsal. The example uses A at 192.168.1.20 and B at 192.168.1.21. Substitute your actual addresses. The Docker subnet 172.30.63.0/24 must be unused. The private overlay requires the host address to belong to A.

Use a fresh directory. The helper generates a unique Compose project and local credentials under .local/laptops and refuses to overwrite them. Keep .local private. Run from the repository root.

```bash
git clone --single-branch -b member-5/security-devops-srs-v1.1 https://github.com/AYOU000/room-.git room-rehearsal
cd room-rehearsal
export ROOM_IP=192.168.1.20
python3 backend/scripts/laptop-lab.py prepare "$ROOM_IP"
python3 backend/scripts/laptop-lab.py check
```

Use the English CPU profile. The December 25 upstream package moved most of the encoder into a **separate weights file**. The installer checks the release archive before extraction and verifies every model file before use. It refuses to overwrite an existing installation. Allow about 1.2 GB of temporary space for model installation, plus space for Docker builds.

```bash
bash backend/scripts/install-parakeet.sh
python3 backend/scripts/parakeet_models.py
```

For offline import, pass a directory containing the original `sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8.tar.bz2` and `silero_vad.onnx` as the installer argument. Obtain both from [sherpa-onnx releases](https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models). If you already have the original verified five files, skip installation and run the verifier. The five-file and six-file manifests are distinct. Do not combine the two layouts, change pins to fit an unreviewed release, or send local credentials with the package. The hashes check integrity against the reviewed release, not publisher signatures. See [Linux rehearsal](LINUX-REHEARSAL.md) for the separate, synthetic capture test.

## 2. Limit network access before starting

On A, allow these inbound ports **only from B and A on the selected private interface**. B must permit outbound traffic and replies. Use the host or managed firewall that filters Docker-published ports. On Linux verify Docker forwarding rules as well as the host INPUT policy. A UFW rule alone may be bypassed by Docker. Check from another client that access is blocked. Do not open these ports on a router.

| Port on A | Use |
|---|---|
| TCP 18443 | Browser HTTPS, API and session WSS |
| TCP 19443 | LiveKit WSS signaling |
| UDP 17982 | LiveKit media |
| TCP 17981 | LiveKit media fallback |

Raw signaling 7880, HTTP 8080, API 4000, PostgreSQL 5432 and ASR 8000 stay unpublished. The helper verifies the rendered port list and disables external evaluation and evidence. The LiveKit advertised address and RTC port numbers must match the private interface. A firewall allowing HTTPS alone cannot carry audio.

## 3. Start and establish trust

```bash
python3 backend/scripts/laptop-lab.py up
python3 backend/scripts/laptop-lab.py status
python3 backend/scripts/laptop-lab.py certificate
openssl x509 -in .local/laptops/room-lab.crt -noout -fingerprint -sha256
curl --fail --cacert .local/laptops/room-lab.crt "https://$ROOM_IP:18443/health"
```

Wait for PostgreSQL, LiveKit, transcription, backend and frontend health, a successful one-shot migration and running TLS proxy. If the root certificate is still being created, retry the certificate command. Caddy issues an internal certificate for A’s IP. Transfer **only** room-lab.crt to B, compare its SHA-256 fingerprint in person on both computers and reject a mismatch. Never transfer the Caddy data volume, CA key, .env or LiveKit YAML.

On each laptop create a temporary Firefox profile using `about:profiles`. In that profile open Settings → Privacy & Security → Certificates → View Certificates → Authorities → Import, select room-lab.crt and trust it for websites. This private CA can authenticate other sites, so use the profile only for this test and remove it afterwards. In Chromium use a dedicated test OS account with the verified CA in its trusted root store. Remove the CA after the test. Do not bypass certificate warnings.

| Device | Same Wi-Fi example | Different networks example |
|---|---|---|
| Laptop A | https://192.168.1.20:18443 | https://100.88.0.10:18443 |
| Laptop B | https://192.168.1.20:18443 | https://100.88.0.10:18443 |

Both use A’s address. LiveKit connects automatically to `wss://<A-address>:19443`. Verify both HTTPS origins have trusted certificates. A 404 on the media root can still mean TLS succeeded. Use browser site settings to allow the microphone for the app origin and check OS microphone permission. If blocked, change the site permission, reload and reconnect. Keep camera and screen capture disabled.

## 4. Rehearse and record

1. Register distinct accounts, sign out and sign back in. A creates a room. Share the invite privately with B. B joins. Confirm exactly two members. A third account must not obtain a grant or private result.
2. Both review the notice, consent, select Ready and connect microphones. Start after both are connected. Speak alternately, then overlap briefly. Check both directions by ear, speaker attribution and timer agreement. Try microphone denial, recovery and reconnect in a separate trial.
3. Aim for at least 50 recognized final words each. Record browser versions, build ID, device/network type, ICE candidate type, RTT, loss, audio latency and time to final text. Avoid storing raw speech, grants, personal data or invite codes. Inspect the sanitized capture.finalized event for gaps, final counts, eligibility and freeze time.
4. End once. Confirm both clients stop audio, clear the transcript including other tabs, and show the same result. With scoring disabled expect unavailable and no invented score. Check both history views and outsider denial. Verify logout and stale cache cleanup on reload. A disabled provider alone cannot establish capture quality.
5. Stop only the isolated project with `python3 backend/scripts/laptop-lab.py down`. This preserves its named volumes. Remove temporary firewall exceptions and certificate trust on both machines. Do not run a global Docker cleanup.

## 5. Different networks

Use an existing authorized private VPN with peer-to-peer IP connectivity between laptops on separate connections, for example home Wi-Fi and a phone hotspot. No public listener is needed. Verify the route in both directions and restrict the VPN ACL and host firewall to the two devices and four ports above. Stop the first lab. Repeat the preparation in a second fresh clone with A’s VPN IP, for example `export ROOM_IP=100.88.0.10`. Use the new project’s CA on both devices. Repeat the test and record that traffic used the VPN. A VPN pass does not establish open-Internet NAT traversal or TURN.

If ICE fails, check advertised IP and port parity, VPN routing, Wi-Fi isolation, UDP and TCP fallback. A direct Internet test on restrictive networks needs an approved reachable media host and a tested TURN service with valid DNS and trusted TLS. The separate TURN example uses UDP 3478 and TCP 443 on a dedicated TURN address (container TCP 5349). Keep that work outside this private rehearsal. No public deployment is authorized.
