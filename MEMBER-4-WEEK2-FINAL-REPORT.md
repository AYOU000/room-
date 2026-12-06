# ROOM · Member 4 · Week 2 final report

## Objective and baseline

Connect two authenticated browser microphones to real speech recognition, retain account identity across the media bridge, and measure recognition and delivery. The baseline is the supplied *ROOM Software Requirements Specification* v1.0, pp. 2, 4–5, 8, 10–11, and *Team Roles and Responsibilities* v1.0, pp. 3–5, 7. Both originals are dated 25 October 2026. The roles guide assigns work by responsibility. The Week 2 boundary below follows the submission brief.

NFR-03 proposes p95 one-way audio below 400 ms and final text displayed within 5 seconds of utterance end, with RTT at most 100 ms and packet loss below 1%. The specification gives no word-error-rate threshold. AT-03 separately requires two networks. This report covers one room on one host.

## Requirements and acceptance checklist

| Acceptance item | Classification | Observed evidence |
|---|---|---|
| Authenticated LiveKit capture · FR-04, FR-09, INT-03 | Completed and verified | Two signed fixture principals joined the lobby, completed consent and microphone preflight, and obtained active microphone grants. The hidden ASR subscriber used an active-session grant. |
| LiveKit-to-WhisperLiveKit streaming | Completed and verified | The production RTC subscriber opened a separate 16 kHz mono PCM stream for each authorized microphone. |
| Real model-backed recognition · FR-14 | Completed and verified | Faster Whisper CPU inference produced intelligible, distinct words on both tracks. The pinned four-file Tiny English bundle passed SHA-256 verification. |
| Two simultaneous streams · AT-05 | Completed and verified | Each account's expected marker appeared under its own identity on both browser panels. |
| Browser microphone integration · FR-09, AT-03 | Implemented but not fully verified | Two separate Chromium processes used the real getUserMedia, publication and playback paths with file-backed microphones. Physical microphones, permission prompts on actual devices and separate-network calling remain a joint M2/M3/M5 demonstration. |
| Provider disconnect and recovery · NFR-06, ASR portion of AT-08 | Completed and verified | Stopping and restarting the model service during the debate yielded new attributed segments from both existing publications. The session retained degraded capture status. |
| Recognition accuracy and latency · NFR-03 | Completed and verified for the specified fixture | Synthetic English samples and local browser timing only. |

## Architecture and implementation

Member 2's lobby issues preflight and active grants. The backend checks membership, readiness, consent and the server deadline. A separate hidden subscriber accepts the two members' audio microphone publications. Each reader supplies 20 ms mono PCM16 frames to the provider. Final ASR times are anchored to the first received frame for that provider stream. The transport requests final results and uses provider pause detection to release committed words during silence.

| Component | Responsibility |
|---|---|
| `backend/src/session-runtime.ts` | Authorizes grants, opens the capture, retains the M2 grant and publication mapping APIs, and sequences events. |
| `backend/src/livekit-transcription.ts` | Filters RTC publications, normalizes audio and time, cancels obsolete readers, and reconnects failed recognition streams with 1–8 second backoff while the publication remains active. |
| `backend/src/transcription-adapter.ts`, `whisper-livekit.ts` | Bind frames to accounts, validate provider finals, limit transport buffering and bound the terminal drain. |
| `frontend/src/pages/DiscussionAudio.tsx`, `LobbyPage.tsx` | M2/M3 microphone preflight, active publication, countdown and finish controls share the real lobby with the transcript panel. |
| `infra/WhisperLiveKit.Dockerfile`, `docker-compose.yml` | Private inference service with offline model loading, read-only model mount and container logging disabled. |
| `backend/scripts/measure-transcription.ts`, `transcription-browser.py`, `transcription-timing.js` | Generate known speech, compute word errors, drive two browsers and measure the display boundary. The browser inputs and temporary credentials are disposable. |

## Verification and measurements

Host allocation was two CPU cores and 8 GiB RAM on AMD EPYC 9V74, with no GPU used. The probes used LiveKit 1.13.11, WhisperLiveKit 0.2.26, Faster Whisper, Chromium 156.0.8078.79 and FFmpeg 7.1.5. The provider finished model startup before the fixture began. The warmup audio file was disabled. The acceptance model was SYSTRAN faster-whisper-tiny.en revision `0d3d19a32d3338f10357c0889762bd8d64bbdeba`.

The direct transport probe plays FFmpeg Flite voices at real time in 20 ms frames. It appends four seconds of silence and closes the stream. Word error rate uses word edit distance divided by reference words, pooling counts across voices. Case and punctuation are ignored. Direct timing uses a monotonic clock from the end of the synthesized audio file to receipt of its last final. It excludes WebRTC and rendering.

| Direct fixture | Reference → recognized final | Word errors | Clip length | Clip end to last final |
|---|---|---:|---:|---:|
| SLT | “The library has lots of books” → “The library has lots of books.” | 0 / 6 | 1,830 ms | 2,399 ms |
| RMS | “City parks are open to everyone” → “pity parks are open to everyone.” | 1 / 6 | 2,580 ms | 2,386 ms |

**Pooled WER was 8.33% (one substitution in 12 reference words).** Before enabling pause detection, the same direct fixture produced the same word error and last-final delays of 4,446 and 4,024 ms. The submitted container image also recognized both expected markers in independent concurrent streams.

| Browser fixture | Sender to opposite decoded audio | Utterance end to own panel | Utterance end to peer panel |
|---|---:|---:|---:|
| SLT | 54 ms | 3,635 ms | 3,639 ms |
| RMS | 36 ms | 2,770 ms | 2,771 ms |

The browser probe generated a single utterance per active microphone after six seconds of silence. A Web Audio analyser sampled the sending and decoded receiving tracks roughly every 10 ms. Both processes used the same host clock. A render-frame observer recorded the last visible final for each speaker during a 25-second window. Source and receiver onset measure media transit through decoding. Physical sound-card and loudspeaker delays are outside this probe. Browser recognition included “The library has lots of books.” and “The city parks are open to F-3-1.” The latency probe uses the last rendered final even when the model substitutes words.

The observed maximum selected-pair RTTs were 37 and 78 ms. The receivers reported 244 and 210 packets with zero losses. Nearest-rank p95 for these **two** audio observations was 54 ms. All four display observations were below five seconds. NFR-03 passed for this one local fixture. The larger deployment distribution, physical hardware, multiple networks and NFR-01 five-room load target remain unverified.

## Problems resolved and remaining dependencies

The isolated container's advertised ICE route failed the first browser preflight. Running the server binary from the pinned LiveKit image on loopback let both browsers and the native subscriber share a routable address. The native RTC client also attempted to use the external HTTP proxy for local signaling. The acceptance processes used local endpoints and direct loopback signaling. No cross-network or TURN result follows from that setup.

The previous transport could hold the end of an utterance until stream close. In a matched provider probe, the complete library phrase arrived 2.18 s after clip end with pause detection enabled. With it disabled, the first two words arrived at 1.51 s and the remaining words arrived on close at 10.04 s. A provider failure previously abandoned its still-published track. Recovery now creates a fresh reader and provider clock and preserves the gap in the official capture.

M5 review remains due for model provenance, runtime dependencies and deployment. M2/M3/M5 own the separate-network audio demonstration. M1's production identity UI and shared sign-out handoff remain external to this fixture. Two short synthetic English phrases cannot establish population accuracy, accent fairness or five-room capacity.

## Evidence and reproduction

Pause detection and recovery are in `90feb2b`. The original implementation is at `2ea64dc`, the earlier model-backed acceptance at `d2c5da3` and `cc760c4`. The integration merge `ed54d52` preserves Member 4 history and upstream PRs #9 (`dc77e5e`) and #10 (`b547629`). Run the pinned model verifier and start the private provider as described in the evidence document. With a reachable local provider, run the following from the backend directory.

```sh
WHISPERLIVEKIT_URL=ws://127.0.0.1:18725 node --import tsx scripts/measure-transcription.ts
```

The Week 3 report gives the shared browser fixture prerequisites. Add `--timing` to that script for the NFR-03 probe. [Existing evidence](MEMBER-4-WEEKS2-3-EVIDENCE.md) · [Browser fixture and integration report](MEMBER-4-WEEK3-FINAL-REPORT.md)
