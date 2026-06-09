@echo off
setlocal

cd /d "%~dp0.."

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found.
  echo Install Node.js first, then run this file again.
  pause
  exit /b 1
)

echo Starting EC Printshop local print agent...
echo Keep this window open while using the print kiosk.
echo.

node scripts\print-agent.mjs

echo.
echo The print agent stopped.
pause
