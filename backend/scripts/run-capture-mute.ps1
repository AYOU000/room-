param(
  [ValidateSet('finish-muted','disconnect-after','disconnect-before','automatic-disconnect')]
  [string]$Mode = 'automatic-disconnect',
  [switch]$RealAsr,
  [switch]$Soak,
  [switch]$RequireEligible
)
$ErrorActionPreference = 'Stop'
$taskRepo = Split-Path (Split-Path $PSScriptRoot)
Push-Location $taskRepo
try {
  $taskArgs = @('compose','-p','room-member4-acceptance','-f','docker-compose.yml')
  if (Test-Path -LiteralPath '.local/compose-media.yml') {
    $taskArgs += @('-f','.local/compose-media.yml')
  }
  $taskArgs += @('-f','infra/compose.debug.yml','run','--rm','--no-deps','-T',
    '-v',"${taskRepo}/backend/src:/app/src:ro",'-v',"${taskRepo}/backend/scripts:/app/scripts:ro",
    'backend','node','--import','tsx','scripts/capture-mute-native.cjs',$Mode)
  if ($RequireEligible) { $taskArgs += '--require-eligible' }
  if ($Soak) {
    if (-not $RealAsr -or $Mode -ne 'automatic-disconnect') { throw 'Soak requires RealAsr and automatic-disconnect mode' }
    $taskArgs += '--soak'
  }
  if ($RealAsr) {
    # Generated speech remains in memory, never print the base64 payload.
    $taskPcm = Get-Content -Raw infra/capture_acceptance.py |
      docker exec -i room-member4-acceptance-transcription-1 python - --export
    if ($LASTEXITCODE -ne 0) { throw 'Synthetic speech generation failed' }
    $taskPcm | docker @taskArgs --asr
  } else {
    docker @taskArgs
  }
  if ($LASTEXITCODE -ne 0) { throw 'Capture fixture failed; inspect aggregate diagnostics above' }
} finally { Pop-Location }
