# JTNAAN Public Website — Cloudflare migration

## Cloudflare account inventory (user-confirmed, 2026-11-30)

The public website and Worship Team Hub share Cloudflare account `12ebc4b7a4d60a9e2f1c6076c9cf6975`.

Existing resources reported by the account owner:
- Pages: `jtnaanbulacan-github-io` (GitHub-connected to `JTNAANbulacan/jtnaanbulacan.github.io`).
- Workers: `jtnaanbulacan-github-web`, `jtnaan-bulacan-io`.
- D1: `jtnaan-worship-production`, `jtnaan-worship-staging`.
- R2: `jtnaan-media-production`, `jtnaan-media-staging`.

The two D1 databases and two R2 buckets are Worship Team Hub resources. Do not reuse them for the public website. Preserve the existing Pages project and its GitHub connection.

## Correct Supabase source identification

Read-only Supabase project listing and schema inspection resolved the project identity:
- `sbrnofctchqotcjteqxr` — `JTNAANbulacan's Project`: public website backend. Its public website frontend URL and active `jtnaan-secure` function both point to this project.
- `uykbhdbtyghdnfhgpctv` — `JTNAAN Public Web`: Worship Team Hub backend. Do not migrate this project as part of the public website task.

## Public website source inventory (read-only)

Supabase project `sbrnofctchqotcjteqxr`:
- `public.church_records`: 200 rows; columns `collection`, `id`, `data` (JSONB), `updated_at`; primary key (`collection`, `id`).
- `public.admin_accounts`: 4 rows.
- `public.admin_bootstrap_tokens`: 4 rows.
- `public.registrations`: 0 rows.
- `auth.users`: 3 users.
- `auth.identities`: 3 rows.
- `auth.sessions`: 8 rows and `auth.refresh_tokens`: 81 rows. Do not migrate active sessions or refresh tokens.
- Latest Storage inventory: `church-media` bucket contains 27 objects.

The active `jtnaan-secure` Edge Function is version 11. It handles admin login preparation, admin lookup, bootstrap, registration, prayer community, admin sessions/permissions, fund CRUD, admin CRUD, and registration management.

The frontend uses Supabase JS for direct `church_records` reads/writes, Realtime notifications, and Storage upload/public URLs. Replacing only the Edge Function URL is insufficient. Frontend data/auth/realtime/storage calls need a compatibility layer or deliberate endpoint refactor.

## Dedicated public website staging resources (proposed; not yet created)

- D1: `jtnaan-public-staging`
- R2: `jtnaan-church-media-staging`
- Worker: `jtnaan-public-api-staging`

Proposed production names, only after staging parity and explicit approval:
- D1: `jtnaan-public-production`
- R2: `jtnaan-church-media-production`
- Worker: `jtnaan-public-api`

These names are proposals, not resources confirmed to exist.

## Prepared files

- `d1-schema.sql`: initial isolated D1 schema for church records, admin metadata, bootstrap tokens, registrations, minimal auth-user metadata, server-side sessions, rate limits, and migration metadata.
- `wrangler.toml.example`: staging-only Worker configuration template. It intentionally contains a D1 placeholder; do not deploy until a dedicated staging D1 database exists and its real ID is bound. Store secrets with Cloudflare secrets, never in Git.

## Non-negotiable migration safeguards

1. No changes to Worship Team Hub Workers, D1 databases, R2 buckets, or Supabase project `uykbhdbtyghdnfhgpctv`.
2. Keep public website Supabase project `sbrnofctchqotcjteqxr` active and unchanged until cutover is explicitly approved.
3. Export and verify a full source backup before copying records or media.
4. Never put service-role keys, database URLs, passwords, password hashes, bootstrap tokens, or signing secrets in GitHub.
5. Preserve admin identities and permission assignments. Prove password-hash compatibility in staging; otherwise design a secure password-reset/activation process before cutover.
6. Do not migrate live Supabase sessions/refresh tokens.
7. Translate Postgres JSONB and query behavior to SQLite carefully, including JSON path filtering, uniqueness, sorting, and atomic updates.
8. Migrate R2 objects with path, byte-size, MIME-type, and checksum verification.
9. Reproduce and test realtime behavior before cutover.
10. No production deploy, DNS/Pages setting change, Supabase write, or deletion is part of this preparation.

## Current status

- Read-only inspection completed for website source, public/auth table structures and counts, active Edge Function metadata/source, and Cloudflare resource names supplied by the owner.
- Correct Supabase project mapping confirmed: `sbrnofctchqotcjteqxr` is public website; `uykbhdbtyghdnfhgpctv` is Worship Team Hub.
- Initial isolated D1 schema and staging Worker config template are prepared in this branch.
- No Cloudflare resource was created or modified by this work.
- No Supabase data or production website source was modified.
- The branch may be built as a Cloudflare Pages preview if the Pages project is configured to build preview branches; check deployment type before treating it as a production deployment.
