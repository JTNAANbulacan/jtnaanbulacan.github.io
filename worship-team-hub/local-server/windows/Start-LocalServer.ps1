$ErrorActionPreference = "Stop"
$ServerDir = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path (Join-Path $ServerDir "node_modules"))) {
  throw "Dependencies are missing. Run Install-LocalServer.ps1 first."
}
$env:HOST = "0.0.0.0"
$env:PORT = "8787"
$env:DATA_DIR = "$env:ProgramData\JTNAAN\WorshipHub\data"
$env:NODE_ENV = "production"
$env:COOKIE_SECURE = "false"
$env:SESSION_DAYS = "14"
New-Item -ItemType Directory -Force -Path $env:DATA_DIR | Out-Null
$addresses = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
  Where-Object { $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" -and $_.AddressState -eq "Preferred" }
Write-Host "JTNAAN local server is starting..." -ForegroundColor Cyan
Write-Host "On this laptop: http://localhost:8787/api/health"
foreach ($address in $addresses) { Write-Host "On devices using the same Wi-Fi: http://$($address.IPAddress):8787/api/health" }
Write-Host "Keep this PowerShell window open while the server is in use. Press Ctrl+C to stop."
Push-Location $ServerDir
try { npm start } finally { Pop-Location }
