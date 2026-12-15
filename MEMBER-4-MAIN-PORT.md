# Member 4 integration into team main ? December 14, 2026

**Ready for review as an offline follow-up to PR #19. Real-debate automated scoring remains blocked on the independent ASR accuracy investigation.**

| Item | Verified value |
| --- | --- |
| Worktree | `C:\Users\Administrator\AppData\Local\Temp\room-member4-final-integration` |
| Local branch | `feat/member-4-capture-finalization-followup` |
| HEAD and verified origin/main | `8d2a105ee2e4909255e5ca02d7bd93c35aedec80` |
| Member 4 baseline | `766ef14`, 54 reviewed paths in the Documents backup |
| Backup SHA-256 | `084af782b9fec623323c78180d228705faa345d209e1d7a5e43275a9eed4c640` |
| Submission scope | 62 paths, one per line in [the manifest](MEMBER-4-SUBMISSION-FILES.txt) |

## Seven overlapping files

| File | Integrated behavior |
| --- | --- |
| `backend/src/app.ts` | Keeps main's signed raw-body webhook, authentication, global API limit and sensitive-route limit. Adds bounded IP and authenticated-user budgets for polling reads and wires in runtime startup. |
| `backend/src/room-routes.ts` | Supplies the consent notice on snapshots and delegates start to the runtime in production. Retains the team's lifecycle callbacks and finish route. |
| `backend/src/session-runtime.ts` | Preserves signed webhooks, presence reconciliation, disconnect grace and finalization retries. Begins capture shutdown before removing human peers. Restricts preparation grants, revalidates under the room lock and preserves audio-only startup. |
| `frontend/src/lib/auth-api.ts` | Preserves the team's cross-tab lock and shared in-flight refresh. Checks the current session before rotating or installing refreshed credentials. |
| `frontend/src/lib/room-api.ts` | Keeps the latest-token behavior and terminal reason. Adds one account-checked retry on 401 and exposes the server's retry delay. |
| `frontend/src/pages/DiscussionAudio.tsx` | Uses the team's microphone controls and shared audio hook. A room-scoped route owner keeps the same local track across the lobby-to-debate transition. |
| `frontend/src/pages/LobbyPage.tsx` | Retains navigation to the live debate and terminal transcript cleanup. Stable consent metadata and bounded polling/backoff keep Ready usable. |

The other 47 baseline paths applied directly. Subsequent integration edits include tests, the membership recheck, and documentation. The eight paths added to the baseline manifest are the route definitions, audio hook, new session audio layout, debate page and its test, PostgreSQL lobby acceptance, migration compatibility test, and this report. The signed-in dashboard creates and joins real rooms. Sample invites belong to the preview. [Dashboard invitation status](DASHBOARD-INVITATION-STATUS.md)

## Debate startup and termination

The creator starts a waiting room with a valid invitation, two ready members, current consent, and both microphones connected with server observations no older than five seconds. The optional transcription profile adds a preparation barrier. Only microphone publication is granted during preparation. Two ready recognizers and recent frames from both slots are required before the timer starts. The final database transaction checks the same slot owners, settings and session. A replacement guest requires fresh preparation. A failed capture barrier revokes the grants and leaves the timer stopped.

The core deployment can start a consented audio-only debate when `WHISPERLIVEKIT_URL` is empty. Without capture the evaluation input is ineligible. For transcription, enable the Compose `transcription` profile, provision the existing compatible local model, and set the backend URL to `ws://transcription:8000`. Browser microphone permission, a secure browser context and a reachable LiveKit address are still required. The Windows networking override is machine-specific. [Windows LiveKit networking](WINDOWS-LIVEKIT-NETWORKING.md)

The lobby and live room share a single microphone connection for the same user and room. The live page gets up to five seconds to bind its first authoritative snapshot on handoff. Changing room or account releases the old connection. The terminal state stops the mic. On manual finish or timer expiry the backend begins the bounded capture drain before removing human participants, then completes the team's finalization path. Capture completeness and the minimum of 50 final recognized words per speaker still gate evaluation.

## Integrated verification

| Check | Result |
| --- | --- |
| Backend `npm run typecheck`, `npm run build`, `npm test` | Passed. Application and test TypeScript compiled. 277 tests across 21 files. |
| Frontend `npm run build`, `npm test` | Passed. TypeScript and Vite production bundling succeeded. 142 tests across 26 files. |
| PostgreSQL evaluation regression | All 10 tests passed on a fresh migrated database with synthetic accounts and fixture providers. |
| PostgreSQL lobby acceptance | Passed. Includes concurrent joins, cancellation, fresh microphones, rejection of a changed slot owner, and server timer activation. |
| Migration upgrade fixtures | Clean, scoring-only and history-only databases each passed deployment twice and applicable data-preservation assertions. Updated an obsolete expected count of 11 to check the exact migration names. The fixture used a container command adapter on Windows. |
| Browser media regressions | Simulated LiveKit grant, token rotation, mute/unmute, one track and one media-token request across actual app routes, release on finish. |
| Deployment | Compose resolved with disposable placeholders and the offline debug overlay. Verified optional transcription, internal ASR network, no published ASR port, read-only container, guard and health check. Both provider approval flags were false. |
| Packaging and dependency checks | Built the guard's actual final instructions on a cached dependency runtime with network disabled. Packaged bytes matched the checked-out source by SHA-256. Verified the non-root user and guard entrypoint. Backend and frontend direct dependency versions matched the team's lockfiles. |

An intermediate parallel run hit Vitest's five-second deadline in the 30-minute simulated polling case. The complete backend suite passed in isolation at the original timeout, including the final run. No runtime limits or eligibility thresholds were changed to obtain a pass.

## Submission boundary and remaining work

Review the [62-file manifest](MEMBER-4-SUBMISSION-FILES.txt) on the follow-up branch. The original 54 allowlisted files still match the verified backup byte-for-byte and the original index hash matches the pre-port value. Test containers used read-only source mounts and disposable PostgreSQL storage. The protected trees, live installation and production data were outside the tests. The local Docker test images remain available for reuse. The integration is unstaged and uncommitted.

The tests used fixture providers and simulated browser media. No physical microphone debate, cold registry rebuild, production rollout, or real scoring acceptance was performed. The offline packaging run exercised the final image stage. Fully reproducible cold builds still depend on pinning transitive ASR build inputs. Keep `EVALUATION_APPROVED=false`, `EVIDENCE_LIVE_APPROVED=false` and `EVIDENCE_MODE=offline` during review. The ASR model, recognition settings and benchmark were outside this port's investigation. PR #19 is already merged. After review, this work belongs in a new follow-up PR against main.
