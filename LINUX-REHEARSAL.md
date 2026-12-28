# Independent Linux rehearsal

Run on a fresh Ubuntu 24.04 x86-64 machine with Docker Engine, Compose 2.24.4+, Bash, GNU tar, bzip2, curl, Node 22, Python 3.12 with venv, and FFmpeg with the flite filter. Reserve two CPU workers, enough RAM for two Parakeet copies and disk for the package, builds and runtime containers. Use synthetic inputs only. The reference host can stay running.

## Independent runner

The ROOM verification workflow runs a separate Ubuntu job on a Member 5 push marked `[linux-rehearsal]` or on manual dispatch once the workflow is on the default branch. It checks out the exact revision with read-only permission, imports pinned model files, starts the seven-service loopback profile with fresh credentials, waits for health and migration, tests trusted TLS and rejection of foreign media upgrades, compares the PostgreSQL clock with the host and restores a synthetic backup. The Compose services stop before native capture begins. The separate native phase uses the LiveKit binary from the pinned image and the same model files. A native pass does not prove browser media through the Compose stack.

Check **both** workflow jobs. A skipped rehearsal or passing integration job alone does not qualify capture. Record the run URL, SHA, service status and each aggregate output line. Never attach a complete Compose rendering, credentials, speech, transcript, CA private key, raw logs or database dump.

## Repeat on a team Linux host

Use a clean checkout of the commit under review. Avoid installing over the tracked Windows dependencies. These commands export that revision without local secrets or dependency trees. For an offline source handoff, transfer only the archive, its checksum and the two reviewed upstream model assets. Verify the checksum against an independently supplied digest before unpacking. Container and npm dependencies still require access to their registries or an approved cache.

```bash
set -euo pipefail
git rev-parse HEAD
git archive -o room-linux.tar HEAD -- backend frontend infra docker-compose.yml .env.example .dockerignore ':!backend/node_modules'
sha256sum room-linux.tar > room-linux.tar.sha256
sha256sum -c room-linux.tar.sha256
mkdir room-linux
tar -xf room-linux.tar -C room-linux
cd room-linux
bash backend/scripts/install-parakeet.sh
python3 backend/scripts/laptop-lab.py prepare 127.0.0.1
python3 backend/scripts/laptop-lab.py up
python3 backend/scripts/laptop-lab.py status
python3 backend/scripts/laptop-lab.py certificate
curl --fail --cacert .local/laptops/room-lab.crt https://127.0.0.1:18443/health
export COMPOSE_ENV_FILES=.local/laptops/lab.env
export COMPOSE_FILE=docker-compose.yml:infra/compose.laptops.yml:infra/compose.parakeet.yml
export COMPOSE_PROFILES=production,transcription
export COMPOSE_PROJECT_NAME=$(sed -n 's/^COMPOSE_PROJECT_NAME=//p' .local/laptops/lab.env)
[[ $COMPOSE_PROJECT_NAME =~ ^room_lab_[a-f0-9]{10}$ ]]
docker compose cp livekit:/livekit-server .local/livekit-server
chmod 700 .local/livekit-server
python3 backend/scripts/laptop-lab.py down
python3 -m venv .local/venv
.local/venv/bin/pip install sherpa-onnx==2.0.4 websockets==17.4 numpy==2.5.5
npm ci --prefix backend --no-audit --no-fund
.local/venv/bin/python backend/scripts/linux-capture.py --livekit .local/livekit-server
```

For an existing model package see [the laptop guide](TWO-LAPTOP-TEST.md). Loopback is for single-host tests only. The native harness creates random credentials and isolated LiveKit and Parakeet processes. Leave TCP 18726, 19880, 19881 and UDP 19882 free. Each pair tests simultaneous flite voices ending muted and a 185.48-second alternating sample with automatic disconnect. Two pairs run by default. These are the repository fixtures, not a reconstruction of any unpublished incident workload.

Each run requires two final tracks with at least 50 words each, a complete frozen eligible capture, no reasons, no pending jobs or transport timeouts and end-to-freeze within five seconds. A sampled wall-clock change exceeding one second relative to monotonic elapsed time fails the run. This measures local clock stability, not NTP synchronization or client timer skew. The freeze budget is separate from utterance-to-display latency. Failed captures stay ineligible. Keep failed runs in the record.

Still required for product acceptance are real microphone and browser testing across networks, permissions and ICE fallback, representative transcription quality, latency and capacity measurement, privacy review, and approved provider testing. No paid provider is part of this rehearsal.
