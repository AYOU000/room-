# Member 4: Week 5 / Week 6 regression fixes

Date: 2026-12-10. Branch: `feat/member-4-week-5-evidence`; PR #19 context;
baseline commit `766ef14`. Work is local and uncommitted. No push or merge.

## 1. Lobby flicker and readiness

Reproduced against the existing Windows Docker deployment with a synthetic
account and waiting room. `week56-smoke.cjs` failed on the baseline with:

```text
HTTP and WebSocket consent must agree
actual: undefined
expected: privacy-evidence-v2
```

`room-routes.ts` decorated HTTP responses with the evidence consent version.
`session-runtime.ts` broadcast raw service snapshots without that field, and
the strict event schema did not accept it. The lobby includes the consent
version in its settings signature. Alternating HTTP polls and live snapshots
therefore hid/showed the processing notice and repeatedly cleared consent,
disabling Ready. This was a snapshot-contract bug, not an evidence-provider
request or a React timer issue.

All HTTP snapshot responses and WebSocket snapshots now explicitly carry the
configured version, using the same application configuration. The event schema
accepts both supported versions. The frontend retains a known notice when an
older event server omits the metadata, but still clears consent on an explicit
version, topic, duration or room change. Token rotation no longer clears the
lobby. Regression tests alternate legacy and current snapshots and verify
that the checkbox and Ready remain usable.

## 2. Polling and rate limits

Previously, a two-second poll consumed 450 requests per 15 minutes per client
against the default global budget of 60. Two participants behind one IP could
consume it in roughly one minute. The inspected local deployment had a
temporary `RATE_LIMIT_IP_MAX=3000`; this is not the fix.

The general limit remains **60 requests / 15 minutes / IP** by default, including
authentication, invitations and mutations. Only GET room snapshots, session
results and transcript snapshots use separate limits:

| Boundary | Limit | Purpose |
| --- | --- | --- |
| Before authentication | 120 reads / minute / IP | Bounds anonymous and invalid-token traffic |
| After verified authentication | 60 reads / minute / account | Bounds an account across rooms and tabs |

Route authorization and membership checks still run. A bearer-looking header
does not grant an exemption. Both buckets are bounded in memory, return 429
with Retry-After, and use the existing trusted-proxy policy. These remain
single-process limits; multiple replicas require a shared atomic store.

Lobby fallback polling runs every five seconds and skips HTTP while live
snapshots have arrived within ten seconds. On failures it backs off to sixty
seconds and honors longer Retry-After values. Results polling also backs off
and respects Retry-After, including online events. Terminal authorization
failures stop polling. An advancing-clock test covers two participants polling
for thirty minutes (720 successful reads). This is simulated elapsed time,
not a thirty-minute wall-clock soak.

## 3. Transcription quality and scoring fairness

The running service uses WhisperLiveKit 0.2.26, LocalAgreement and faster-whisper
with the existing local model. Installed source inspection found:

- VAD and VAC default on; the running command does not disable either.
- `FasterWhisperASR.transcribe` explicitly uses `condition_on_previous_text=True`,
  word timestamps and beam size 5, with prior text also passed as an initial prompt.
- The adapter previously admitted any nonempty string and minted a new segment
  ID for every final response, including punctuation and repeated deliveries.
- The scoring eligibility check counts word-like tokens (minimum 50 per member),
  but does not establish that recognized words were actually spoken. Repetition
  can inflate that count. Verified attribution means microphone ownership,
  not transcription accuracy.

The adapter now ignores punctuation/symbol-only output after validating timing,
and drops adjacent identical deliveries with identical text and timestamps.
Scoring input independently excludes punctuation-only text. Tests preserve
Chinese, Arabic, accented text, numbers and legitimate repeated words at
different timestamps. No phrase blacklist, accent filter, or score penalty was added.

**Remaining limitation:** plausible hallucinations and repeated phrases at
different timestamps cannot be distinguished reliably from genuine speech by
these checks. This work does not claim to solve hallucination or certify score
fairness. No representative microphone/audio corpus was supplied or recorded.
Paid scoring remains disabled in the debug deployment.

The [upstream faster-whisper decoder documentation](https://github.com/SYSTRAN/faster-whisper/blob/master/faster_whisper/transcribe.py)
describes previous-text conditioning as a possible source of repetition loops
and provides silence/hallucination controls. This supports a hypothesis, not
proof of the cause of any particular recorded utterance. The installed wrapper
hardcodes conditioning, so simply adding a guessed CLI flag would not be a
verified fix. Do not patch installed packages or replace downloaded models.

Next acceptance work: a small consented local fixture set covering silence,
background noise, short pauses, natural repetition and multiple languages;
compare word errors, invented words, repeated output and latency before and
after a supported wrapper change. Verify that low-confidence capture withholds
scores rather than penalizing a participant. Keep scoring providers disabled
throughout these ASR experiments.

## 4. Result-page authentication

Local access tokens expire after 900 seconds; refresh tokens last seven days.
The application previously refreshed only when no in-memory session existed.
The result reader treated its first 401 as terminal, so time spent in the lobby
plus a debate could surface as an unexpected result-page sign-in request.

Protected room/result requests now attempt the existing CSRF-protected cookie
refresh once on 401, then retry once. Concurrent requests share one refresh
operation so rotation does not cause replay revocation. A delayed refresh cannot
overwrite logout or a different account. Aborted requests do not replay.
403/404/429/5xx responses do not trigger token refresh, and rejection of the new
token does not loop. Access-token TTL, cookie flags, revocation checks and
membership authorization are unchanged. Refresh coalescing is within one tab;
cross-tab cookie-rotation coordination is still a separate concern.

## Validation and environment

Targeted backend regressions: **158 tests passed** across polling/security,
room contracts/routes, auth, evaluation, transcript buffer, Whisper transport
and transcript quality. **29 frontend tests passed** across lobby, result view
and request refresh, including rendering a result after token expiration.
Backend source/test typechecks and frontend TypeScript /
production build passed. The frontend build retains its existing large-chunk
warning. No unrelated broad test or provider acceptance run was required.

The local backend lacked generated Prisma client files and the frontend had no
installed test runner. Tests therefore used Docker's existing dependency layers
with read-only source mounts and `--network none`. No local dependency installation
or Prisma generation was performed. Initial harness failures from the missing
local Prisma client and Docker's production NODE_ENV were corrected by running
the isolated test container with `NODE_ENV=test`.

Exception to the intended no-dependency-directory-write workflow: the initial
local Vitest attempt generated an ignored test cache under
`backend/node_modules/.vite`. It was left unstaged, not reverted or deleted;
all subsequent tests ran in Docker. No tracked dependency file was edited by
this work, installed, staged, reverted or deleted.

The existing Compose project is `room-member4-acceptance`. Only its backend and
frontend are rebuilt/recreated for validation. Postgres, LiveKit, transcription,
models, volumes and local configuration are preserved. The synthetic smoke test
creates an account and cancels its temporary room; these small test records
remain in the existing database. It never starts media, transcription or scoring.

Use the debug override **last** to keep paid evaluation and retrieval disabled
and validate the default general limit without editing `.env` or `.local`:

```powershell
docker compose -p room-member4-acceptance -f docker-compose.yml -f .local/compose-media.yml -f infra/compose.debug.yml up -d --no-deps --no-build backend frontend
Get-Content -Raw backend/scripts/week56-smoke.cjs | docker exec -i room-member4-acceptance-backend-1 node
```

The smoke test checks provider-disable switches, HTTP/WebSocket consent parity,
the authenticated read cap, Retry-After, Ready after read exhaustion, and real
expired-token/refresh behavior. It is intentionally a bounded burst test; allow
the one-minute IP read window to reset before repeating it.

Final smoke outcome on the rebuilt local backend: **PASS** for consent parity,
60 reads/minute followed by bounded 429, Ready after read exhaustion, and real
expired-token/refresh behavior. Backend and frontend passed Compose health
checks. UI regressions were exercised in jsdom; no new manual microphone or
two-browser audio acceptance run was performed.

Do not omit the debug override during further debugging: unchanged local
configuration still contains the previously approved provider settings.
Tracked `node_modules` modifications are excluded from review and untouched.
No files have been staged or committed. Separate notes:
[Windows LiveKit networking](WINDOWS-LIVEKIT-NETWORKING.md) and
[dashboard invitation status](DASHBOARD-INVITATION-STATUS.md).
