$ErrorActionPreference = "Stop"

$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$Port = if ($env:PRINTSHOP_AGENT_PORT) { $env:PRINTSHOP_AGENT_PORT } else { "17777" }
$HealthUrl = "http://127.0.0.1:$Port/health"

try {
  Invoke-RestMethod -Uri $HealthUrl -Method Get -TimeoutSec 2 | Out-Null
  exit 0
}
catch {
  # The agent is not running yet.
}

Set-Location $ProjectRoot

$LogDir = Join-Path $ProjectRoot ".print-jobs"
$LogFile = Join-Path $LogDir "agent.log"
$AgentScript = Join-Path $ProjectRoot "scripts\print-agent.mjs"
$NodeCommand = Get-Command node -ErrorAction Stop

New-Item -ItemType Directory -Path $LogDir -Force | Out-Null

"[$(Get-Date -Format s)] Starting EC Printshop local print agent." | Out-File -FilePath $LogFile -Append -Encoding utf8
& $NodeCommand.Source $AgentScript *>> $LogFile
