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

The owner created the dedicated D1 and R2 resources. The D1 ID is configured in `wrangler.toml.example`. No Worker deployment, production cutover, DNS change, Supabase write, or data copy has been performed by this preparation.

## Supabase source inventory (read-only)

Project `sbrnofctchqotcjteqxr`:

- `public.church_records`: 200 rows; columns `collection`, `id`, `data` (JSONB), `updated_at`; primary key (`collection`, `id`).
- `public.admin_accounts`: 4 rows.
- `public.admin_bootstrap_tokens`: 4 rows.
- `public.registrations`: 0 rows.
- `auth.users`: 3 users; all three have bcrypt password hashes, 60 characters, `$2a$10$` prefix. The Worker uses bcryptjs for compatible password verification. Verify the user-to-admin account mapping during import.
- `auth.identities`: 3 rows.
- `auth.sessions`: 8 rows and `auth.refresh_tokens`: 81 rows. Do not migrate active sessions or refresh tokens.
- Storage bucket `church-media`: 27 objects.

The active `jtnaan-secure` Supabase Edge Function is version 11. It handles login preparation, admin lookup/bootstrap, public registration, prayer-community operations, admin session/permission checks, fund CRUD, admin CRUD, and registration management.

The source frontend uses the Supabase client for record CRUD, authentication, Realtime, and Storage. This branch now contains a compatibility adapter that directs the existing record/auth/media client surface to the Cloudflare staging Worker. Realtime is currently approximated with polling and focus/visibility refreshes; it is not yet equivalent to Supabase's push Realtime.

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
- `jtnaan-web-page/index.html`: staging-only frontend adapter change. The original Supabase SDK include and Supabase login flow have been replaced on this branch. The static asset URLs that currently point to Supabase Storage remain until the 27 media objects are copied and verified.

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

## Important parity gaps to resolve before data import/cutover

1. The current client adapter polls for updates; implement and verify push-based realtime or explicitly accept and test the polling delay.
2. The frontend's existing administrator editor still writes its legacy `admins` collection record. Reconcile that UI with the Worker `admin_accounts` / bootstrap endpoints before declaring administrator management parity. Do not store newly entered passwords in `church_records`.
3. The 27 source media objects have not been copied. Do not replace existing Supabase image URLs until R2 object count, paths, MIME types, byte sizes, and checksums are verified.
4. Export and map all 200 `church_records`, four `admin_accounts`, four bootstrap tokens, and three auth users. Preserve IDs and permission assignments. Keep password hashes server-side only; never put them in Git.
5. Confirm all four admin accounts are mapped correctly to auth users. Do not migrate active Supabase sessions or refresh tokens.
6. Check all public/anonymous operations, admin role boundaries, CRUD behavior, file uploads, and mobile/desktop behavior against staging data.
7. The current Worker implementation is a first compatibility layer and still requires integration tests against a representative copy of the source data before it can be considered production-ready.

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
- [ ] Apply D1 schema to the remote staging database.
- [ ] Deploy staging Worker and pass smoke tests.
- [ ] Reconcile admin-management UI with the new Worker admin endpoints.
- [ ] Copy and checksum-verify the 27 media objects.
- [ ] Export/import and verify records and account mappings.
- [ ] Complete feature-parity and device tests.
- [ ] Production cutover (requires separate explicit approval).

The branch may be built as a Cloudflare Pages preview if preview branches are enabled. Check the deployment type in Cloudflare Pages before treating any preview as production.
