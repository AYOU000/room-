#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT/backend"
: "${DATABASE_URL:?DATABASE_URL is required}"
: "${LIVEKIT_PUBLIC_URL:?LIVEKIT_PUBLIC_URL is required}"
: "${LIVEKIT_API_KEY:?LIVEKIT_API_KEY is required}"
: "${LIVEKIT_API_SECRET:?LIVEKIT_API_SECRET is required}"
: "${AUTH_JWT_SECRET:?AUTH_JWT_SECRET is required}"
export ALLOWED_ORIGINS="${ALLOWED_ORIGINS:-${RENDER_EXTERNAL_URL:?RENDER_EXTERNAL_URL is required}}"
export PORT="${PORT:-8080}"
if [[ "$PORT" != 8080 ]]; then
  echo 'Set PORT=8080 for this Render Docker image.' >&2
  exit 1
fi
export NODE_ENV=production TRUSTED_PROXY_IPS=127.0.0.1 ENABLE_DEV_MEDIA_TOKENS=false
export WHISPERLIVEKIT_URL= EVALUATION_APPROVED=false EVIDENCE_MODE=disabled EVIDENCE_LIVE_APPROVED=false
if [[ "${ROOM_GROQ_ENABLED:-false}" == true ]]; then
  : "${GROQ_API_KEY:?GROQ_API_KEY is required to enable cloud speech and scoring}"
  export CONSENT_VERSION=privacy-groq-v1 EVALUATION_CONSENT_VERSION=privacy-groq-v1
  export EVALUATION_APPROVED=true EVALUATION_PROVIDER=groq EVALUATION_MODEL=openai/gpt-oss-120b
  if [[ "${ROOM_DEEPSEEK_EVIDENCE_ENABLED:-false}" == true ]]; then
    : "${EVIDENCE_API_KEY:?EVIDENCE_API_KEY is required for public fact checking}"
    export CONSENT_VERSION=privacy-groq-evidence-v1 EVALUATION_CONSENT_VERSION=privacy-groq-evidence-v1
  fi
fi
export LIVEKIT_INTERNAL_URL="${LIVEKIT_INTERNAL_URL:-${LIVEKIT_PUBLIC_URL/wss:/https:}}"
# Only the existing migration runner receives the temporary direct-owner credential.
if [[ -n "${MIGRATION_DATABASE_URL:-}" ]]; then
  DATABASE_URL="$MIGRATION_DATABASE_URL" npm run db:deploy
fi
unset MIGRATION_DATABASE_URL
if [[ "${ROOM_DEEPSEEK_EVIDENCE_ENABLED:-false}" == true && "${ROOM_DEEPSEEK_EVIDENCE_SMOKE:-false}" == true ]]; then
  node scripts/deepseek-public-smoke.cjs
fi
if [[ "${ROOM_GROQ_ENABLED:-false}" == true && "${ROOM_GROQ_SMOKE:-false}" == true ]]; then
  node scripts/groq-deploy-smoke.cjs
fi
api_pid='' nginx_pid=''
cleanup() {
  trap - EXIT
  if [[ -n "$api_pid" ]]; then kill -TERM "$api_pid" 2>/dev/null || true; fi
  if [[ -n "$nginx_pid" ]]; then kill -QUIT "$nginx_pid" 2>/dev/null || true; fi
  wait "$api_pid" "$nginx_pid" 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 143' TERM
trap 'exit 130' INT
PORT=4000 node dist/index.js &
api_pid=$!
# Nginx receives no application credentials.
env -u DATABASE_URL -u LIVEKIT_API_SECRET -u LIVEKIT_API_KEY -u AUTH_JWT_SECRET -u EVALUATION_API_KEY -u EVIDENCE_API_KEY -u GROQ_API_KEY nginx -e stderr -c "$ROOT/render-nginx.conf" -g 'daemon off;' &
nginx_pid=$!
set +e
wait -n "$api_pid" "$nginx_pid"
status=$?
set -e
exit "$status"
