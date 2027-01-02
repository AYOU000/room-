#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT
mkdir -p "$tmp/bin" "$tmp/backend"
export CALL_LOG="$tmp/calls"
for cmd in npm node nginx; do
  cat > "$tmp/bin/$cmd" <<'SH'
#!/usr/bin/env bash
set -eu
name="${0##*/}"
printf '%s|%s|%s|%s|%s|%s\n' "$name" "${DATABASE_URL:-}" "${MIGRATION_DATABASE_URL:-}" "${PORT:-}" "${ALLOWED_ORIGINS:-}" "${TRUSTED_PROXY_IPS:-}" >> "$CALL_LOG"
if [[ "$name" == npm ]]; then exit "${MIGRATION_EXIT:-0}"; fi
if [[ "$name" == node ]]; then sleep 0.2; exit 17; fi
sleep 5
SH
  chmod +x "$tmp/bin/$cmd"
done
export PATH="$tmp/bin:$PATH"
TEST_ONLY_SECRET="$(printf 'test-only-%032d' 0)"
export NODE_ENV=production DATABASE_URL='postgresql://runtime@localhost/test' LIVEKIT_PUBLIC_URL='wss://example.livekit.cloud' LIVEKIT_API_KEY='test-key' LIVEKIT_API_SECRET="$TEST_ONLY_SECRET" AUTH_JWT_SECRET="$TEST_ONLY_SECRET" PORT=8080
export MIGRATION_DATABASE_URL='postgresql://owner@localhost/test'
export RENDER_EXTERNAL_URL='https://room-demo.example.com'
cp "$ROOT/render-start.sh" "$tmp/render-start.sh"
: > "$CALL_LOG"
unset RENDER_EXTERNAL_URL ALLOWED_ORIGINS
if bash "$tmp/render-start.sh" >"$tmp/output" 2>&1; then echo 'Expected missing origin to fail'; exit 1; fi
test ! -s "$CALL_LOG"
export RENDER_EXTERNAL_URL='https://room-demo.example.com'
export MIGRATION_EXIT=23
if bash "$tmp/render-start.sh" >"$tmp/output" 2>&1; then echo 'Expected failed migration to fail'; exit 1; fi
grep -q '^npm|postgresql://owner@localhost/test|' "$CALL_LOG"
! grep -Eq '^(node|nginx)\|' "$CALL_LOG"
: > "$CALL_LOG"
unset MIGRATION_EXIT
set +e
bash "$tmp/render-start.sh" >"$tmp/output" 2>&1
rc=$?
set -e
test "$rc" -eq 17
grep -q '^npm|postgresql://owner@localhost/test|' "$CALL_LOG"
grep -q '^node|postgresql://runtime@localhost/test||4000|https://room-demo.example.com|127.0.0.1' "$CALL_LOG"
grep -q '^nginx|||8080|https://room-demo.example.com|127.0.0.1' "$CALL_LOG"
echo 'PASS: startup validation, migration failure and credentials isolation, and child exit propagation.'
