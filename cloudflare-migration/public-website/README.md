# JTNAAN Public Website — Cloudflare migration

## Scope and safety

This is an isolated staging migration for the **public church website only**. It must not modify Worship Team Hub resources or the live Supabase source.

- Public website source: Supabase project `sbrnofctchqotcjteqxr` (display name: JTNAANbulacan's Project).
- Worship Team Hub source: Supabase project `uykbhdbtyghdnfhgpctv` (display name: JTNAAN Public Web). Excluded from this migration.
- Website repository: `JTNAANbulacan/jtnaanbulacan.github.io`.
- Working branch: `migration/jtnaan-public-website-cloudflare`.
- Pages project: `jtnaanbulacan-github-io`; keep the existing Pages project and its GitHub connection.
- Dedicated staging D1: `jtnaan-public-staging`.
- Dedicated staging R2: `jtnaan-church-media-staging`.
- Dedicated staging Worker: `jtnaan-public-api-staging`.

The owner created the dedicated D1 and R2 resources. The D1 ID is configured in `wrangler.toml`. The staging Worker is deployed and the D1 schema is applied. Source records and administrator metadata were exported read-only and imported into staging D1; no writes were made to the source project. No production cutover or DNS change has occurred.

## Supabase source inventory (read-only)

Project `sbrnofctchqotcjteqxr`:

- `public.church_records`: 200 rows; columns `collection`, `id`, `data` (JSONB), `updated_at`; primary key (`collection`, `id`).
- `public.admin_accounts`: 4 rows.
- `public.admin_bootstrap_tokens`: 4 rows.
- `public.registrations`: 0 rows.
- `auth.users`: 3 users; all three have bcrypt password hashes, 60 characters, `$2a$10$` prefix. The Worker uses bcryptjs for compatible password verification. Verify the user-to-admin account mapping during import.
- `auth.identities`: 3 rows.
- `auth.sessions`: 8 rows and `auth.refresh_tokens`: 81 rows. Do not migrate active sessions or refresh tokens.
- Storage objects: 28 total — 27 in public bucket `church-media`, 1 in private bucket `jtnaanbulacan-github-io`; a third bucket currently has no objects.

The active `jtnaan-secure` Supabase Edge Function is version 11. It handles login preparation, admin lookup/bootstrap, public registration, prayer-community operations, admin session/permission checks, fund CRUD, admin CRUD, and registration management.

The replacement frontend uses a Cloudflare compatibility adapter for record CRUD, administrator authentication, and R2 media upload. Runtime calls go to the staging Worker, D1, and R2 only. Realtime is currently approximated with polling and focus/visibility refreshes; push-based realtime is not implemented.

## Files prepared

- `d1-schema.sql`: isolated D1 schema for church records, admin metadata, bootstrap tokens, registrations, minimal auth-user metadata, hashed server-side sessions, rate-limit metadata, and migration metadata.
- `wrangler.toml.example`: staging Worker name, D1 ID, R2 bucket binding, CORS setting, and public media API origin.
- `src/index.ts`: Cloudflare Worker API with:
  - D1 record read/write endpoints compatible with the current frontend's `church_records` access pattern;
  - public-read restrictions and limited anonymous interaction writes;
  - username/password login, bcrypt verification, one-time legacy SHA-256 compatibility for the existing legacy-account hashes, and hashed opaque sessions;
  - admin permission checks for sensitive actions;
  - public registration and prayer-community actions;
  - R2 media upload and public media serving;
  - a health endpoint that verifies all eight expected D1 tables.
- `package.json`: pinned bcryptjs and Wrangler invocation.
- `tests/smoke.mjs`: post-deployment checks for D1 readiness, public read restrictions, invalid-login rejection, and upload authentication.
- `.github/workflows/jtnaan-public-api-staging-build.yml`: non-deploying Worker bundle check. It does not deploy a Worker or access Cloudflare secrets.
- `jtnaan-web-page/index.html`: staging-only frontend adapter. The legacy Supabase SDK/login dependency and hard-coded Supabase Storage URLs have been removed. Existing media references are mapped to the new Cloudflare `/media/` endpoint; the media objects themselves are intentionally not copied.

## Local staging setup (no production changes)

Run these commands from a local clone of this branch on a computer with Node.js 22 and Git installed:

```powershell
git clone --branch migration/jtnaan-public-website-cloudflare https://github.com/JTNAANbulacan/jtnaanbulacan.github.io.git
cd jtnaanbulacan.github.io/cloudflare-migration/public-website
npm install
npx wrangler@4.169.1 d1 execute jtnaan-public-staging --remote --file=d1-schema.sql
npx wrangler@4.169.1 deploy --config wrangler.toml.example
```

Wrangler will ask you to sign in to Cloudflare if the computer is not already authenticated. Confirm the account shown is the intended Cloudflare account before continuing. The commands above target only the dedicated staging D1, R2, and Worker names in this directory. Do not run a command against any Worship Team Hub resource.

After deployment, verify the Worker URL is:
`https://jtnaan-public-api-staging.raldmcihomes01.workers.dev`

Then run:

```powershell
$env:API_BASE = "https://jtnaan-public-api-staging.raldmcihomes01.workers.dev"
node tests/smoke.mjs
```

Expected result: health/schema, public read restrictions, invalid-login rejection, and unauthenticated-upload rejection all pass.

If Cloudflare displays a different `workers.dev` hostname, update `PUBLIC_API_URL` in the Worker variables and `API_URL` in the staging frontend before testing.

## Remaining parity and security checks before cutover

1. The client currently uses polling (a 12-second channel refresh plus a 25-second background refresh), not push-based realtime. Verify the practical delay on phones and desktop, or implement Durable Objects/WebSocket updates if polling is not acceptable.
2. The administrator editor now uses protected Worker actions. Generic record writes, deletes, and non-owner reads are checked against per-section permissions; registration records require the Members permission. Verify every real admin role in a signed-in browser before production.
3. The owner chose to skip all 28 old media objects. Re-upload the church logo, backgrounds, gallery photos, and devotion images through the website after launch. Their Cloudflare URLs will return 404 until those files are uploaded.
4. The 200 records, 4 administrator rows, 4 bootstrap-token hashes, and 3 Auth users have been imported into staging D1. Verify all four account-to-auth mappings and test each account's login; do not migrate old sessions or refresh tokens.
5. One legacy account path still uses a SHA-256 compatibility digest embedded in Worker source for first login. Replace this with a controlled one-time password-reset/bootstrap process before production, so no password-derived digest remains in public source code.
6. Verify authenticated R2 upload and public retrieval, all public/admin features, role boundaries, CRUD behavior, registration, prayer requests, funds, and mobile/desktop behavior against staging data.
7. Realtime polling is not equivalent to push realtime. Confirm it meets the church's needs before launch; no live production cutover is approved.

## Non-negotiable safeguards

- No changes to Worship Team Hub Workers, D1 databases, R2 buckets, or Supabase project `uykbhdbtyghdnfhgpctv`.
- Keep public website Supabase project `sbrnofctchqotcjteqxr` active and unchanged until cutover is explicitly approved.
- Export and verify a complete source backup before copying any records or media.
- Never commit service-role keys, database URLs, passwords, password hashes, bootstrap tokens, or session-signing secrets.
- Never migrate live Supabase sessions/refresh tokens.
- No production deployment, merge to `main`, Pages production change, DNS change, Supabase write, or deletion without explicit approval.

## Current status

- [x] Correct Supabase project mapping confirmed.
- [x] Source tables, row counts, policy behavior, Edge Function, and frontend Supabase dependencies inspected read-only.
- [x] Dedicated staging D1 and R2 created by the owner.
- [x] D1 ID added to staging Worker configuration.
- [x] Initial D1 schema created and syntax-checked locally (eight expected tables).
- [x] First Cloudflare Worker API and frontend compatibility adapter committed to the isolated branch.
- [x] Staging smoke-test script and non-deploying build workflow added.
- [x] Apply D1 schema to the remote staging database.
- [x] Deploy staging Worker and pass smoke tests.
- [x] Reconcile admin-management UI with protected Worker admin endpoints; generic API reads/writes cannot expose or modify legacy `admins` records.
- [x] Create and verify an encrypted database/account export artifact before importing to D1 (run 46549562200; the artifact excludes media bytes).
- [x] Media archive transfer intentionally skipped at the owner's direction; media will be re-uploaded manually through the website after it is opened.
- [x] Import and verify 200 records, 4 admin accounts, 4 bootstrap-token hashes, and 3 Auth users into staging D1 after backup validation.
- [x] Remove Supabase runtime references from the staging frontend and redirect old media URLs to the configured Cloudflare Worker endpoint.\n- [x] Add API checks for legacy URL leakage, privileged fallback-write rejection, and unauthenticated deletes.\n- [x] Add per-section authorization to generic D1 reads/writes/deletes and protect registration-list access.\n- [ ] Verify every administrator login and per-function permission in a browser.\n- [ ] Verify an authenticated R2 upload and public media retrieval.\n- [ ] Complete feature-parity and device tests.
- [ ] Production cutover (requires separate explicit approval).

The branch may be built as a Cloudflare Pages preview if preview branches are enabled. Check the deployment type in Cloudflare Pages before treating any preview as production.


## Read-only Supabase backup (prepared; owner activation required)

The source project was inspected through read-only database queries on 2026-11-30. Current inventory:

- `church_records`: 200 rows across 17 collections.
- `admin_accounts`: 4 rows (1 owner; 3 linked to Auth users).
- `admin_bootstrap_tokens`: 4 unconsumed tokens.
- `registrations`: 0 rows.
- `auth.users`: 3 users; do not export active sessions or refresh tokens.
- `auth.identities`: 3 identities.
- Storage: 28 objects across two non-empty buckets.

An encrypted backup workflow is available at `.github/workflows/jtnaan-public-supabase-backup.yml`. It is manually gated by repository variable `ENABLE_SUPABASE_BACKUP=true` and only triggers from the isolated migration branch. It exports the public schema/data, minimal Auth user and identity fields, Storage metadata, and all Storage object bytes; records SHA-256 checksums; encrypts the archive with GPG AES-256; verifies that the encrypted archive can be opened; and uploads only the encrypted archive for three days. It does not write to Supabase, Cloudflare D1/R2, or the live website.

Before enabling it, add these GitHub repository Actions secrets (never put their values in chat or commit them):

1. `SUPABASE_DB_URL`: PostgreSQL connection URI copied from the Supabase Dashboard **Connect** panel for project `sbrnofctchqotcjteqxr` (use the Session pooler URI if direct connectivity is unavailable).
2. `SUPABASE_SERVICE_ROLE_KEY`: the legacy service-role secret for this same public-website Supabase project; do not use the anon/publishable key.
3. `BACKUP_ENCRYPTION_PASSPHRASE`: a unique passphrase of at least 24 characters. Keep a separate copy; it is required to decrypt the backup.

Then add repository variable `ENABLE_SUPABASE_BACKUP` with value `true`. Once the owner confirms the secrets and variable are saved, a new commit touching the backup workflow or storage export script on this branch will trigger the export. The backup workflow does not run on pull requests and is not connected to the Worship Team Hub project.

The backup intentionally excludes `auth.sessions`, `auth.refresh_tokens`, and other live session/recovery tokens. It does include the existing bcrypt password hashes and legacy application data inside the encrypted archive so account continuity can be evaluated. Keep the artifact and passphrase private.

## Security findings to resolve before any data import

Read-only inspection found a legacy `password` field in the `admins` collection and an `accessToken` field in `settings`; their values were not retrieved or displayed. The staging Worker now excludes `admins` from the generic record API for every role, rejects generic writes/deletes to that collection, and recursively strips credential-like fields from public `settings` responses. Post-import smoke tests check these restrictions. Keep the legacy admin records private in D1 and rotate any exposed legacy credentials before production cutover.

Source Supabase was read-only during export. The 200 records and administrator/auth metadata were imported into the isolated staging D1. No media bytes were copied by design. The source project remains unchanged; do not delete it until production cutover is explicitly approved and independently verified.


## One-time source export and Cloudflare D1 staging import

The workflow `.github/workflows/jtnaan-public-cloudflare-data-migration.yml` performs a **read-only source export** and imports the exported records into the dedicated staging D1 database. Supabase is used only as a one-time legacy data source for this transfer; the website runtime is Cloudflare Worker + D1 + R2.

Before enabling the workflow, verify these GitHub Actions secrets already exist and are scoped to the public-website migration only:

- `JTNAAN_PUBLIC_SUPABASE_DB_URL`: read-only migration connection URI for legacy project `sbrnofctchqotcjteqxr` (used only to read/export source data).
- `BACKUP_ENCRYPTION_PASSPHRASE`: private backup passphrase (24+ characters).
- `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`: Cloudflare token authorized for the dedicated staging D1.

The workflow runs automatically when its migration workflow or importer script changes on this isolated branch, and can also be started manually from GitHub Actions. The workflow exports the 200-record collection table (current inventory), admin account metadata, bootstrap-token hashes, minimal Auth user fields/password hashes, and registrations. It creates and verifies an encrypted backup artifact **before** writing to D1, then imports into `jtnaan-public-staging`, reports table counts, and runs post-import Worker smoke/security tests. It does not write to the legacy source, production Pages, DNS, or any Worship Team Hub resource.

The import is an upsert into the empty/dedicated staging database; it does not delete source records. Do not enable this workflow with credentials for the Worship Team Hub project. Review the exported/imported row counts and verify admin account mapping before proceeding.

### Media migration decision: manual re-upload

The owner explicitly chose **not** to migrate the 28 old media objects. No Storage archive is required for this migration. All existing media URLs are redirected to the Cloudflare R2 media endpoint, but the corresponding files will not exist until the owner uploads them through the new website. The upload endpoint requires an authenticated administrator and stores files in `jtnaan-church-media-staging`. The optional bulk importer must not be run unless the owner changes this decision.

### Runtime retirement of the legacy service

The staging frontend no longer contains a Supabase URL, project reference, SDK, or runtime call. The Worker recursively converts legacy public/private media URLs in imported record JSON into Cloudflare media URLs. Before production cutover, complete end-to-end tests for login, account recovery/bootstrap, administrator permissions, CRUD, registration, prayer requests, funds, public content, and manual R2 upload. Polling is used instead of push realtime and must be accepted with its measured delay.


## Latest staging migration execution (2026-12-01)

The migration workflow completed successfully on run [46549562200](https://github.com/JTNAANbulacan/jtnaanbulacan.github.io/actions/runs/46549562200). Verified D1 counts: 200 church records, 4 admin accounts, 4 bootstrap-token hashes, 3 Auth users, and 0 registrations. The encrypted database/account artifact was uploaded before the D1 import. This artifact does not contain Storage object bytes; it is not the complete media backup. No production cutover or source deletion occurred.


## Admin account security and media import tooling

The staging frontend's admin-management panel now uses protected Worker actions (`list_admins`, `create_admin`, `update_admin`, `set_admin_password`, and `delete_admin`). New accounts are created through a one-time setup token and bcrypt password setup; password hashes stay in `auth_users`, not in the general `church_records` collection. The generic record API excludes legacy `admins` rows from reads and rejects generic writes/deletes to that collection. The Worker also prevents deletion of the Super Admin account. These changes are on the isolated migration branch and are subject to staging tests.

The browser-side Supabase SDK/client naming has been removed from the staging frontend; record/auth operations route to the Cloudflare Worker. Legacy media references must be audited and redirected to Cloudflare or replaced with fresh uploads before production cutover; the old Supabase Storage service must not be used at runtime.

The optional bulk-media importer is retained for a future migration only. The owner has chosen manual re-upload for this cutover, so do not run it now. If bulk import is ever requested later, place a complete media export in this layout:

```
backup/
  storage_manifest.json
  storage/
    church-media/
      ...original public object paths...
    jtnaanbulacan-github-io/
      ...original private object paths...
```

From `cloudflare-migration/public-website`, run `npm run import:r2`. The importer validates all 28 source files against the manifest's byte sizes and SHA-256 values, uploads public `church-media` keys to the staging R2 bucket, places the private bucket object(s) under a protected `private/` prefix, then downloads every uploaded object and verifies its SHA-256 again. Private-prefix media requests require an authenticated admin session. This optional bulk-import procedure is not part of the current cutover plan.


The staging Worker deployment [46550471215](https://github.com/JTNAANbulacan/jtnaanbulacan.github.io/actions/runs/46550471215) completed successfully with the expanded API smoke tests. The build/syntax validation [46550420181](https://github.com/JTNAANbulacan/jtnaanbulacan.github.io/actions/runs/46550420181) also passed for the Worker bundle, frontend inline JavaScript, and database/media migration scripts.


## Manual media upload selection (owner-approved)

- [x] Skip all 28 old Storage objects; do not run `npm run import:r2`.
- [x] Remove all hard-coded Supabase media URLs from the staging frontend.
- [x] Normalize legacy media URLs returned from D1 to the Cloudflare Worker media endpoint, including nested JSON values.
- [ ] Verify authenticated upload to R2 and public retrieval of an uploaded file.
- [ ] Re-upload the church logo, site background, devotion images, gallery media, and any other retained media after the new website is opened.

## Current deployment boundary

The staging frontend is on the migration branch and the staging Worker deploy workflow targets only `jtnaan-public-staging` and `jtnaan-church-media-staging`. The public GitHub Pages website remains unchanged. Do not merge to `main`, change Pages production settings/DNS, or retire the legacy source until the owner explicitly approves the production cutover.
