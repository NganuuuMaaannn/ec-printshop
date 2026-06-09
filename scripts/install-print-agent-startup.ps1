$ErrorActionPreference = "Stop"

$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$RunnerPath = Join-Path $ProjectRoot "scripts\run-print-agent-hidden.ps1"
$StartupDir = [Environment]::GetFolderPath("Startup")
$ShortcutPath = Join-Path $StartupDir "EC Printshop Print Agent.lnk"
$PowerShellPath = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"

if (-not (Test-Path -LiteralPath $RunnerPath)) {
  throw "The hidden print agent runner was not found: $RunnerPath"
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Node.js was not found. Install Node.js before installing the startup shortcut."
}

$Shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($ShortcutPath)
$Shortcut.TargetPath = $PowerShellPath
$Shortcut.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$RunnerPath`""
$Shortcut.WorkingDirectory = $ProjectRoot
$Shortcut.IconLocation = "$env:SystemRoot\System32\shell32.dll,16"
$Shortcut.Description = "Starts the EC Printshop local print agent."
$Shortcut.Save()

Write-Host "Installed startup shortcut:"
Write-Host $ShortcutPath
Write-Host ""
Write-Host "The print agent will start automatically after Windows login."
Write-Host "To start it now, run scripts\start-print-agent.bat or restart Windows."
