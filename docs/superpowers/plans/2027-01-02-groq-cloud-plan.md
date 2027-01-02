# ROOM Groq cloud implementation
**Goal:** Enable opt-in Groq audio and evaluation in the separate hosted demo.
**Architecture:** Per-speaker bounded PCM chunk adapter with timestamp checks, fixed Groq endpoint and explicit provider-specific consent. Existing scoped server evaluation and transcript buffer are preserved.
**Stack:** Node, TypeScript, React, Render.
**Spec:** docs/superpowers/specs/2027-01-02-groq-cloud-design.md.
- Test missing approval/credentials/consent, fixed evaluation endpoint/model and schema, 30s WAV and offset times, silent PCM, rate limit and invalid timing.
- Implement in backend/src/groq-transcription.ts and evaluation-provider.ts; integrate only with matching consent in session-runtime.ts.
- Add server and client consent schema and versioned disclosure tests; preserve old consent versions.
- Gate Render startup on explicit opt-in, strip secret from nginx, keep evidence disabled.
- Run complete backend/frontend test suites, compile, startup smoke, CI; use synthetic input for live smoke, verify deployment.
