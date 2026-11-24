@echo off
setlocal
cd /d "%~dp0..\worship-team-hub\local-server\windows"
echo JTNAAN Worship Team Hub - Windows local server installer
echo.
if not exist "Install-LocalServer.ps1" (
  echo Could not find the local-server folder. Extract the entire repository ZIP first.
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -File ".\Install-LocalServer.ps1"
if errorlevel 1 (
  echo Installation did not complete. Read WINDOWS-LOCAL-SETUP.md for details.
) else (
  echo.
  echo Dependencies installed. Next run START-LOCAL-SERVER.bat from this package folder.
)
pause
