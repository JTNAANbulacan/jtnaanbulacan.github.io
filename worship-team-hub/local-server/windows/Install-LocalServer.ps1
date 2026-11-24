$ErrorActionPreference = "Stop"
$ServerDir = Split-Path -Parent $PSScriptRoot
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Node.js is not installed. Install the current Node.js LTS (20 or newer), then run this script again."
}
$NodeMajor = [int]((node -p "process.versions.node.Split('.')[0]") -as [string])
if ($NodeMajor -lt 20) { throw "Node.js 20 or newer is required. Detected: $(node --version)" }
New-Item -ItemType Directory -Force -Path "$env:ProgramData\JTNAAN\WorshipHub\data" | Out-Null
Push-Location $ServerDir
try {
  npm install
  if ($LASTEXITCODE -ne 0) { throw "npm install failed with exit code $LASTEXITCODE" }
} finally { Pop-Location }
Write-Host ""
Write-Host "JTNAAN local server dependencies installed." -ForegroundColor Green
Write-Host "Next: right-click Start-LocalServer.ps1 and choose Run with PowerShell, or run it from a PowerShell window."
