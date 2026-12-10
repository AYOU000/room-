# Member 4 integration into ROOM main

The integration combines the frontend already on team main with the transcription and evaluation work in PR #13. The tested merge commit is `e6ea220c8145d6a5d580aa2d49c52d7b47d7435c`. All 263 automated tests passed. External evaluation was disabled throughout verification. The 76–76 result below came from a deterministic fixture.

## Source history and scope

| Team reference | Reviewed revision | Integration decision |
| --- | --- | --- |
| [PR #12](https://github.com/AYOU000/room-/pull/12) | `028a769`, merged to main as `2908892` | Started the integration branch at the merge on main to retain Taoufiq's routes, previews, history, dialogs and error boundaries. |
| [PR #11](https://github.com/AYOU000/room-/pull/11) | `efd1b8a` | Verified this transcription revision is an ancestor of #13. Its original commits are included through #13. |
| [PR #13](https://github.com/AYOU000/room-/pull/13) | `a472437` | Merged as the second parent. The integrated backend source, migrations and backend lockfile match this revision. |

The integration branch is `integration/member-4-week4-frontend` in `AYOU000/room-`. Review the combined change against team main. Both Member 4 PRs share history and files.

## Conflict resolutions and user-visible behavior

| Area | Resolution |
| --- | --- |
| Route table | Kept the team route table and per-page error boundaries. Added Member 4's authenticated result page at `/sessions/:sessionId/result`. Direct navigation and refresh use the same page. |
| Ended debate | The scenario-driven room links to “View results preview” at `/results/:sessionId`. The live lobby retains its private result link, microphone, timer and transcript. |
| Frontend lockfile | Git merged the file automatically. Compared all 194 package records across both parents. Package keys and all fields other than resolved URLs match main, including peer metadata. The resolved URLs and integrity hashes match #13. A clean install from the merged lockfile succeeded. |
| Sample result selection | Fixed a failed history fixture opening the default winning example. Known result fixture IDs select their own scenarios. For IDs without a matching fixture, the preview shows the default example's own ID. Changing scenarios also changes the displayed fixture ID. Added two regression tests. |

The sample page labels its scores and claim checks as examples. The authenticated page reads the participant's result through the backend and handles unavailable, failed, pending and completed states. A signed-out visit prompts for sign-in. It does not issue a result read or substitute fixture scores. The live result has no implemented evidence-verification service.

## Verification on the integrated tree

| Check | Actual result |
| --- | --- |
| Backend Vitest | 162 passed across 10 files, including transcription, evaluation, authorization, media, lifecycle and supply-chain tests. |
| Frontend Vitest | 94 passed across 18 files, including the preview regressions, authenticated result rendering and account changes. |
| PostgreSQL 16 and signed result API | 7 passed after applying all four migrations to an empty database. Covered competing worker claims, membership, transactional rollback, timer/participant finish races, stale consent, restart recovery, deadline fencing and two sessions finishing while the provider was blocked. |
| Evaluation worker and purge | Unit coverage exercised bounded concurrency, duplicate submissions, transient retry, timeout and expiry. The database demo returned 76 points per speaker. The marker scan found neither synthetic input marker across 65 files, including the database dump and captured logs. |
| Types and production builds | Backend and frontend TypeScript checks and production builds passed. Prisma client generation passed. Vite reported a 1,197.86 kB JavaScript chunk, 332.38 kB gzipped, above its 500 kB warning threshold. |
| Dependency and source checks | Both npm audits reported zero vulnerabilities. Source secret/artifact scan, pinned Gitleaks 8.24.3 and whitespace checks passed. The layout check retained all 2,337 main paths and confirmed tracked dependencies were unchanged. |
| Reverse proxy and service logs | Frontend/CSP, API health, fail-closed media, hostile Origin and malformed input checks passed through nginx. Synthetic request, authorization and cookie markers were absent from the captured service logs. |
| Lobby and media | Racing guests received 200/409/409 with two distinct persisted participant slots. Permissions, retry, readiness reset, replacement, cancellation and expiry passed. Authenticated LiveKit room create/list/delete passed locally. |
| Backup and restore | A synthetic database record was restored exactly once. The application role had no superuser, role-creation or database-creation privileges. |
| Chromium against the production frontend | Passed at 360 × 1000 and 1440 × 1000. Exercised the ended-preview link, failed result and tie switcher, sample history, lobby preview, signed-out live lobby and signed-out official result. No private result requests were observed in those signed-out flows. |

Verification used disposable data and local service credentials. The Compose smoke served the freshly compiled frontend and backend from read-only mounts on existing runtime images. Backend dependencies were reused for this runtime check after comparing the backend lockfile and Prisma schema. Both application builds and the clean-install tests ran separately. A fresh multi-stage container image build remains unverified for this merge.

## Reproducing the checks

Use Node 22.12 or later within the repository's supported range (below 25), npm, Python 3, Git and Docker with Compose. Run these commands from a committed integration checkout. The CI wrapper uses a disposable copy, preserving the repository's tracked dependencies. Its checks mode omits frontend Vitest, so run that suite separately.

```bash
export EVALUATION_APPROVED=false EVALUATION_API_KEY='' EVALUATION_PROVIDER='' EVALUATION_MODEL=''
export STRUCTURE_BASE_REF=2908892c4f964e680c73e0c17222e568e9174ecb
bash backend/scripts/ci.sh checks
bash backend/scripts/week4-demo.sh

snapshot=$(mktemp -d)
git archive HEAD -- . ':!backend/node_modules' | tar -x -C "$snapshot"
cd "$snapshot"
npm ci --prefix frontend --no-audit --no-fund
npm test --prefix frontend
```

In that disposable snapshot, use a dedicated Docker runner with the default loopback ports and subnets free. These commands exercise the stock Dockerfiles and the service checks. The cleanup command targets only the disposable Compose project created here.

```bash
export COMPOSE_PROJECT_NAME="room_integration_check_$$"
python3 backend/scripts/configure-local.py
docker compose up -d --build --wait --wait-timeout 180
python3 backend/scripts/compose-smoke.py
python3 backend/scripts/privacy-log-smoke.py
docker compose exec -T backend npm run test:lobby
bash backend/scripts/test-backup-restore.sh
docker compose exec -T -e SMOKE_LIVEKIT_URL=http://livekit:7880 backend node scripts/media-service-smoke.cjs
# Run the browser checks below before cleanup.
docker compose down -v --remove-orphans
```

For browser verification, open the local frontend in a fresh signed-out Chromium context at each viewport size. On `/room/sample`, select **Ended** and follow **View results preview**. Confirm the displayed fixture ID is **S-1042**. Open `/results/s-1033`, confirm **Evaluation failed**, then select **Completed — tie**. Visit `/history` and `/lobby/preview`. Visit `/lobby` and `/sessions/00000000-0000-4000-8000-000000000001/result` and confirm the sign-in prompts. Check the network panel for the absence of a signed-out result read.

## Remaining verification and deployment decisions

- The signed API and PostgreSQL tests used synthetic identities, controlled ASR input and a deterministic local scorer. Quality of transcription, fairness of scoring, live provider compatibility and spending behavior require separate evidence. OpenAI, Qwen and DeepSeek request/response profiles were covered with offline fixtures. [Provider configuration guide](MEMBER-4-WEEK4-PROVIDER-GUIDE.md)
- A real identity-provider browser sign-in, physical microphone capture and a two-device debate on a production network were outside this run. The media smoke exercised the local LiveKit service API. The marker scan covers the exercised fixture and captured outputs.
- Deployment still requires review of the migration and identity handoff, single-runtime ownership, participant consent, retention and provider egress. The existing Week 4 report records those ownership decisions and the limits of recovery across multiple active runtimes. [Week 4 implementation report](MEMBER-4-WEEK4-FINAL-REPORT.md)
