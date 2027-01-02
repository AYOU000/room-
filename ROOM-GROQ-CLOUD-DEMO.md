# ROOM Groq cloud demo
Use the existing server-authoritative per-track PCM capture and evaluation worker. Local WhisperLiveKit and existing provider profiles remain unchanged. A small Groq speech adapter sends at most 30 seconds of mono 16 kHz PCM in a WAV multipart request to the reviewed fixed endpoint. It emits validated timestamped finals using the existing adapter interface. No audio files or provider payloads are persisted or logged; failures mark capture incomplete. Groq GPT-OSS 120B uses the existing validated pseudonymous score schema. Both participants must accept privacy-groq-v1 before cloud audio starts. Previously consented running sessions cannot silently start cloud capture. Render opts in via ROOM_GROQ_ENABLED and the server-only GROQ_API_KEY; no paid tiers, no retrieval/evidence, no new migrations. Existing laptop setup is unaffected. Compared with self-hosting Parakeet (too much CPU/RAM) and multiple APIs (more accounts and privacy surfaces), Groq free gives a single reviewed API key within quota; rate limits may make scoring unavailable.

# ROOM Groq cloud implementation
**Goal:** Enable opt-in Groq audio and evaluation in the separate hosted demo.
**Architecture:** Per-speaker bounded PCM chunk adapter with timestamp checks, fixed Groq endpoint and explicit provider-specific consent. Existing scoped server evaluation and transcript buffer are preserved.
**Stack:** Node, TypeScript, React, Render.
**Spec:** this document.
- Test missing approval/credentials/consent, fixed evaluation endpoint/model and schema, 30s WAV and offset times, silent PCM, rate limit and invalid timing.
- Implement in backend/src/groq-transcription.ts and evaluation-provider.ts; integrate only with matching consent in session-runtime.ts.
- Add server and client consent schema and versioned disclosure tests; preserve old consent versions.
- Gate Render startup on explicit opt-in, strip secret from nginx, keep evidence disabled.
- Run complete backend/frontend test suites, compile, startup smoke, CI; use synthetic input for live smoke, verify deployment.
