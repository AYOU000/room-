param([string]$Container = 'room-member4-acceptance-transcription-1', [switch]$Controls)
$ErrorActionPreference = 'Stop'
$taskFixtureCode = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(
    (Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot 'capture_acceptance.py'))))
$taskDriver = "import base64,sys,types`nm=types.ModuleType('capture_acceptance')`nexec(base64.b64decode('$taskFixtureCode'),m.__dict__)`nsys.modules['capture_acceptance']=m`n" +
    (Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot 'asr_quality.py'))
$arguments = @('-')
if ($Controls) { $arguments += '--controls' }
$taskDriver | docker exec -i $Container python @arguments
if ($LASTEXITCODE -ne 0) { throw 'ASR quality fixture did not complete; inspect aggregate results above.' }
