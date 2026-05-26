$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$nodeRootFile = Join-Path $root ".tools\node-root.txt"
$nodeRoot = if (Test-Path $nodeRootFile) { Get-Content $nodeRootFile -Raw } else { Join-Path $root ".tools\node-v22.22.3-win-x64" }
$nodeRoot = $nodeRoot.Trim()

$env:ENV_FILE = ".env.bot2"
$env:DASHBOARD_PORT = "3011"
$env:DASHBOARD_API_URL = "http://localhost:3011"
$env:NEXT_PUBLIC_WS_URL = "ws://localhost:3011/ws"

$nextBin = Join-Path $root "web\node_modules\next\dist\bin\next"

Set-Location (Join-Path $root "web")
& (Join-Path $nodeRoot "node.exe") $nextBin dev --port 3010
