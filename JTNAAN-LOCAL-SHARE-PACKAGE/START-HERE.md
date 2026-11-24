# JTNAAN Worship Team Hub — Local Share Package

Welcome! This folder is the hand-off guide for the JTNAAN Worship Team Hub project source and the free Windows local-server setup.

## Important: read before installing

This bundle contains the current website source (Portal, Worship Hub, Presenter), the independent local account-service foundation, Windows setup helpers, and guides. **It is not yet a finished standalone/offline replacement for the live app.** The Portal, Worship Hub, and Presenter still use the existing Supabase integration. The local account service is not connected to those screens yet.

Do not use the local server as the church's production login, do not delete Supabase data, and do not assume songs, backgrounds, playlists, or accounts have been copied into the local database. No existing church data is included in this source bundle.

## What is included

- `worship-team-hub/portal/` — unified app portal source
- `worship-team-hub/` — Worship Team Hub source and PWA files
- `presenter/` — Presenter source
- `worship-team-hub/local-server/` — local account-service foundation, SQLite and Windows scripts
- `worship-team-hub/local-server/WINDOWS-LOCAL-SETUP.md` — full Windows setup guide

## Recommended setup for church laptops

1. Extract the complete repository ZIP to a normal folder (do not run it from inside the ZIP preview).
2. Choose one Windows 10/11 laptop as the server.
3. Install Node.js 20 LTS or newer on that laptop: https://nodejs.org/
4. Open `worship-team-hub/local-server/windows`.
5. Right-click `Install-LocalServer.ps1` and run it with PowerShell, or follow the command in the detailed guide.
6. If other laptops cannot connect, use `Allow-LAN-Firewall.ps1` from an Administrator PowerShell on a trusted Private church network.
7. Run `Start-LocalServer.ps1`. Keep its PowerShell window open while using the server.
8. On another laptop on the same Wi-Fi, open the LAN health address printed by the script. It should return JSON containing `"ok":true`.

## Local access vs app access

The health page only confirms that the local account-service process is running. It does **not** mean the existing app login or Presenter/Worship Hub has been converted to local mode. Full frontend integration, shared song/media APIs, WebSocket slide synchronization, data migration, and offline acceptance tests are still required.

## Backup

Use `worship-team-hub/local-server/windows/Backup-LocalData.ps1` to create a SQLite backup. Copy backup files to a separate USB/external drive. The local account database backup does not include Supabase accounts, songs, media, playlists, or settings.

## Sharing this package

Share the extracted folder or the ZIP archive with church team members. For ordinary users who only need to use the live app, continue using the current official portal URL until the local-first migration is fully tested and released.

Current development source:
https://github.com/JTNAANbulacan/jtnaanbulacan.github.io/tree/migration/local-first-auth

Never share passwords, private keys, service-role keys, or database backup files in a public folder.
