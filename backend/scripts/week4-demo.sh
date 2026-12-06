#!/usr/bin/env bash
# Run from a committed checkout. Use only this script's loopback database and synthetic fixture.
set -euo pipefail
cd "$(dirname "$0")/../.."
demo=$(mktemp -d)
container=
cleanup() {
  if [[ -n "$container" ]]; then docker rm -f "$container" >/dev/null; fi
  rm -rf "$demo"
}
trap cleanup EXIT
git archive HEAD -- backend ':!backend/node_modules' | tar -x -C "$demo"
cd "$demo/backend"
export POSTGRES_PASSWORD="$(openssl rand -hex 24)"
container=$(docker run -d --tmpfs /var/lib/postgresql/data -e POSTGRES_PASSWORD -e POSTGRES_DB=room_week4_test \
  -p 127.0.0.1::5432 postgres:16-alpine@sha256:f2f98726820d0342055351c6e9d36e705f5bfffb3dd53ff556325114b08afb6d)
export DATABASE_URL="postgresql://postgres:${POSTGRES_PASSWORD}@$(docker port "$container" 5432)/room_week4_test"
unset POSTGRES_PASSWORD
export EVALUATION_TEST_MARKER="$(openssl rand -hex 16)"
export EVALUATION_TEST_PROMPT_MARKER="$(openssl rand -hex 16)"
export NODE_ENV=test
npm ci --no-audit --no-fund
npm run db:generate
npm run db:deploy
npm run test:evaluation-db | tee "$demo/test.log"
docker exec "$container" pg_dump -U postgres room_week4_test > "$demo/dump.sql"
docker logs "$container" > "$demo/database.log" 2>&1
python3 - "$demo" <<'PY'
import os, sys
from pathlib import Path
root = Path(sys.argv[1])
markers = [os.environ[key].encode() for key in ('EVALUATION_TEST_MARKER', 'EVALUATION_TEST_PROMPT_MARKER')]
scanned = 0
for path in root.rglob('*'):
    if path.is_file() and 'node_modules' not in path.parts:
        raw = path.read_bytes()
        if any(marker in raw for marker in markers):
            sys.exit('FAIL: synthetic input found in ' + str(path.relative_to(root)))
        scanned += 1
print(f'PASS: no synthetic input markers in {scanned} fixture files, including the DB dump and captured logs.')
PY
echo 'Synthetic fixture: each speaker received 20 + 18 + 21 + 17 = 76. The API returned a tie.'
