@echo off
setlocal
cd /d "%~dp0..\worship-team-hub\local-server\windows"
if not exist "Backup-LocalData.ps1" (
  echo Could not find the local-server folder. Extract the entire repository ZIP first.
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -File ".\Backup-LocalData.ps1"
pause
