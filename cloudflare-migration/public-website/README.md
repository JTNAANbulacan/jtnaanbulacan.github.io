# JTNAAN Public Website — Cloudflare Migration Preparation

Status: isolated preparation only. This branch is not deployed to GitHub Pages or Cloudflare.

## Source systems verified read-only

- Website: `/jtnaan-web-page/index.html` (single-page application, approximately 301 KB).
- GitHub Pages entry point redirects to `/jtnaan-web-page/`.
- Supabase project: `sbrnofctchqotcjteqxr` (active/healthy).
- Backend: Supabase Edge Function `jtnaan-secure`, active version 11.
- Supabase database includes:
  - `public.church_records`: 200 rows, primary key (`collection`, `id`), JSONB payload.
  - `public.admin_accounts`: 4 rows.
  - `public.admin_bootstrap_tokens`: 4 rows.
  - `public.registrations`: 0 rows at the time of inspection.
  - `auth.users`: 3 users at the time of inspection.
- Supabase Storage bucket `church-media`: latest read-only inventory found 27 objects.
- Website code currently references the Supabase project URL and public publishable key. No service-role key was found in the frontend excerpt inspected.

## Frontend dependencies found

The website uses Supabase JS v2 for:
- `church_records` reads, inserts, updates, upserts and deletes.
- Realtime Postgres change notifications on `church_records`.
- Storage uploads and public URL generation for `church-media`.

The page also has a server-side secure workflow through `jtnaan-secure` for:
- Admin login preparation and username lookup.
- Admin bootstrap.
- Public registration and registration statistics.
- Public prayer listing, submission and prayer reactions.
- Authenticated admin session checks.
- Prayer administration and status changes.
- Fund creation/deletion.
- Admin creation, listing, editing and deletion.
- Registration listing and status updates.

The complete deployed Edge Function source must be translated and tested before cutover; the list above is an inventory, not a replacement implementation.

## Target architecture (separate from Worship Team Hub)

- A dedicated D1 database for public website records and admin/auth metadata.
- A dedicated Worker API for data access, authentication, authorization and secure admin actions.
- A dedicated R2 bucket for `church-media` objects, retaining existing object paths and content types.
- A tested realtime mechanism for website updates (polling or Durable Objects/WebSocket as justified by the actual UI requirements).
- GitHub Pages may continue hosting the existing frontend during backend migration.

Do not reuse the Worship Team Hub D1 database or R2 bucket for the public website. Both applications may live in the same Cloudflare account while retaining separate data resources and Worker bindings.

## Migration safeguards

1. Keep the existing Supabase project, Auth users, database, Edge Function and Storage bucket intact.
2. Export and verify a complete source backup before copying any records or media.
3. Preserve admin identities and permissions; do not assume existing password hashes are compatible until tested.
4. Translate Postgres/JSONB behavior to D1/SQLite deliberately and test all CRUD paths.
5. Migrate R2 media with object-path and checksum verification.
6. Keep the website on Supabase until staging parity and acceptance tests pass.
7. No production Worker deployment, DNS/Pages changes, Supabase writes, source-data deletion or production cutover during this preparation.

## Current status

- Read-only source inspection completed for the main website file, database table definitions/counts and deployed `jtnaan-secure` function.
- An isolated Git branch was created from `main`.
- No application source files, Supabase data, Cloudflare resources or live deployment have been modified.
- Cloudflare account resources cannot yet be inventoried from the connected tools; the account owner must inspect the dashboard or provide a secure authorized Cloudflare deployment workflow. Never share API tokens or passwords in chat.
