$ErrorActionPreference = "Stop"

$StartupDir = [Environment]::GetFolderPath("Startup")
$ShortcutPath = Join-Path $StartupDir "EC Printshop Print Agent.lnk"

if (Test-Path -LiteralPath $ShortcutPath) {
  Remove-Item -LiteralPath $ShortcutPath -Force
  Write-Host "Removed startup shortcut:"
  Write-Host $ShortcutPath
}
else {
  Write-Host "Startup shortcut was not installed."
}
