#!/usr/bin/env bash
# Synthetic accounts and deliberate throttling. Use a disposable stack only.
set -euo pipefail
cd "$(dirname "$0")/../.."
export INSPECT_CMD='set -eo pipefail
docker compose logs --no-color
docker compose exec -T postgres sh -c '\''exec pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"'\'''
node backend/scripts/attack-suite.mjs
