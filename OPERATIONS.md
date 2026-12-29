# Operations and incident runbook

Member 5 • SRS v1.1. See [current test results](SECURITY-TEST-REPORT.md) before deployment.

## Clean start

Requirements: Git, Docker Engine/Compose v2, Python 3. Runtime images pin Node 22, PostgreSQL 16, LiveKit and nginx. For native CI use Node ≥22.12 and <25, npm, Python, curl, tar, sha256sum and Git.

```bash
python3 backend/scripts/configure-local.py
docker compose up -d --build --wait --wait-timeout 180
python3 backend/scripts/compose-smoke.py
bash backend/scripts/test-backup-restore.sh
docker compose exec -T -e SMOKE_LIVEKIT_URL=http://livekit:7880 backend node scripts/media-service-smoke.cjs
python3 backend/scripts/privacy-log-smoke.py
```

The generator refuses existing configuration and creates random, ignored `.env` and `.local/livekit.yaml` with mode 0600; no secret is printed. The generated UID/GID matches the non-root LiveKit process. Keep the two signing credentials synchronized. Merge new template settings manually for an existing deployment. Use URL-encoded passwords in DATABASE_URL; generated passwords use URL-safe hex. Changing `.env` does not rotate an existing database password. Never delete a real data volume to repair configuration.

Service order: PostgreSQL healthy → one-shot Prisma migration successful → API healthy → static frontend/reverse proxy. API also waits for LiveKit health. Migrations use the administrative DB identity; application operations use a non-superuser/no-role-create/no-database-create identity. The bootstrap SQL grants present and future table/sequence privileges and runs once on a fresh volume. `/health` reports process liveness, not ASR/LLM product readiness.

Open `http://localhost:8080`. Use authenticated session media tokens. Leave ENABLE_DEV_MEDIA_TOKENS=false. The legacy endpoint returns 503 in the default configuration.

Core service state is persistent only in the approved PostgreSQL metadata volume. Stop with `docker compose down`; do not add `-v` for a real deployment. Use a dedicated test project for synthetic CI volumes.

### Failed database initialization

The generator makes the non-secret init script readable by the container service account. Keep credentials at mode 0600. If PostgreSQL fails its application-role login check, inspect the initialization log for permission errors and check the role and database against the deployed secrets. A partially initialized volume skips first-boot scripts on restart. Preserve it, take an administrator backup and have the database owner reconcile the missing role and grants before retrying. Never run the role creation script blindly against an existing role.

## Preserve main's folder layout

Use `bash backend/scripts/ci.sh checks` for a disposable locked install that preserves tracked Windows dependencies. The hosted workflow runs the integration mode.

On an isolated runner use `bash backend/scripts/ci.sh integration`. It generates a unique Compose project and removes its synthetic volumes on exit. Leave the default ports free. For a manual parallel deployment change the project, ports, EDGE_SUBNET, FRONTEND_PROXY_IP, TLS_PROXY_IP, ALLOWED_ORIGINS and LIVEKIT_PUBLIC_URL together. Match SMOKE_BASE_URL, SMOKE_LIVEKIT_URL, UI_BASE and ATTACK_ORIGIN to the test stack. Update the nginx trusted TLS proxy address if changing its subnet.

## Managed-cloud networking

Keep proxy routing and TLS verification enabled. When the managed CA is required, pass it only as an ephemeral BuildKit secret:

```bash
docker build --secret id=proxy_ca,src="$CODEX_PROXY_CERT" -t room-backend ./backend
docker build --secret id=proxy_ca,src="$CODEX_PROXY_CERT" -t room-frontend ./frontend
```

The Node install steps extend trust via NODE_EXTRA_CA_CERTS only while the mount exists. Do not copy the CA or credentials into image layers, disable TLS, or bypass Prisma checksums. If runtime migration needs the session CA, use a temporary Compose override that mounts the CA read-only and sets NODE_EXTRA_CA_CERTS for the migration service. Retain migration failure as a startup failure; do not substitute manual SQL and claim native migration success. This branch's isolated core deployment completed native Prisma migrate deploy successfully.

## Local accounts and limits

Login and registration are mounted only when `AUTH_JWT_SECRET` has at least 32 characters. `configure-local.py` now generates it. If your `.env` was created earlier, add one yourself (for example `openssl rand -hex 32`). Passwords are hashed with Argon2id; older scrypt hashes still verify. See `ROOM-TIMER-MEDIA-CONTRACTS.md` section 13 for the rate limits.

## Attack checks

On a disposable stack with native dependencies installed, run `bash backend/scripts/verify-stack.sh` for synthetic accounts, throttling, log and dump checks. Run `python3 backend/scripts/privacy-db.py` for an isolated PostgreSQL volume test. It inspects a synthetic dump and data files in memory. PostgreSQL uses terse errors and suppresses SQL error statements and bind details. Keep log access restricted.

## HTTPS/WSS, ICE and TURN

Outside development loopback use NODE_ENV=production, exact HTTPS ALLOWED_ORIGINS, WSS LIVEKIT_PUBLIC_URL and strong non-placeholder signing credentials. The API rejects remote plaintext origins/media URLs. Configure real APP_DOMAIN and MEDIA_DOMAIN DNS, then use `docker compose --profile production up -d --build --wait`. Caddy terminates HTTPS/WSS and restricts browser connect-src to the configured media host; its admin endpoint and access logs are disabled. Actual DNS/ACME/public HTTPS has not been exercised here.

Default host publications are loopback web 8080, LiveKit signaling TCP 7880, RTC TCP 7881 and UDP 7882. PostgreSQL, API and ASR have no published host port. Keep raw 7880 signaling loopback-only behind TLS. For remote ICE, configure the advertised/public media address and use_external_ip in the ignored runtime LiveKit file, review NAT/firewall rules, and deliberately select MEDIA_BIND_IP. Open only reviewed HTTPS/ACME/media ports.

For parallel media tests the advertised LiveKit RTC ports must match the reachable host ports. Changing only a Docker port mapping does not update ICE candidates. Verify the active pair from the browser on each network. A passing management request is insufficient. See M5-24 in SECURITY-FINDINGS.md.

### Enable ICE and TURN for remote rooms

Use Docker Compose 2.24.4+ and the generated local configuration. The overlay preserves the existing LiveKit API keys and webhook. It enables public ICE address discovery, TURN/UDP and TURN/TLS. LiveKit supplies temporary credentials in the authenticated join response. The browser SDK chooses the candidate pair automatically.

The pinned server advertises TURN/TLS on **443** even when listening on 5349. This deployment uses two separate host addresses. Point the app and media DNS names to the Caddy address and the TURN name to a second address. Two DNS names sharing one IP will conflict on 443. For NAT, bind to local interface addresses and forward the public ports to them.

Set these values in the ignored `.env`, replacing the documentation addresses and domains. Keep the RTC ports at 7881 and 7882. Install a trusted full chain as `turn.crt` and its private key as `turn.key` in a dedicated directory readable by the LiveKit container UID. Restart LiveKit after certificate renewal.

```dotenv
NODE_ENV=production
APP_DOMAIN=app.example.org
MEDIA_DOMAIN=media.example.org
ALLOWED_ORIGINS=https://app.example.org
LIVEKIT_PUBLIC_URL=wss://media.example.org
APP_BIND_IP=192.0.2.10
MEDIA_BIND_IP=192.0.2.10
TURN_BIND_IP=192.0.2.11
TURN_DOMAIN=turn.example.org
TURN_CERT_DIR=./.local/certs
ICE_USE_EXTERNAL_IP=true
ICE_NODE_IP=
```

For a fixed public media address behind 1:1 NAT, set `ICE_USE_EXTERNAL_IP=false` and `ICE_NODE_IP` to that public media IP. Check the [firewall table](NETWORK-TESTS.md#1-turn--firewall-requirements) before startup. Use the same Compose files for subsequent updates.

```sh
docker compose -f docker-compose.yml -f infra/docker-compose.turn.yml --profile production config -q
docker compose -f docker-compose.yml -f infra/docker-compose.turn.yml --profile production up -d --build --wait
```

### Local TURN smoke test

On an isolated Linux Docker host with free loopback ports 443, 3478 and 7880–7882, run the following from the repo root. The test generates disposable credentials and a test certificate, starts only LiveKit and checks both authenticated relay allocations. Complete the [two-network run](M2-CROSS-NETWORK-RUNBOOK.md) separately for audio and latency acceptance.

```sh
python3 -m venv .local/turn-test
.local/turn-test/bin/pip install aioice==0.15.1 livekit-protocol==2.1.0 PyJWT==2.13.0 websockets==16.0
.local/turn-test/bin/python backend/scripts/turn-smoke.py
```

Frontend proxy IP and API trust are configured together by FRONTEND_PROXY_IP within EDGE_SUBNET. nginx overwrites forwarding headers. Behind Caddy, nginx accepts the client address only from Caddy's fixed address (`TLS_PROXY_IP`, default 172.30.50.11; change `frontend/nginx.conf` too if you move the subnet), so rate limits apply per client rather than to the proxy. Do not trust arbitrary forwarded chains; test shared-NAT fairness. Multiple API replicas require shared atomic rate counters.

## Transcription and provider gates

The optional transcription profile uses private WhisperLiveKit 0.2.26, Python 3.12, FFmpeg and faster-whisper. Verify the candidate Tiny English bundle with `bash backend/scripts/verify-whisper-model.sh .local/models/model`. Set WHISPERLIVEKIT_URL=ws://transcription:8000 and start with `docker compose --profile transcription up -d --build --wait`. Check ASR health and the authenticated capture path before use. The model mount is read-only, scratch space is memory-backed and transcription logging is disabled. Review model provenance, dependency locks and retention before processing participant speech.

Member 4 owns the per-track adapter. Member 5 requires verification of the model source, inference dependencies, resource sizing and disk and telemetry behavior before release. Keep ASR interfaces and internal callbacks private.

LLM/retrieval keys are server-only. Before real text is sent, approve provider, region, retention/training policy, language, model version and cost ceiling. Official transcripts stay bounded in server memory; never reconstruct scoring from a browser cache. SEC-07 policies and tests remain with Member 4's real implementation.

## Provider retention

| Data | Goes to | Kept for | To stop it |
| --- | --- | --- | --- |
| Live speech text | private ASR service in the same stack | server memory only, purged after evaluation, at most 5 minutes after finish | do not set `WHISPERLIVEKIT_URL` |
| Final transcript | evaluation provider, only when `EVALUATION_APPROVED=true` | **the provider's own policy: not verified by this project** | leave `EVALUATION_APPROVED=false` |
| Fixed public search query and publisher URL | search/fetch provider, only when `EVIDENCE_LIVE_APPROVED=true` | provider policy: not verified | leave `EVIDENCE_LIVE_APPROVED=false` |
| Temporary transcript copy | the participant's browser | until the debate ends or sign-out; expires 5 minutes after the end | cannot be removed while the browser is closed |

Before any real user: record the provider, region, retention and training terms, and who approved them.

## Backups and recovery

Only approved durable account/history metadata belongs in PostgreSQL. Never store or back up raw speech, transcript, prompts, disk queues or browser caches. Backups contain private metadata: mode-restrict and encrypt off-host copies, apply retention/expiry and test recovery.

```bash
bash backend/scripts/db-backup.sh backups/room.dump
bash backend/scripts/db-restore.sh backups/room.dump room_restore_check
bash backend/scripts/test-backup-restore.sh
```

Backup atomically refuses an existing destination. Restore creates a separate room_restore_* database and refuses to overwrite an existing one. Validate schema/content before a separately planned cutover; no script cuts over production. The restore test inserts/removes a fixed synthetic UUID, verifies one restored row and checks the default room_app privileges; run only on disposable local/staging metadata. A pre-existing fixture makes it fail without deleting that record. Custom application-role names require adapting the fixture assertion.

## Logging, restart and incidents

API records contain generated request ID, method, route template, status, error category and rounded duration. Bodies, raw URLs/queries, authorization/cookies, tokens, exception stacks, transcript, model output and retrieval payloads are excluded. nginx access/error content logs are disabled; ASR logs are disabled; Docker operational logs are bounded. Centralized collectors must enforce the proposed 14-day retention separately; file size limits do not do so. The local privacy check uses one synthetic marker, not real speech.

On restart Members 2/4 must reconcile unfinished sessions and mark evaluations unavailable if their in-memory transcript was lost. Proposed browser/server transcript bounds and five-minute purge are documented in SECURITY-PATTERNS.md and still need feature implementation. In-memory rate counters reset on restart and are not session revocation. Compose is not high availability.

Incident procedure: identify affected request IDs/categories without capturing content; contain ingress/provider access; rotate/revoke leaked keys and refresh families with Member 1; close active media with Member 2. Preserve redacted evidence, patch, rerun relevant negative tests/scans and record owner/fix/retest. Removing a current secret does not revoke historical values; coordinate any history rewrite separately. Restore only validated metadata backups, then re-enable traffic after owner review.
