# Member 4 Week 5 final report

**Offline acceptance passed.** The Week 5 implementation scored a synthetic two-speaker debate, checked claims against retrieved references, committed the derived results atomically and served them through private history. The latest backend run passed **195 tests**. The preceding Week 5 verification passed **96 frontend and 9 PostgreSQL tests**. On Windows, the operator validated synthetic DeepSeek Flash scoring (72–68). Live Search returned a valid response with no selected source. Live Fetch, end-to-end live retrieval and the stock production container image still need acceptance.

The Week 5 branch starts at the frontend hotfix `671b6a4`, four commits above team `main` at `1a3cae8`. The checkpoint was published as `0435dd9`. Code revision `a51d3cc` adds DeepSeek tools replay, the synthetic acceptance command and the signed-in history path. No production database was accessed. [Week 5 PR #17](https://github.com/AYOU000/room-/pull/17) · [Frontend hotfix #16](https://github.com/AYOU000/room-/pull/16)

## Requirements and implementation

The supplied ROOM SRS v1.0, especially pages 5–7 and AT-05–08, and the Member 4 section of Team Roles v1.0 control this report. The SRS file's SHA-256 is `0ba317b69c0fafc39e8d0760441d0d902bada04f988b80f25d0906bbeb83ada6`. The roles file's SHA-256 is `150f6c86bbe93e5bad930d8105dec1fccd1c467779d4bf2fea9ae7978e64df2e`.

| Requirement | Behavior exercised |
|---|---|
| FR-19–23, FR-27 | Only attributed final segments from the frozen server buffer can reach the worker. It requires complete capture, 50 recognized words from each speaker and both members' current consent. Four validated 0–25 scores sum on the server. Ties remain ties. The existing 60-second request limit, one bounded transient retry, five-minute retention deadline and late-write fencing still apply. |
| FR-24 | The offline extractor recognizes a bounded English fixture vocabulary, skips opinions and questions, deduplicates per speaker and emits at most five claims per debate. Each check records the authenticated speaker, a short paraphrase, one of four verdicts and an explanation. The signed-in UI renders every cited title, HTTPS URL and UTC access time. |
| FR-25–26, SEC-07 | RFC 9110 sections 4.2.1 and 4.2.2 are the primary-source fixtures. A search response determines which approved references can be fetched. The verifier receives the retrieved passages and may return only their IDs. The server rejects cross-claim, duplicate, missing and invented IDs, mismatched metadata and inconsistent port verdicts. An unsupported statistic yields insufficient evidence. A retrieval failure yields unavailable verification and leaves valid rubric scores intact. |
| FR-04, FR-08, DATA-01–02 | The official result, history DTO and paginated member history require membership. Signed-in history links to the official result. Changing accounts clears the previous listing. Member 1's archived data remains readable through the historical presentation, including missing scores. Legacy citations without verified provenance do not become Week 5 citations. |

The four-verdict fixture illustrates the distinction. HTTP defaulting to port 80 is supported. HTTPS defaulting to 80 is contradicted. The combined claim that both default to 443 is mixed, with two sources. A universal claim about libraries adopting HTTPS has insufficient evidence and no source. Access time means when the adapter read the fixture. The checked-in collection does not establish current web coverage or open-domain extraction quality. [Claim pipeline](backend/src/claim-evidence.ts) · [RFC 9110](https://www.rfc-editor.org/rfc/rfc9110.html#section-4.2)

## Database reconciliation

Member 4 keyed scores by evaluation and user; Member 1 keyed them by evaluation and session participant. Both historical migrations create tables named `evaluations` and `participant_results`. All seven existing migration files retain their original bytes. Three new migration directories stage the existing tables, restore Member 1's layout and map Member 4's scores through the evaluation's session membership. A missing or ambiguous mapping fails the transaction. Current writes use a single worker transaction for both score rows, claims, sources and terminal status. The former unrestricted helper remains in the historical test fixtures.

**Use the repository deploy command** from `backend` or the Compose migrate service. The original Member 1 SQL begins with a UTF-8 byte-order mark that PostgreSQL rejected through direct Prisma deployment (P3018 / SQLSTATE 42601). The runner verifies the original fingerprint, submits that SQL without the encoding marker inside a transaction and records the original migration through Prisma. A database advisory lock and fingerprinted completion marker cover retries. Existing failed migration records require inspection before recovery. The tested schema is PostgreSQL `public`. [Deploy runner](backend/scripts/deploy-migrations.cjs) · [Migration rehearsal](backend/scripts/week5-migrations.py)

For a deployed database, Member 1 should compare its applied ledger with these histories, take a restorable backup and rehearse the deploy on its restored copy during a maintenance window. The two staging migrations temporarily move tables across schemas. Keep application writers stopped throughout the upgrade. The automated checks covered clean storage, each known historical lineage and repeated deploys. Unknown drift, dangling participant mappings, previously failed deployments and third-party writers require case-specific review.

## DeepSeek contracts

| Operation | Fixed destination and request | Acceptance boundary |
|---|---|---|
| Scoring | `POST https://api.deepseek.com/chat/completions`, model `deepseek-flash`, Bearer authentication, JSON-object response format, disabled thinking, maximum 1,000 output tokens | Separate system and pseudonymous user messages. Require one completed choice, bounded JSON and valid rows for both speakers. |
| Search | `POST https://api.deepseek.com/v1/tools/search` with `query`, `count: 3`, `need_content: false` | Query length 1–128 Unicode characters. Validate `results[]` metadata and select exact approved URLs returned by this search. Omit the original speech and optional `ori_question`. |
| Fetch | `POST https://api.deepseek.com/v1/tools/fetch` with the selected `url` | Read bounded Markdown from `content`. Enforce a 64 KiB wire cap in the acceptance client. A non-success status invalidates the retrieval. DeepSeek does not supply the target's final redirect URL or HTTP status. |

Search and Fetch are separate billable operations. ROOM's application path replays their wire contracts locally when `EVIDENCE_MODE=offline`. External scoring defaults to disabled. No live retrieval transport is selectable in the application. The proposed DeepSeek extraction and comparison JSON requests also have offline response replays. Publication dates and the time ROOM accesses a source are separate.

The contract was checked against DeepSeek's official Harness documentation and implementation at `da0d984`, which cites its Search and Fetch guide. The cloud could read the official GitHub repository; direct access to the documentation host was restricted. The Windows operator validated one synthetic scoring response against ROOM's schema. Representative scoring quality, live source quality, latency, price and provider retention still need review. Codex ran the follow-up against local fixtures. [DeepSeek JSON output](https://api-docs.deepseek.com/guides/json_mode/) · [Chat Completions](https://api-docs.deepseek.com/api/create-chat-completion/) · [Search and Fetch guide](https://api-docs.deepseek.com/zh-cn/guides/search) · [Official tools implementation](https://github.com/deepseek-ai/deepseek-harness/tree/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/web/web-deepseek-api)

## Windows acceptance results

| Operator's run before the Search update | Result |
|---|---|
| Offline scoring | PASS, 76–76 |
| Offline Search and Fetch | PASS |
| Live scoring, `deepseek-flash` | PASS, 72–68 on the synthetic library-hours debate |
| Live tools | `NO_APPROVED_SEARCH_HIT`. Search returned HTTP 200 and its body passed schema validation. Fetch was skipped. |

The old runner searched for `site:iana.org/help/example-domains IANA Example Domains` and required a nonblank title and the exact URL `https://www.iana.org/help/example-domains` among the first three results. Its output cannot distinguish an empty result set, a different page or URL spelling, or an approved URL with a blank title.

The revised acceptance query is `site:iana.org example domains`. It considers up to three results and can fetch one of two IANA documents, `https://www.iana.org/help/example-domains` or `https://www.iana.org/domains/reserved`. For these two whole documents only, the runner recognizes the apex and www host, case-insensitive HTTPS scheme and host, explicit port 443, one trailing slash and an in-page fragment. It sends the configured canonical URL to the fixed provider endpoint. Other destinations, query strings, user information, non-default ports and rewritten paths fail selection. HTTP redirects on requests to the provider are rejected. ROOM's application evidence collection still requires an exact source identity, including section fragments.

The live runner prints the operation and numeric provider HTTP status. After a valid Search response, `returned` counts all rows. `exact` and `alias` count unique titled matches before the one-page Fetch limit. `untitled`, `duplicate` and `unapproved` count skipped rows. `otherIanaUrl` is the subset of unapproved rows at the recognized IANA origin. These diagnostics contain no result URLs, titles, snippets, response bodies, transcripts, request headers or credentials. The standalone Fetch probe accepts no URL input and produces no citation.

## Verification record

Linux, Node 24.22.3, npm 11.19.1, Prisma 6.19.3 and PostgreSQL 16.15. All transcripts, identities, scores and retrieval replies in the automated runs were synthetic.

| Check | Observed result |
|---|---|
| Original #16 frontend at `671b6a4` | Typecheck, 94 tests and production build passed before the Week 5 changes. |
| Week 5 TypeScript, unit and UI suites | Both typechecks and production application builds passed at the Week 5 checkpoint (backend 190/190, frontend 96/96). After the Search update the backend typecheck, 195/195 tests and build passed. Vite reported a bundle-size warning. |
| Database and signed API integration | 9/9 PostgreSQL tests passed. Two simultaneous debates completed with one evaluation and two scores each. Both synthetic scores were 76. Tests covered rollback, restart and deadline fencing, outsider denial, the history DTO, real registration/login/logout with family revocation, and archived results. |
| Migration upgrade and repeat deploy | Three paths passed with ten applied migrations each. Member 1's seeded account, token, membership, historical score/long feedback, claim, citation and evaluation values survived. Member 4's evaluation ID, user attribution, four scores, total and feedback survived the key conversion. |
| Security, confidentiality and failure handling | The auth, security, supply-chain, transcript, worker and evidence tests ran in the backend suite. Current-tree source scan and Gitleaks 8.24.3 passed after replacing a fixed unit-test signing fixture with random bytes. The source scan and Gitleaks also passed on the Search update. Both npm audits returned zero vulnerabilities at the Week 5 checkpoint. Marker checks found neither synthetic speech nor prompt markers in the test output, PostgreSQL logs or database dump. |
| Services, privacy and restore | Compose reverse-proxy, CSP, health, hostile Origin and input checks passed. The synthetic request marker was absent from backend, proxy and LiveKit logs. Authenticated LiveKit create/list/delete, lobby admission races, backup/restore and restricted database-role checks passed. |
| Build limitation | The stock backend Dockerfile completed TypeScript compilation but ran out of Docker VFS disk space while copying runtime dependencies. The service checks used the repository's Node/OpenSSL base and read-only mounted application artifacts in an isolated Compose project. A complete build and smoke test of the **stock final image** on a larger runner is still required. |
| Offline acceptance command | The updated CLI passed with 76–76, one approved URL alias selected, and successful combined and standalone Fetch fixtures. Four additional CLI checks using a substituted local transport exercised rejected Search hits, an approved alias, standalone Fetch success and standalone HTTP 403. The simulated provider content and credential were absent from output. |

## Reproduce offline

Use a separate checkout for verification. The repository includes tracked Windows dependency files, so a Linux `npm ci` changes that working tree. From the repository root, with the supported Node version and Docker available, run the following in Bash. Keep live provider configuration disabled.

```bash
export EVALUATION_APPROVED=false EVIDENCE_MODE=offline
npm ci --prefix frontend --no-audit
npm ci --prefix backend --no-audit
npm --prefix backend run db:generate
npm --prefix frontend run typecheck && npm --prefix frontend test && npm --prefix frontend run build
npm --prefix backend run typecheck && npm --prefix backend test && npm --prefix backend run build
(cd backend && node --import tsx scripts/deepseek-acceptance.ts --offline)
python3 backend/scripts/week5-migrations.py
bash backend/scripts/week4-demo.sh
python3 backend/scripts/secret-scan.py && bash backend/scripts/run-gitleaks.sh
npm --prefix backend audit --audit-level=high && npm --prefix frontend audit --audit-level=high
```

The migration rehearsal creates its own temporary PostgreSQL container. The existing demo script exports the committed backend, deploys its schema to a disposable loopback database named `room_week4_test`, runs the expanded PostgreSQL suite and scans for private markers. For the stock image and service gates use `STRUCTURE_BASE_REF=origin/main bash backend/scripts/ci.sh integration` from a **clean** checkout on an isolated Docker runner with sufficient disk.

## Windows PowerShell acceptance

Use Git and Node 22.12+ or 24.x. Run these commands in the PowerShell process where `DEEPSEEK_API_KEY` is already set. The variable name is the only credential input. The clone is disposable and uses a new directory. The first block runs entirely offline with respect to DeepSeek; Git and npm contact their usual public services.

```powershell
$roomCheck = Join-Path ([IO.Path]::GetTempPath()) ("room-week5-" + [Guid]::NewGuid())
git clone --quiet --single-branch --branch feat/member-4-week-5-evidence https://github.com/AYOU000/room-.git $roomCheck
if ($LASTEXITCODE -ne 0) { throw 'Week 5 checkout failed.' }
Set-Location (Join-Path $roomCheck 'backend')
git rev-parse --short HEAD
node --version
npm.cmd ci --ignore-scripts --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { throw 'Dependency install failed.' }
node --import tsx scripts/deepseek-acceptance.ts --offline
if ($LASTEXITCODE -ne 0) { throw 'Offline fixture failed.' }
```

**One optional paid scoring request.** The Windows scoring run above already passed. This command runs the fixed two-speaker library-hours sample through the frozen-buffer eligibility check and the actual scoring adapter. It prints only validated totals or a safe failure code. The live totals may differ from the fixture. The runner sends no account IDs and writes no database rows. Its single request has a 60-second timeout and no retry.

```powershell
if ([string]::IsNullOrWhiteSpace($env:DEEPSEEK_API_KEY)) { throw 'Process-scoped DEEPSEEK_API_KEY is absent.' }
node --import tsx scripts/deepseek-acceptance.ts --live-score
if ($LASTEXITCODE -ne 0) { throw 'Live score acceptance did not pass.' }
```

**Optional paid Search → Fetch check.** From the updated branch's `backend` directory, run this block to test search selection end to end. It makes one Search request and at most one Fetch within a shared 60-second budget, with no retries. A run that prints `NO_APPROVED_SEARCH_HIT` stops after Search. Use the selection counts above to interpret it. The standalone probe requires a separate invocation.

```powershell
node --import tsx scripts/deepseek-acceptance.ts --live-tools
if ($LASTEXITCODE -ne 0) { throw 'Live retrieval acceptance did not pass. Record the status and selection counts.' }
```

**Optional paid Fetch-only check.** Run this block independently in the same PowerShell session to check Fetch connectivity even if Search selected nothing. It makes exactly one provider request for the fixed IANA Example Domains page and validates a bounded, nonblank Markdown response. It skips Search and scoring. A pass establishes provider Fetch connectivity and response shape only. The combined check still needs its own successful live run.

```powershell
node --import tsx scripts/deepseek-acceptance.ts --live-fetch
if ($LASTEXITCODE -ne 0) { throw 'Standalone Fetch acceptance did not pass.' }
```

Record the date, branch SHA, mode, exit code and runner status/counts. Neither revised tools command has a reported live result yet.

## Remaining review

Member 1 should review the migration rehearsal against a restored deployment. Members 3 and 4 should review signed-in history, the archived-result presentation, and grounded explanations against representative debate topics. Member 5 should review provider terms, source and egress policy, consent and cost limits before any real speech leaves ROOM. Cross-device audio, production provider performance and open-domain factual accuracy were outside this offline acceptance.
