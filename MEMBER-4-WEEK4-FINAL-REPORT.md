# ROOM Member 4 · Week 4 final report

**Synthetic acceptance passed.** Two signed-in debate sessions reached `ENDED` while a deliberately delayed fixture provider held both evaluations in `PROCESSING`. After release, each session had one evaluation and two participant rows. Both totals were 76. These are deterministic fixture scores. Live AI scoring, model quality and provider retention approval remain open.

## Branch and baseline

The fork's `member-4/transcription-ai` and upstream PR #11 both resolved to `efd1b8a383b4b26966a28b74a25fbec17d8d690d`. GitHub reported open, unmerged and mergeable. Upstream main was `b54762909b4702ee35c0ea2d14d5a54b8c740478`; fork main was `cb8bec8b90124a1698dee6195ddd43c085491110`. The separate `member-4/week-4-ai-evaluation` branch starts at the PR head. A fresh checkout of that tree passed 107 backend and 28 frontend tests, both TypeScript checks and both production builds.

The implementation follows the supplied October 25, 2026 SRS v1.0 and Team Roles v1.0 requirement extract and the repository's recovered Week 1 design, Week 2/3 reports, evidence, lifecycle contract and security patterns. The original specification PDFs were not in the checkout. The existing single RTC capture owner, volatile transcript buffer, PostgreSQL lifecycle, authenticated event envelope and frontend's in-memory auth session determine the integration points.

## Review of the resumed implementation

On December 5, 2026, the local checkout and fork both resolved to `e88a41f`, seven commits and 21 changed files ahead of Weeks 2–3. The only uncommitted item was the report draft. The existing provider accepted only OpenAI. Review also identified two reproducible defects in the evaluation boundary.

- With one transport ignoring expiry, another returning a transient error, and a third job queued, three provider calls overlapped under a limit of two. The regression measured a peak of three before the fix and two afterward. A worker now holds the same slot across retries until both its logical job and physical transport settle.
- A caller could pass text together with `captureComplete: false` and still claim processing. The scheduler and transactional store now both reject that inconsistent handoff. A PostgreSQL test verifies the terminal unavailable state.

The focused pre-fix run had two failures and intentionally filtered out 45 tests. Both new regressions passed after the fix. The full verification counts below include every applicable test with no skips. An interrupted response stream now takes the bounded transient-error path. A transient failure observed after the request deadline cannot start a fresh retry.

## How a debate becomes a result

1. Member 2's transaction serializes timer and participant finishes. The winning finish records one end time, capped at the scheduled deadline. Duplicate finishes and later ticks reuse that time.
2. Capture stops accepting audio, uses the existing five-second ASR drain, then freezes. A gap, overflow, unknown owner, contradictory revision, unfinished line, invalid range or same-speaker overlapping finals prevents scoring. Overlap between opponents is allowed. Each member needs at least 50 word-like units counted by `Intl.Segmenter`. The worker only receives speech obtained from the frozen server buffer.
3. The server maps authenticated slot owners to `speaker1` and `speaker2`. It sends the topic and labeled speech as JSON in a separate user message. The canonical buffer is disposed immediately after preparing the handoff. Event delivery resolves transcript revisions after asynchronous authorization checks.
4. The worker reserves bounded space and claims the session in PostgreSQL. The claim transaction locks the session, checks the durable finish time, both current members, readiness and consent, and creates the unique evaluation row. Only the winner can call the provider. Reconciliation waits for the claim and media finalization. Provider I/O runs separately.
5. The backend validates model output, restores account IDs from the trusted mapping, sums the four integers, and writes both scores and both status updates in one transaction. The final SQL transition checks the database clock. Cancellation, the evaluation ID and guarded processing state fence late work.
6. The member-only result page reads an authenticated, non-cacheable snapshot. Reopening the page fetches the current result. While processing, it polls every five seconds and refreshes on connectivity restoration. Sign-out and account changes unmount the view and abort obsolete requests.

| Requirement / acceptance | Implementation and verification |
|---|---|
| FR-19, FR-23 | Authenticated publication ownership, frozen server input, completeness and word checks. Tests exercise 49/50 boundaries, forged browser data, partials, gaps, conflicting attribution and absent input. Content-only fairness instructions and AI notice are part of the contract. |
| FR-20, DATA-02, AT-06 | Retention deadline is exactly `endedAt + 300000 ms`. The worker clears input and aborts independently of provider completion, including time spent in the queue or awaiting a claim. No durable input queue. Synthetic markers were checked in the dump, audit, logs and fixture files. |
| FR-21, FR-22, AT-07 | Strict Zod output with exactly two distinct pseudonymous speakers, four integer scores and one approved feedback sentence each. Backend totals preserve ties. Tests reject extra fields, citations, arbitrary feedback, invalid numbers and unknown speakers. |
| FR-26 | Fixed HTTPS destination, server-only credentials, redirects rejected, no model tools or retrieval, bounded data and validated persistence. Four spoken instruction attacks exercise data separation and output rejection. |
| FR-27, AT-04, AT-08 | Two physical provider calls maximum and ten input reservations including pending claims (normally two running and eight waiting), 60 seconds per call, one conditional retry. Concurrent claims, finish races, delayed completions, restart, shutdown, overload and outages are exercised. |
| DATA-01 | Additive unique evaluation and per-user result tables, foreign keys, database score constraints and transactional membership checks. The PostgreSQL suite proves rollback on a bad total and idempotence on concurrent completion. |
| INT-01, INT-02 | `GET /api/sessions/:sessionId/result` validates the UUID, membership and response shape. The existing ordered session-state event includes evaluation status. HTTP refresh also works after media reconciliation stops. Signed fixture tokens exercise 200, 401 and non-disclosing 404 reads. |
| FR-24, FR-25 | The typed response reserves `claimChecks: []` and `evidenceVerification: "disabled"`. The UI discloses this. A future retrieval adapter needs its own reviewed contract and data sources. |

### Evaluation states and rubric

The session and evaluation have independent lifetimes. `pending` means the backend has yet to determine eligibility. An eligible claim moves to `processing`. A validated transaction moves to `completed`. An attempted evaluation that permanently fails, times out, returns invalid data or expires moves to `failed`. Missing/ineligible input, missing provider approval, missing consent, overload before a call, or restart-related input loss yields `unavailable`. The last two states expose a safe categorical failure code and empty score arrays. Legacy unavailable sessions without an evaluation row can return a null evaluation timestamp.

The server stamps the Week 1 draft version `v0.1`. Argument quality, reasoning, relevance and persuasiveness each contribute 0–25. Zero is absent, 1–9 weak, 10–17 developing, 18–22 strong, and 23–25 excellent. Integers, a 160-character database cap and a server-owned list of five feedback sentences are implementation defaults for review. Selecting a sentence from a finite list prevents arbitrary transcript text, HTML, citations or prompt material being stored as feedback. It limits the specificity of feedback. The system prompt excludes identity, accent, microphone quality, voice attractiveness, speaking speed and political agreement. No confidence probability or factual-accuracy score is exposed. Valid structure cannot establish that a model's judgment is fair or correct.

### Persistence and public contract

The migration `20261204120000_evaluation` adds `evaluations` and `participant_results` using the repository's camel-case column convention. Each evaluation has a unique session FK, ID, model, rubric, status, nullable terminal time and safe failure code. Each participant row has evaluation and user FKs and a composite primary key. PostgreSQL checks the four score ranges, sum, feedback length and evaluation metadata consistency. The application transaction enforces exactly two current session members, inserts both rows and updates the session status. Membership/cardinality are application-writer invariants. M1 must review the migration and competing writer permissions before deployment. Existing schemas and migrations are preserved.

Every result carries `sessionId`, `status`, `rubricVersion`, `modelId`, `evaluatedAt`, `failureCode`, `assessmentNotice`, `participantResults`, `evidenceVerification` and `claimChecks`. Pending/processing carry empty arrays, null terminal time and null failure code. Completed carries two members' four scores, total and approved feedback. The route has no public submission counterpart. The lobby links to `/sessions/:sessionId/result`. The same route is accessible on refresh through the existing auth-session handoff.

## Provider and operations

The adapter supports OpenAI strict JSON Schema, Qwen on Alibaba Cloud Model Studio in Singapore, and direct DeepSeek JSON mode. Backend configuration selects the reviewed provider, model, consent version, credential and, for Qwen, workspace. All profiles use an allowlisted HTTPS destination, refuse redirects and apply the same backend score validator. Qwen and DeepSeek use a non-thinking model configuration and a 1,000-token output budget. Their wire contracts were checked against vendor documentation with local HTTP response fixtures. Live calls remain blocked pending approval. [Provider configuration guide](MEMBER-4-WEEK4-PROVIDER-GUIDE.md)

Deploy the additive migration with the existing migration service before the new API. Keep a single runtime owner. It recovers pre-boot active, finishing and ended jobs as unavailable, even if media was already closed. Multiple active RTC owners need an ownership/lease design before horizontal deployment. The provider abstraction takes only pseudonymous JSON and an abort signal. There is no database handle, browser-selected endpoint, tool invocation or permission-changing action in the request. Enforce the approved destination in deployment egress policy as well.

The speech/topic JSON cap is 96 KiB, with separate fixed instructions and schema. The streaming HTTP envelope cap is 16 KiB and the returned JSON string is capped at 4,096 characters. Network failures, including interrupted response streams, and HTTP 408, 429, 500, 502, 503 and 504 permit one immediate retry only when a full 60-second request still fits before expiry. Authentication errors, malformed output and request timeouts terminate. A provider that ignores abort occupies its physical slot until settlement; the worker discards its late result. If PostgreSQL is unavailable during a terminal write, the expiry sweep or next boot reconciles the durable status. The in-memory input deadline still applies.

Disposal clears application-owned references. JavaScript strings, engine memory, transport buffers and garbage collection do not provide forensic erasure. A recipient can retain already-transmitted data. OpenAI’s `store: false` is a request setting, not a contractual retention guarantee. Production needs independent provider and host review. Verification used disposable test credentials and synthetic speech. No real provider key or paid request was used.

## Reproduce the demonstration

Use Node 22.12–24, npm, Git, Docker, Python 3 and OpenSSL. From the committed branch, run:

```bash
bash backend/scripts/week4-demo.sh
```

The script exports tracked backend source to a temporary directory, installs locked dependencies, starts a loopback PostgreSQL 16 database on tmpfs, applies all four migrations and runs the integration suite. It generates test credentials and markers, inspects the database dump and logs, then removes its container and temporary directory. The ASR/RTC boundary supplies synthetic final segments and the JWK transport supplies a local public key. Membership, JWT verification, finish route, runtime handoff, queue, Prisma writes and authenticated result reads are exercised. Fixture output for **each** participant is 20 + 18 + 21 + 17 = **76/100**. Live provider quality, external outage behavior and live microphone-to-score acceptance remain unverified.

## Verification record

| Check | Actual outcome |
|---|---|
| Verified Weeks 2–3 head | 107 backend and 28 frontend passed. Both type checks and builds passed. |
| Week 4 backend | 162 passed, 0 failed, 0 skipped across 10 files. Includes the existing security and supply-chain suites. |
| Disposable PostgreSQL and signed API | 7 passed, 0 failed, 0 skipped. Concurrency, rollback, timer/user race, stale consent, legacy/restart loss, DB expiry fence and two-session async finish. |
| Frontend | 35 passed, 0 failed, 0 skipped across 7 files. Includes pending/processing, tie, failure, unavailable, reconnect, safe text rendering, denied access, sign-out and account switching. |
| Compiler / builds | Both projects type-checked and built. Vite reported its existing large-chunk warning. Linux build and case-folded TS module scan found no Windows-style component collision. Native Windows execution remains unverified. |
| Security and privacy | npm audits found 0 vulnerabilities in both lockfiles. Source secret scan, pinned Gitleaks and layout check passed. All 2,303 baseline paths retained. No tracked dependencies changed. The demo found neither marker in 65 fixture files, including the DB dump and captured logs. A separate disposable workspace scan inspected 177 files. |
| Containers | Compose reported healthy PostgreSQL, LiveKit, API and frontend; migrate exited 0. Proxy/CSP, input rejection, service-log privacy, LiveKit service operations and backup/restore passed. The stock multi-stage backend image exceeded the Cloud VFS disk limit. The runtime smoke used the pinned Node base with the compiled backend and dependencies mounted read-only. |
| Live LLM | Blocked pending team approval, credentials, model selection and retention terms. OpenAI, Qwen and DeepSeek request/response profiles were exercised offline. No live inference was requested. |

### Commands and environmental exceptions

The initial verification used the commands below. For the resumed run, the existing disposable install remained usable. The commands to inspect the published branch, copy the edited source and reproduce the two scheduler regressions were:

```bash
git status -sb
git branch -avv
git log --oneline -9
git fetch origin refs/heads/member-4/week-4-ai-evaluation:refs/remotes/origin/member-4/week-4-ai-evaluation
git diff --shortstat origin/member-4/transcription-ai..HEAD
# From the source checkout, copy only tracked and nonignored files into the disposable test tree.
git ls-files -co --exclude-standard -z | tar --exclude='*/node_modules/*' --null -T - -cf - | tar -xf - -C /workspace/work/baseline
# From the disposable backend directory, before and after the fix.
./node_modules/.bin/vitest run scripts/evaluation.test.ts -t 'reserves the retry slot|handoff flagged'
```

Both full test suites, both type checks and both builds were then run from the disposable copy. The committed demo separately created a fresh database, applied the migrations and ran all PostgreSQL integration tests. Both audits, the source scan, Gitleaks, the layout check and the case-insensitive TypeScript filename check were rerun. Paths under `/workspace/work` were disposable. The source checkout under `/workspace/room-` retained its tracked Windows dependencies.

```bash
git fetch origin
git ls-remote --heads origin
git fetch origin refs/heads/member-4/transcription-ai:refs/remotes/origin/member-4/transcription-ai
git fetch https://github.com/AYOU000/room-.git refs/heads/main:refs/remotes/upstream/main refs/pull/11/head:refs/remotes/upstream/pr-11
gh api repos/AYOU000/room-/pulls/11 --jq '[.state,.merged,.mergeable,.head.sha,.base.sha]'
git switch -c member-4/week-4-ai-evaluation --no-track origin/member-4/transcription-ai
git archive HEAD -- . ':!backend/node_modules' | tar -x -C /workspace/work/baseline

# In the disposable source copy
npm_config_cache=/workspace/room-/.local/npm-cache npm ci --prefer-offline --prefix backend --no-audit --no-fund
npm_config_cache=/workspace/room-/.local/npm-cache npm ci --offline --prefix frontend --no-audit --no-fund
npm run db:generate --prefix backend
npm run typecheck --prefix backend
npm run typecheck --prefix frontend
npm test --prefix backend
npm test --prefix frontend
npm run build --prefix backend
npm run build --prefix frontend
npm audit --prefix backend --audit-level=high
npm audit --prefix frontend --audit-level=high
npm run db:deploy --prefix backend
npm run test:evaluation-db --prefix backend

# In the source checkout
npm_config_cache=/workspace/room-/.local/npm-cache bash backend/scripts/week4-demo.sh
python3 backend/scripts/check-layout.py cb8bec8
python3 backend/scripts/secret-scan.py
bash backend/scripts/run-gitleaks.sh
STRUCTURE_BASE_REF=cb8bec8 bash backend/scripts/ci.sh checks
git diff --exit-code efd1b8a -- backend/node_modules
git diff --check upstream/pr-11..HEAD
git push --set-upstream origin HEAD:refs/heads/member-4/week-4-ai-evaluation
git ls-remote origin refs/heads/main refs/heads/member-4/transcription-ai refs/heads/member-4/week-4-ai-evaluation
```

The first install used an unwritable default npm cache; the subsequent offline backend install lacked `thread-stream`. A writable cache and a lock-verified online fill resolved the installation. An intermediate TypeScript check caught a widened failure-code string, fixed before the passing runs. The disposable copy was refreshed from nonignored Git paths after edits. The first push encountered GitHub's GH007 email protection. Only unpublished Week 4 commits were recreated with the fork owner's noreply address; every file tree was compared before the normal push.

### Container verification

The following commands ran in the disposable source tree. A fresh Compose project used loopback ports 18881–18884 and subnet 172.30.97.0/24 to isolate it from the pre-existing ROOM stack.

```bash
export COMPOSE_PROJECT_NAME=room_week4_verify
export EDGE_SUBNET=172.30.97.0/24 FRONTEND_PROXY_IP=172.30.97.10 WEB_PORT=18881
export LIVEKIT_HTTP_PORT=18882 LIVEKIT_TCP_PORT=18883 LIVEKIT_UDP_PORT=18884
python3 backend/scripts/configure-local.py
docker compose up -d --build --wait --wait-timeout 180
# Scratch build overrides mounted the existing proxy CA and supplied host networking and proxy DNS.
docker compose -f docker-compose.yml -f /workspace/room-/.local/onboarding-compose.yml -f ../build-network.yml build --build-arg HTTPS_PROXY --build-arg HTTP_PROXY
# Runtime verification with read-only /app mounts on backend and migrate.
docker compose -f docker-compose.yml -f ../mounted.yml up -d --no-build --wait --wait-timeout 100
export COMPOSE_FILE="$PWD/docker-compose.yml:$PWD/../mounted.yml"
export SMOKE_BASE_URL=http://127.0.0.1:18881 SMOKE_LIVEKIT_URL=http://127.0.0.1:18882
python3 backend/scripts/compose-smoke.py
python3 backend/scripts/privacy-log-smoke.py
node backend/scripts/media-service-smoke.cjs
bash backend/scripts/test-backup-restore.sh
docker compose down -v --remove-orphans
```

The stock build initially failed during container npm installation. The managed proxy CA, host networking and resolved proxy host enabled the locked install. VFS then exhausted the 7.9 GiB disk while copying backend dependency layers. A compact, scratch-only Dockerfile built successfully but VFS ran out of space creating both large runtime containers. The final verification override used the repository Dockerfile's pinned `base` target for backend and migrate, `user: node`, `working_dir: /app`, `./backend:/app:ro`, and `node dist/index.js` for backend. The standard frontend image, database, migration command, LiveKit, health checks and security settings ran in Compose. Only disposable project files/volumes were cleaned up. The first backup test stopped after restore. Setting the temporary bind-mounted `infra/init-app-role.sh` to mode 0755 before starting a fresh disposable database allowed the database OS user to execute it. The rerun restored exactly one synthetic record and confirmed that the runtime role lacks elevated privileges and can access both new tables. On December 5 the mounted Compose run completed all four smoke scripts in one pass against the resumed implementation. Its temporary containers, networks and database volume were removed. The optional Whisper model profile was outside this run.

## Changed files and ownership

| Files | Change |
|---|---|
| `backend/prisma/schema.prisma`, `backend/prisma/migrations/20261204120000_evaluation/migration.sql` | Additive result storage and constraints. |
| `backend/src/transcript-buffer.ts`, `room-lifecycle.ts`, `session-runtime.ts` | Eligibility, authoritative timing, intake, purge, authenticated result route and asynchronous handoff. |
| `backend/src/evaluation-contracts.ts`, `evaluation-provider.ts`, `evaluation-worker.ts`, `evaluation-store.ts` | Rubric and DTOs, provider boundary, in-memory scheduling and guarded persistence. |
| `.env.example`, `docker-compose.yml` | Server-only opt-in configuration. |
| `frontend/src/app/routes.tsx`, `frontend/src/pages/LobbyPage.tsx`, `frontend/src/features/debate-room/{DebateEnded,EvaluationResult}.tsx` | Official result navigation and text-only display. |
| `backend/package.json`, `backend/scripts/{evaluation-fixture.ts,evaluation.test.ts,evaluation.postgres.spec.ts,week4-demo.sh}`, `frontend/src/features/debate-room/EvaluationResult.test.tsx` | Fixture, reproducible demonstration and regression coverage. |
| `MEMBER-4-WEEK4-FINAL-REPORT.md`, `MEMBER-4-WEEK4-PROVIDER-GUIDE.md` | Handoff, provider-specific operating instructions and verification evidence. |

M1 reviews the migration, persistence contract, identity and consent handoff. M2 reviews timer/media races, single-owner recovery and ordered session snapshots. M3 reviews result presentation, account transitions and the separate browser transcript-cache obligations. M5 reviews provider privacy, egress, secret provisioning, model provenance, logs, backups and retention. The team also needs to approve the feedback vocabulary, score precision and operational limits before using real participant speech.

The verified fork and upstream main refs and the PR #11 head match the baseline listed above. The fork contains implementation commits `791a038`, `ee22997`, `6fd34e6`, `76022b9`, `0cdcfbb`, `13ed1db` and `e88a41f`. The resumed provider and lifecycle changes are in `c757713`. The final report and provider guide follow in a documentation commit. No merge, force push or new pull request was performed.
