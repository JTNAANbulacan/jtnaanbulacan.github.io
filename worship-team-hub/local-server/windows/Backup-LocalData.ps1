$ErrorActionPreference = "Stop"
$ServerDir = Split-Path -Parent $PSScriptRoot
$env:DATA_DIR = "$env:ProgramData\JTNAAN\WorshipHub\data"
$env:BACKUP_DIR = Join-Path $env:USERPROFILE "Documents\JTNAAN-Backups"
New-Item -ItemType Directory -Force -Path $env:BACKUP_DIR | Out-Null
Push-Location $ServerDir
try {
  node scripts/backup.js
  if ($LASTEXITCODE -ne 0) { throw "Backup failed with exit code $LASTEXITCODE" }
} finally { Pop-Location }
