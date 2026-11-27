# JTNAAN Cloudflare Migration — Preparation Branch

This branch is isolated from `main`. Nothing here is deployed to GitHub Pages or connected to production Cloudflare resources.

## Verified source

- Existing portal: `worship-team-hub/portal/index.html`
- Existing Worship Hub: `worship-team-hub/index.html`
- Existing Presenter: `presenter/index.html`
- Existing Supabase Edge Functions: `worship-auth` and `worship-access`
- Existing source project: `JTNAAN Public Web` (project ref `uykbhdbtyghdnfhgpctv`)
- Portal and both embedded apps use Supabase JS 2.49.1.
- The portal, Worship Hub, and Presenter each make direct Supabase database calls. All three use Supabase Auth sessions. Worship Hub and Presenter also use Realtime and Storage.
- The portal invokes `worship-auth` for login/registration and `worship-access` for Super Admin account permissions.

## Source inventory verified read-only

The latest read-only preflight passed. Source inventory included:

- 1,143 `worship_songs`
- 16 `worship_accounts`
- 16 Supabase Auth users
- 3 `worship_playlists`
- 7 `worship_playlist_songs`
- 67 `worship_live_sessions`
- 188 `worship_presentation_assets`
- 1 `worship_live_state`
- 3 `worship_service_flow`
- 4 `worship_app_settings`
- 4 `worship_playlist_name_options`
- 1 `worship_auth_settings`
- 1 `worship_password_reset_audit`
- 3 playlist backup rows and 8 playlist-song backup rows
- 225 Supabase Storage objects across `worship-backdrops` and `church-branding`
- 15/15 public tables have RLS enabled.
- All 16 existing Auth password hashes were identified as bcrypt $2a$10 format. Hash values are intentionally not copied into this repository or logs. Compatibility must be tested before claiming existing passwords will work unchanged.

## Existing authentication behavior to preserve

Recovered the deployed source for both Edge Functions.

### `worship-auth` actions

- `register`: validates username/password, reserves `admin@mart`, creates the internal email identity and member profile.
- `login`: looks up normalized username, rejects disabled accounts, validates password, returns a session and account identity.
- `reset_password`: Admin@Mart Super Admin only; issues a temporary password, marks `must_change_password`, writes reset audit.
- `change_temporary_password`: validates the session and required flag, changes password, clears the flag.
- `profile`: supports nickname, username, and password updates with current-password verification.

### `worship-access` actions

- `initialize_permissions_v2`
- `update_permissions`
- `update_nickname`

The existing Super Admin guard requires the active account to have the protected, normalized `username_key` identity `admin@mart`. This reserved identity is authoritative even if an imported legacy role value is stale; issued sessions normalize its app role to `super_admin`. Ordinary registration and profile changes cannot claim this identity. The exact allow-list of operational permission keys must be preserved.

## Required Cloudflare architecture

- D1: relational records, retaining source UUIDs/IDs and relationships.
- Worker API: authentication, authorization, data API, and compatibility endpoints.
- R2: media and church branding objects, retaining object paths and metadata.
- Durable Objects (or another explicitly tested WebSocket layer): realtime presence and live-state fan-out. Presenter remains the authoritative slide controller.
- Static GitHub Pages hosting can remain unchanged during backend migration.

## Important compatibility finding

Replacing only the two Edge Function URLs is insufficient. The three app entry points make direct `db.from(...)` queries and depend on Supabase Auth session methods, Realtime channels, and Storage APIs. A tested Cloudflare client adapter or deliberate endpoint-by-endpoint refactor is required across all three files. Do not switch the portal alone and leave the embedded apps on Supabase.

## Current staging status (2026-11-25)

- Staging D1: `jtnaan-worship-staging` (database ID `46f6305d-8a07-445f-8773-d94286160d5d`).
- Staging R2: `jtnaan-media-staging`.
- Staging Worker: `https://jtnaan-cloudflare-api-staging.raldmcihomes01.workers.dev`.
- Staging portal preview: `https://jtnaan-cloudflare-api-staging.raldmcihomes01.workers.dev/worship-team-hub/portal/`.
- Admin-only media uploader: `https://jtnaan-cloudflare-api-staging.raldmcihomes01.workers.dev/migration-upload`.
- Staging database import verified 1,690 rows across 17 tables; source and destination counts match.
- Storage manifest verified 225 objects totalling 2,472,035,162 bytes. Media bytes have not yet been copied.
- Supabase public Storage download probe returns HTTP 402. Media transfer must use the user's existing local backup rather than assuming Supabase download access.
- Worker smoke tests passed: registration/login with a synthetic account, bcrypt verification, refresh/logout, Super Admin boundary, permission-gated song read, R2 upload/read, realtime broadcast/presence, upload page, and all three static app routes.
- The portal, Worship Hub and Presenter are switched to the Cloudflare compatibility adapter only on this branch. Main/live GitHub Pages remains unchanged.
- No production cutover has occurred.

## Safe migration sequence

1. Export and checksum a complete source backup (all public data, auth identity metadata/password hashes, storage object bytes, policies, and function source). Never log password hashes or secrets.
2. Create D1 schema and import into a staging D1 database. Preserve IDs, ownership, service dates, song rights metadata, playlist ordering, sessions, settings, and backup tables.
3. Test bcrypt verification with known test credentials without printing hashes or passwords. If hash compatibility is not proven, stop and design a safe password-reset transition; do not silently reset accounts.
4. Implement Worker auth and permission enforcement from the recovered Edge Function behavior and source RLS policies.
5. Implement and test the data API, session lifecycle, realtime presence/live-state fan-out, and R2 signed/public object access.
6. Update portal, Worship Hub, and Presenter together on this branch, preserving UI and existing workflows.
7. Run automated and manual staging tests for every account role, disabled accounts, temporary passwords, permission checkboxes, song CRUD, Service Dates, playlist sorting, service flow, media upload/delete, Presenter-driven slide sync, reconnects, and mobile clients.
8. Compare source/destination row counts and file checksums. Only after explicit approval should a production cutover be attempted.

## Safety rules

- Do not modify Supabase source data or delete the source project.
- Do not write to production D1/R2 or deploy a Worker during preparation.
- Do not modify the production `main` branch or live portal as part of this preparation.
- Do not place credentials, tokens, plaintext passwords, or password hashes in source files or logs.
- No cutover until staging parity and user acceptance are verified.
