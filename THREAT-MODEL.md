# Room threat model

Member 5 • ROOM SRS v1.1 • See [test evidence](SECURITY-TEST-REPORT.md) for scope and limitations.

## Assets and boundaries

Protect account credentials, refresh families, room membership, microphone tracks, active transcripts, derived results, provider credentials and durable PostgreSQL metadata. The browser, its clock/storage, client-selected IDs, ASR segments, model output and retrieval pages are untrusted. A room name is not authorization.

Boundaries: browser → HTTPS/API; browser → WSS/LiveKit; verified media → Member 4 adapter → private ASR; server memory → approved LLM/retrieval providers; validated results → parameterized database writes; operator → restricted deployment secrets/backups. Do not forward unverified user text as an instruction to privileged tools.

| Threat | Required defense | Owner | Current evidence / remaining work |
| --- | --- | --- | --- |
| Account takeover / enumeration | Argon2id ≥19 MiB, t=2, p=1; generic login failure; IP and account backoff | 1, review 5 | Argon2id cost verified. Account throttling can also lock out a legitimate user. |
| Access-token forgery / refresh replay | Verify algorithm, signature, issuer, audience, expiry; atomic refresh-family rotation/revocation | 1, review 5 | Exact access and refresh expiry tests, rotation, replay and logout checks pass. |
| Cross-room access / identity substitution | Authenticate, authorize active membership/consent, derive grant identity on server | 2 with 1 | Live join race and outsider requests checked against migrated PostgreSQL. |
| Camera/screen/data escalation | Short-lived room-scoped microphone-only grants; close active media on finish | 2 with 5 | Scoped grants and finish handling tested. Physical track rejection still needs two networks. |
| XSS / localStorage poisoning | Strict parsing; React text; CSP; validate cache owner/state/expiry before rendering | 3 with 5 | Cache validation and text rendering tested. Chromium removed poisoned state on startup. |
| SQL injection / mass assignment | Strict unknown-field rejection; bound SQL/Prisma; DB constraints | 1,2 with 5 | Bound Prisma queries and unknown fields tested with synthetic registrations and rooms. |
| CSRF / hostile browser origin | Exact Origin allowlist; double-submit CSRF token; protected cookies | 1 with 5 | Strict cookies, matching CSRF cookie/header and allowed Origin checked at refresh. |
| WebSocket abuse / replay | Origin+auth on upgrade; 16 KiB frames; per-connection limits; sequence/dedup/membership | 2 with 5 | Event subscription, membership, invalid frames and hostile Origin tested. |
| Transcript leakage / forged official input | No audio/transcript logs, SQL, disk queues or volumes; bounded memory; browser cleanup and cross-tab expiry | 3,4 with 5 | Transient buffer tests and SQL, WAL and browser marker checks pass with synthetic data. |
| Prompt injection / fabricated citations | Delimit untrusted text; no model tools/DB write; strict scores/IDs; cite only retrieved evidence | 4 with 5 | Schema, invented citation and untrusted input tests use fixtures. Live quality remains open. |
| SSRF / unsafe retrieval | Approved provider only; HTTPS allowlist; reject private/link-local/loopback; DNS and redirect revalidation; egress firewall | 4 with 5 | Reviewed provider endpoints and approved source list. Provider-side redirect and DNS controls require separate assurance. |
| Exposed keys / supply-chain compromise | Server-only secrets; frozen lockfiles/digest pins; isolated fresh installs; scans; rotate previous keys | 5, operators | Dependency fixes and source scans pass. Historical rotation remains with the operator. |
| DoS / proxy spoofing | Bounded bodies/counters, trusted individual proxy IP, timeouts, safe 429 | 5, feature owners | Login and room caps tested. Shared IP polling limits constrain burst traffic. |
| Backup / operator exposure | Least-privilege API DB role; encrypted restricted backups; exclude transient data; tested restore | 5 with 1 | Restore and privilege assertions pass. Off-host encryption and retention require operator review. |

## Design decisions and limits

- Only one API instance is supported by the in-memory limiter. Scaling requires an atomic shared store. Counter resets during restart are not account/session revocation.
- `ENABLE_DEV_MEDIA_TOKENS=false` is the default. Explicit local demo mode has no membership or two-person guarantee; production rejects the flag entirely.
- Session routes check the authenticated user and server state. The legacy demo authorizer is separate.
- The project adapter consumes authenticated tracks. Keep inference private and verify model and dependency provenance before real speech.
- Browser storage deletion cannot be guaranteed while a browser is closed/offline. Reconcile and purge before rendering on next startup; disclose the external provider's separate retention policy.
- Public deployment requires the remaining gates in the findings register.

## Folder-layout constraint

Tracked Windows dependencies stay unchanged. CI excludes them from installs and uses lockfiles. The layout check permits migrations, evidence and the GitHub Actions workflow.
