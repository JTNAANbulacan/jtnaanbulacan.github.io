# JTNAAN Worship Team Hub — Free Local Account Service (development)

This is the first isolated migration component. It does not import Supabase SDKs or call Supabase. It is not connected to the live portal yet.

## Current scope

- SQLite account database stored on the server, not in browser localStorage.
- Argon2id password hashing.
- Opaque random session cookies; only SHA-256 token digests are stored.
- Public registration creates ordinary active members only. A client cannot request a role or permissions.
- Login, logout, current-account, password-change endpoints.
- Protected Super Admin account list and member nickname/status/permission editing.
- Rate-limited login and registration; strict origin allowlist; secure cookie option.

## Run locally

Requires Node.js 20+ and build tools for the better-sqlite3 native module.

    cd worship-team-hub/local-server
    cp .env.example .env
    npm install
    npm start

Open http://localhost:8787/api/health. On first start, the service creates data/jtnaan-auth.sqlite.

In a second terminal, create the first Super Admin exactly once:

    npm run bootstrap-admin

Choose the existing protected Admin@Mart username only after verifying account ownership and the migration plan. The bootstrap utility does not copy old passwords and refuses to create another Super Admin once one exists.

## API

- POST /api/auth/register — {username,password,nickname?}; role and permissions are server-assigned.
- POST /api/auth/login — {username,password}.
- POST /api/auth/logout.
- GET /api/auth/me.
- POST /api/auth/change-password — {current_password,new_password}.
- GET /api/admin/accounts — Super Admin only.
- PATCH /api/admin/accounts/:id — Super Admin only; {nickname?,status?,permissions?}.

Browser requests should be same-origin with this service so the HttpOnly, SameSite=Strict cookie remains protected. For production, place the service behind HTTPS and set COOKIE_SECURE=true. Do not expose the Node port directly to the public internet.

## Migration safety

No existing account records, password hashes, songs, playlists, media, or settings were copied or changed. Existing password hashes must be tested for format and compatibility in a restricted migration environment before import. If they cannot be safely verified, use a controlled per-account password re-establishment process; never guess, print, or expose passwords.

The service is not yet wired into portal/index.html, Worship Hub, or Presenter. Those applications still contain Supabase dependencies. Do not point users at this service as their production login yet.

## Before production

This is a development foundation, not a production release. Required next work includes automated tests, account import tooling, permission allowlist parity with the existing 94 unique permission identifiers, persistent audit records, password reset workflow, WebSocket live-session service, local/remote replication with conflict handling, HTTPS/reverse-proxy deployment, and end-to-end tests. Do not deploy or switch the live portal until a complete verified database and media backup exists and the full feature set passes acceptance tests.


## Windows church-laptop setup

For the free local-network deployment using a Windows 10/11 laptop, follow [`WINDOWS-LOCAL-SETUP.md`](./WINDOWS-LOCAL-SETUP.md). PowerShell helpers are in `windows/` for installation, startup, local-subnet firewall access, and SQLite backups. The server binds to the LAN interface only for trusted local-network use; do not expose it directly to the public internet.
