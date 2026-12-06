# Pull request draft for team review

**Title**
Integrate authenticated final-only transcription and verify Member 4 Weeks 2–3

**Base** · `AYOU000/room-:main`
**Head** · `YSN-lee/room-:member-4/transcription-ai`

## Description

Integrates the lobby admission and live discussion changes from PRs #9 and #10 with Member 4's transcription branch. The active lobby displays server-owned final transcripts attributed to authenticated LiveKit microphone owners. Paused speech can finalize while the session remains active. Recognition resumes on the existing publications after a provider outage, and the canonical buffer retains the capture gap. Backend restart makes lost input unavailable. The client reconciles snapshots, protects final text and marks overlapping speaker ranges.

## Verification

- 107 backend tests and 28 frontend tests passed. Both TypeScript checks and production builds passed.
- The two npm audits and the scan of all 87 installed Python packages in the final ASR image reported zero known vulnerabilities.
- Isolated Compose health and privacy smokes, backup/restore, AT-02 admission and model-backed speech tests passed.
- Two Chromium processes exercised signed account grants, microphone preflight and publication, live text, reconnect, provider and API restart, rejected reads/writes, local sign-out and confirmed finish.
- Direct two-utterance WER was 8.33%. Local one-way audio observations were 36 and 54 ms. The four final-display observations ranged from 2.770 to 3.639 s.

## Review requested

M2/M3 should review the lobby, media grants and event/snapshot integration. M1/M3 own production login/logout, the required browser cache and cross-tab cleanup. M2/M3/M5 still need separate-network physical microphone acceptance. M5 should review model provenance, provider handling and deployment privacy. The changes and measurements are limited to Weeks 2 and 3.

[Week 2 report](MEMBER-4-WEEK2-FINAL-REPORT.md) · [Week 3 report](MEMBER-4-WEEK3-FINAL-REPORT.md) · [Evidence history](MEMBER-4-WEEKS2-3-EVIDENCE.md)
