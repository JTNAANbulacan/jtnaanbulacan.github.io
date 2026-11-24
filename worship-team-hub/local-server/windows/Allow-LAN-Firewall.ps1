# Run PowerShell as Administrator. This opens only the local-server port to the local subnet.
$ErrorActionPreference = "Stop"
$rule = Get-NetFirewallRule -DisplayName "JTNAAN Worship Hub Local Server" -ErrorAction SilentlyContinue
if (-not $rule) {
  New-NetFirewallRule -DisplayName "JTNAAN Worship Hub Local Server" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8787 -RemoteAddress LocalSubnet -Profile Private
}
Write-Host "Firewall rule is ready for private/local networks only." -ForegroundColor Green
