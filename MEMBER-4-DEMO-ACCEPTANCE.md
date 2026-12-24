# Member 4 acceptance checklist · December 17, 2026

**Current verdict.** Local synthetic acceptance passed. Physical two-computer acceptance is pending. Ordinary scoring and live evidence remain disabled. The [technical report](MEMBER-4-FINAL-READINESS.md) records release limitations and prior scored runs.

| Check | Observed result on the reviewed deployment |
| --- | --- |
| Services and storage | Five healthy long-running services. Only the API and frontend were replaced. Database, volume, LiveKit and transcription service preserved. All 12 migrations applied, including `20261210120000_finalization_webhooks`. No live migration was needed. |
| Authentication and invitation | Local secret length check passed. Two distinct accounts registered, cleared their cookies, logged in, created and joined one room through the same-origin API. Both browsers refreshed their sessions. A missing auth service can leave registration and login routes unmounted even with healthy containers. Reuse the private setting. |
| Browser startup | Edge 159 in two isolated profiles. Both consented to privacy-evidence-v2, became ready, connected to signaling, passed audio preflight and started with matching clocks. HTTP on localhost is the development browser origin. |
| Media and labels | Generated speech, 65,740 ms PCM each. UDP and positive inbound audio energy in both profiles. 18 live rows per view and verified segments for both owners. No physical sound quality claim. |
| End and freeze | USER_END. 11 and 24 ms startup delays, 64 and 70 final words, 19 segments. Complete, frozen and eligible. No gaps, pending jobs or timeouts. Drain 1,451 ms, end-to-freeze 1,492 ms. This pass meets the five-second limit. A strict upper bound remains unproven. |
| Result access | Both signed-in accounts read the same PROVIDER_DISABLED result with no scores. Both views rendered evaluation unavailable. This is separate from the earlier synthetic live DeepSeek pass with 49/100 and 45/100 and offline evidence. |
| Approval gates | EVALUATION_APPROVED=false, EVIDENCE_LIVE_APPROVED=false and EVIDENCE_MODE=offline. Keep all three settings. No new paid call. |
| Physical test | **Pending.** Teammate PC, LAN firewall and ICE path, real two-way audibility, room acoustics, speaker labels, capture and both result screens still require observation. Cross-network AT-03 is a separate test. |

## Starting the existing demonstration host

Use Docker Desktop with the existing project `room-member4-acceptance`. In **your API PowerShell on the host**, open the extracted reviewed two-PC demo folder and run the following. The helper is distributed separately from Git.

```powershell
node .\Start-ROOM.cjs
```

The default path checks image IDs, offline flags, Wi-Fi, port forwards, migration, signing-secret length and service health. It starts stopped services as needed. It cannot provision a fresh host. Never reset the database for this check. If the Wi-Fi changes, follow the separate two-PC instructions before reconnecting. Avoid exposing the application, ASR or database to the LAN.

## Quiet deployment verification

In **your API PowerShell on the host**, open the reviewed repository root. The following check uses existing Compose labels to locate the private deployment folder. It prints no expanded settings and recreates no services.

```powershell
$review = (Get-Location).Path
$labels = docker inspect --format '{{json .Config.Labels}}' room-member4-acceptance-livekit-1 | ConvertFrom-Json
$deployment = $labels.'com.docker.compose.project.working_dir'
if ($LASTEXITCODE -ne 0 -or !$deployment) { throw 'Existing project unavailable' }
$files = @(
  "$deployment\docker-compose.yml"
  "$deployment\.local\compose-media.yml"
  "$deployment\.local\compose-auth.yml"
  "$review\infra\compose.asr-guard.yml"
  "$review\infra\compose.recovery-images.yml"
  "$review\infra\compose.recovery-transcription.yml"
  "$review\infra\compose.debug.yml"
)
$composeArgs = @('compose', '-p', 'room-member4-acceptance', '--project-directory', $deployment, '--profile', 'transcription')
foreach ($file in $files) { $composeArgs += @('-f', $file) }
docker @composeArgs config --quiet
if ($LASTEXITCODE -ne 0) { throw 'Compose validation failed' }
```

The API and migration job use `room-member4-reviewed-backend:20261217`. The frontend uses `room-member4-reviewed-frontend:20261217`. These are local, prebuilt tags with pulling disabled. Keep the debug overlay last. A previous cached migration image lacked the finalization SQL. The reviewed backend contains it. Health and migration dependencies still apply on a fresh deployment. Avoid recreating infrastructure from an unrelated checkout.

The existing single private ASR endpoint is `ws://transcription:8000`. Earlier inspection identified WhisperLiveKit 0.2.26, faster-whisper 1.2.1, CTranslate2 4.9.2, Tiny English, localagreement and PCM. The cached image uses the submitted read-only guard mount. The tracked ASR Dockerfile includes the guard for future builds. Preserve the current model and guard. The existing cached build does not establish cold-build reproducibility.

## Physical test when both participants are available

1. Use the separate two-PC guide. Verify a trusted private subnet with peer access. Exchange the new public certificate and independently verify its fingerprint. Each PC opens [localhost:8080](http://localhost:8080) through its own local endpoint. Do not use an insecure LAN URL.
2. Sign in to distinct accounts, create one room and join with its invitation. Use headphones and separate microphones. Review consent, select Ready, connect microphones and start only once both are connected.
3. Verify two-way playback, clock agreement and correct attribution during alternating speech. Aim for about 90 natural words each. The threshold remains 50 **recognized final words** per speaker with complete capture. Record any mute, reconnection or failure.
4. End once and keep both profiles open through finalization. Check both result pages. An unavailable score alone says nothing about input quality. Confirm the end reason, per-slot counts, gap codes, drain, end-to-freeze, jobs and eligibility independently. Record timing acceptance as failed for any end-to-freeze interval over 5,000 ms and unknown for missing measurements.
5. In **Codex chat**, share the approximate end time with time zone, audibility, label accuracy and any failed step. Omit account details, speech, invite codes and tokens. Stop the temporary network helpers with Ctrl+C on both PCs.

Physical acceptance cannot be inferred from the local browser test. A same-Wi-Fi pass would still leave distinct-network, multi-room load, provider privacy and representative ASR fairness checks open.
