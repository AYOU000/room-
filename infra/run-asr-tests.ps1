param([string]$Container = 'room-member4-acceptance-transcription-1')
$ErrorActionPreference = 'Stop'
# Run against the installed decoder/bridge and the read-only guard mounted by
# compose.asr-guard.yml. No model loading or production WebSocket connections.
$taskTests = "import sys`nsys.path.insert(0,'/opt/room')`n" +
    (Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot 'test_room_asr_guard.py'))
$taskTests | docker exec -i $Container python -
if ($LASTEXITCODE -ne 0) { throw 'ASR regression tests failed.' }
