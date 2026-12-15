param([string]$Container = 'room-member4-acceptance-transcription-1')
$ErrorActionPreference = 'Stop'
# Load synthetic fixtures via stdin: the container remains read-only, and no
# database, backend, providers, credentials or microphone recordings are used.
$taskFixtureCode = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(
    (Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot 'capture_acceptance.py'))))
$taskDriver = "import base64,sys,types`nm=types.ModuleType('capture_acceptance')`nexec(base64.b64decode('$taskFixtureCode'),m.__dict__)`nsys.modules['capture_acceptance']=m`n" +
    (Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot 'asr_soak.py'))
$taskDriver | docker exec -i $Container python -
if ($LASTEXITCODE -ne 0) { throw 'ASR soak failed; inspect aggregate diagnostics above.' }
