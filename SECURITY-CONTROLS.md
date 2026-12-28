# Member 5 security and operations matrix

ROOM SRS v1.1 • TEAM p. 6 • Integration review of 51c4661 with the Member 5 changes. See [acceptance tests](SECURITY-TEST-REPORT.md) and [remaining risks](SECURITY-FINDINGS.md).

| ID | Boundary and implementation reviewed | Evidence and residual work |
|---|---|---|
| SEC-01 | M1–4 validate route data, cookie and event inputs, cache entries and provider results. M5 supplies strict schemas, 16 KiB JSON and stable errors. | security, room route, transcript and provider tests plus reverse proxy rejection checks |
| SEC-02 | M1 binds database values. M3 renders text and parses cache data. M5 controls CSP, permissions and response headers. | SQL login refusal, markup returned as JSON, poisoned cache removed in Chromium |
| SEC-03 | M1 creates salted Argon2id hashes with 19 MiB, two passes and one lane. Legacy scrypt verification remains. | auth tests and SQL hash inspection. Benchmark on deployment hardware. |
| SEC-04 | M1 checks HS256 issuer, audience and expiration, rotates hashed refresh tokens and revokes families. The refresh cookie is HttpOnly, SameSite Strict, scoped to /api/auth and Secure in production. M2 checks membership before media grants. | Exact 900-second and seven-day boundaries, replay, logout and outsider denials pass. Public HTTPS cookie behavior remains open. |
| SEC-05 | M1 uses matching CSRF header and cookie plus allowed Origin. M2 authenticates event subscribers. M5 configures CORS, nginx and Caddy. | Missing CSRF, foreign HTTP and event origins refused. Public DNS and TLS pending. |
| SEC-06 | Five failed logins per account and 60 credential attempts per IP per 15 minutes. Ten creations per account hourly. Reads have separate account and IP limits. M4 serializes claims. | Auth, polling, concurrency and stack checks. Single-process counters reset after restart. |
| SEC-07 | M4 restricts retrieval to reviewed provider calls and selected URLs. Model output is schema checked. The server owns evaluation input and authorization. | Offline unsafe URL, citation and prompt tests. No live provider approval or guarantee of provider-side DNS or redirect handling. Keep external calls disabled. |
| SEC-08 | M5 generates ignored secrets, pins core images, audits lockfiles, scans source and isolates the runtime database account. | Current source scans and both audits pass. Historical credential rotation and inference dependency provenance remain operator gates. |
| OPS-01 | Compose waits for application-role access, migrations and LiveKit before API and proxy startup. The ASR profile is private and optional. | Four healthy core services. Optional model profile unverified here. |
| OPS-02 | PostgreSQL and ASR have internal networks. Local media defaults to loopback. TURN and public TLS configuration are documented in OPERATIONS.md. | Authenticated LiveKit service smoke passed. M2/M3/M5 need separate networks. |
| OPS-03 | Request IDs, category-only API events, restricted database logging, backup, isolated restore and restart reconciliation | Restore, privilege checks, repeat migrations and lost-input fixture pass. No high availability claim. |
| NFR-07 | M3 bounds browser cache lifetime. M4 purges temporary state. M5 inspects persistence and logs. | Synthetic transcript and prompt absent from SQL, PostgreSQL data and WAL. Live ASR and external retention need separate verification. |
