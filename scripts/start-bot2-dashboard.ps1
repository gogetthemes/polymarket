$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$nodeRootFile = Join-Path $root ".tools\node-root.txt"
$nodeRoot = if (Test-Path $nodeRootFile) { Get-Content $nodeRootFile -Raw } else { Join-Path $root ".tools\node-v22.22.3-win-x64" }
$nodeRoot = $nodeRoot.Trim()

$env:ENV_FILE = ".env.bot2"
$env:DATA_DIR = "data-bot2"
$env:LOG_DIR = "log-bot2"
$env:HEARTBEAT_PATH = "data-bot2/copytrade_heartbeat.json"
$env:CREDENTIAL_PATH = "src/data/credential.bot2.json"
$env:DASHBOARD_PORT = "3011"

Set-Location $root
& (Join-Path $nodeRoot "npm.cmd") run dashboard
