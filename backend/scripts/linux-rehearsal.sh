#!/usr/bin/env bash
# CI only. All published ports use loopback on one disposable Ubuntu runner.
set -euo pipefail
cd "$(dirname "$0")/../.."
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted ]]
[[ ! -e .env && ! -e .local ]]
python3 backend/scripts/laptop-lab.py prepare 127.0.0.1
python3 backend/scripts/laptop-lab.py check
bash backend/scripts/install-parakeet.sh
python3 backend/scripts/laptop-lab.py up
trap 'python3 backend/scripts/laptop-lab.py down' EXIT
python3 backend/scripts/laptop-lab.py status
python3 backend/scripts/laptop-lab.py certificate
ca="$PWD/.local/laptops/room-lab.crt"
curl --retry 5 --retry-all-errors --cacert "$ca" -fsS https://127.0.0.1:18443/health -o /dev/null
curl --retry 5 --retry-all-errors --cacert "$ca" -fsS https://127.0.0.1:19443/ -o /dev/null
# A WebSocket Upgrade uses HTTP/1.1. HTTP/2 clients can discard those headers.
python3 - "$ca" <<'CHECK'
import base64, http.client, secrets, ssl, sys
context = ssl.create_default_context(cafile=sys.argv[1])
for port, path, origin, expected in [
    (19443, '/rtc', 'https://untrusted.invalid', 403),
    (18443, '/api/events', 'https://127.0.0.1:18443', 101),
]:
    conn = http.client.HTTPSConnection('127.0.0.1', port, context=context, timeout=10)
    conn.request('GET', path, headers={
        'Connection': 'Upgrade', 'Upgrade': 'websocket', 'Origin': origin,
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': base64.b64encode(secrets.token_bytes(16)).decode(),
    })
    status = conn.getresponse().status
    conn.close()
    print(f'{path} WebSocket handshake returned HTTP {status}, expected {expected}')
    if status != expected:
        raise SystemExit(1)
CHECK
echo "Verified trusted HTTPS, event WSS and refusal of foreign media upgrades"
export COMPOSE_ENV_FILES=.local/laptops/lab.env
export COMPOSE_FILE=docker-compose.yml:infra/compose.laptops.yml:infra/compose.parakeet.yml
export COMPOSE_PROFILES=production,transcription
COMPOSE_PROJECT_NAME=$(sed -n 's/^COMPOSE_PROJECT_NAME=//p' .local/laptops/lab.env)
[[ $COMPOSE_PROJECT_NAME =~ ^room_lab_[a-f0-9]{10}$ ]]
export COMPOSE_PROJECT_NAME
before=$(date +%s)
db=$(docker compose exec -T postgres sh -c 'psql -At -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT floor(extract(epoch FROM clock_timestamp()))"')
after=$(date +%s)
(( before - 1 <= db && db <= after + 1 && after - before <= 2 ))
echo "Host and PostgreSQL clocks agree within sampling tolerance"
bash backend/scripts/test-backup-restore.sh
docker compose cp livekit:/livekit-server .local/livekit-server
chmod 700 .local/livekit-server
python3 backend/scripts/laptop-lab.py down
trap - EXIT
# Use a separate native SFU and recognizer so no service from the stack can affect the fixture.
python3 -m venv .local/venv
.local/venv/bin/pip install --disable-pip-version-check sherpa-onnx==2.0.4 websockets==17.4 numpy==2.5.5
# Preserve tracked Windows dependencies, even in this disposable runner.
mkdir .local/source
git archive HEAD -- backend infra ':!backend/node_modules' | tar -xf - -C .local/source
npm ci --prefix .local/source/backend --no-audit --no-fund
.local/livekit-server --version
.local/venv/bin/python .local/source/backend/scripts/linux-capture.py \
  --livekit "$PWD/.local/livekit-server" --models "$PWD/.local/parakeet"
