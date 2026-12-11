# Member 3: client design and acceptance evidence

11 December 2026. Branch `fix/m2-complete`. Synthetic accounts and topics only.

## Route map (M3-W1)

| Route | Page | Signed out | Signed in |
| --- | --- | --- | --- |
| `/` | Home | public | public |
| `/login`, `/account` | Accounts | register, sign in | profile, sign out |
| `/dashboard` | Dashboard | labelled sample preview | own stats, recent debates, create and join |
| `/lobby` | Lobby | sign-in prompt | create, join, consent, ready, start |
| `/room/:roomId` | Debate room | sign-in prompt | timer, microphone, live transcript, end |
| `/sessions/:sessionId/result` | Official result | sign-in required | participants only |
| `/results/:sessionId` | Result link | labelled sample preview | redirects to the official result |
| `/history` | History | labelled sample preview | own debates only |
| `/lobby/preview`, `/room/preview` | Design previews | sample data | sample data |

## Consent text (draft for team review)

The lobby shows this before the Ready button and requires a tick:

> One timed discussion with both microphones available. AI feedback can be wrong. Transcripts are temporary; speech text may be processed by external transcription and AI services. With external scoring enabled, the selected provider receives speech text under its own retention policy. While a debate is live this browser keeps a temporary copy of the transcript; it is deleted when the debate ends or you sign out and expires 5 minutes after the end, but cannot be deleted while the browser is closed. Scores, feedback, claim paraphrases and source citations remain in private history.

Open for review: the server's consent version stays `privacy-v1` / `privacy-evidence-v2`, although the sentence about the browser copy is new. M1/M4 should decide whether that needs a new version.

## Cleanup checklist (FR-16 to FR-18)

Cache key `room_transcript_v1:<account>:<session>`, at most 1 MiB, written only while the server reports the debate active.

| Trigger | What happens | Verified by |
| --- | --- | --- |
| Debate ends (button, timer, disconnect, failure) | entry removed in each open client | component test; two real browsers (button) |
| Sign out | all entries removed, other tabs signed out | unit test; real browser, two tabs |
| Account switch | other accounts' entries removed | unit test |
| Startup / every 15 s | expired, forged, malformed or misfiled entries removed | unit test; real browser (startup) |
| Sign-in after the browser was closed | server is asked; entry removed if the debate is over | code review only |
| Storage blocked or full | warning shown, audio and live text continue | component test; real browser (blocked) |
| Reconnect | server snapshot replaces the cached copy | component test with a fake socket |

A cancelled room never had a live transcript, so there is nothing to remove. Nothing can delete data while the browser is closed.

## Browser evidence (M3-W4, M3-W5)

Chromium 158, Playwright 1.63, real API and PostgreSQL 16, desktop and 360 px width. **LiveKit was faked and the session was switched to active in the database, so no audio was exercised.**

- Keyboard only: create, join, consent, ready, end debate.
- Both browsers showed the server deadline (within 1 s) and a reload kept it.
- Home, dashboard, lobby, history, room and result pages: no horizontal scroll at 360 px.
- History matched `GET /api/history`; the result link opened the official result.
- Found and fixed: after a reload, signed-in users briefly saw the sample dashboard and lost typed input.

Automated: `npm test --prefix frontend` (124 tests), including transcript cache, text rendering and signed-in dashboard.

## Reproducible error cases

| Case | Expected |
| --- | --- |
| Wrong invite code | "invalid" message, nothing joined |
| Wrong password | field message |
| Cookies cleared, then reload | sign-in prompt |
| Media server unreachable | "Audio connection failed", page stays usable |
| Recognition unavailable | "Degraded" transcript banner |
| localStorage blocked | warning that no temporary copy is kept |

## Not done

Firefox and Safari on iOS (downloads were blocked on the test host), a live-audio run, and review by the other members.
