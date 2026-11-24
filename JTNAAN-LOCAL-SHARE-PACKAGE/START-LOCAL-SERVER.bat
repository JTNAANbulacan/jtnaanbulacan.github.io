@echo off
setlocal
cd /d "%~dp0..\worship-team-hub\local-server\windows"
if not exist "Start-LocalServer.ps1" (
  echo Could not find the local-server folder. Extract the entire repository ZIP first.
  pause
  exit /b 1
)
powershell -NoExit -NoProfile -ExecutionPolicy Bypass -File ".\Start-LocalServer.ps1"
