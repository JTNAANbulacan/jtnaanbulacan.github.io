-- JTNAAN Cloudflare D1 staging schema
-- Derived from read-only information_schema/pg_indexes inspection of Supabase.
-- All identifiers are TEXT to preserve source UUIDs exactly.
-- JSON/JSONB and Postgres arrays are stored as JSON text.
-- This schema is for staging only; it does not create or modify a Cloudflare database.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS realtime_broadcasts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS realtime_broadcasts_channel_id_idx ON realtime_broadcasts(channel,id);
CREATE TABLE IF NOT EXISTS realtime_presence (
  channel TEXT NOT NULL,
  user_id TEXT NOT NULL,
  state TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(channel,user_id)
);

CREATE TABLE IF NOT EXISTS church_records (
  collection TEXT,
  id TEXT,
  data TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS auth_users (
  id TEXT PRIMARY KEY,
  instance_id TEXT,
  aud TEXT,
  role TEXT,
  email TEXT,
  encrypted_password TEXT,
  email_confirmed_at TEXT,
  invited_at TEXT,
  confirmation_token TEXT,
  confirmation_sent_at TEXT,
  recovery_token TEXT,
  recovery_sent_at TEXT,
  email_change_token_new TEXT,
  email_change TEXT,
  email_change_sent_at TEXT,
  last_sign_in_at TEXT,
  raw_app_meta_data TEXT,
  raw_user_meta_data TEXT,
  is_super_admin INTEGER,
  created_at TEXT,
  updated_at TEXT,
  phone TEXT,
  phone_confirmed_at TEXT,
  phone_change TEXT,
  phone_change_token TEXT,
  phone_change_sent_at TEXT,
  confirmed_at TEXT,
  email_change_token_current TEXT,
  email_change_confirm_status INTEGER DEFAULT 0,
  banned_until TEXT,
  reauthentication_token TEXT,
  reauthentication_sent_at TEXT,
  is_sso_user INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT,
  is_anonymous INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS worship_accounts (
  user_id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  username_key TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member','admin','super_admin')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  sections TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  nickname TEXT,
  last_sign_in_at TEXT
);

CREATE TABLE IF NOT EXISTS worship_songs (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  artist TEXT,
  original_key TEXT,
  last_transpose INTEGER NOT NULL DEFAULT 0 CHECK (last_transpose BETWEEN -11 AND 11),
  lyrics_chords TEXT NOT NULL DEFAULT '',
  notes TEXT,
  backdrop_json TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  rights_status TEXT NOT NULL DEFAULT 'unverified'
    CHECK (rights_status IN ('unverified','public_domain','cc0','cc_by','cc_by_sa','permission_granted','restricted')),
  rights_license TEXT,
  rights_source_url TEXT,
  rights_attribution TEXT,
  rights_territory TEXT DEFAULT 'PH',
  rights_notes TEXT,
  lyrics_rights_status TEXT,
  music_rights_status TEXT,
  arrangement_rights_status TEXT,
  rights_verified_at TEXT,
  rights_verified_by TEXT
);

CREATE TABLE IF NOT EXISTS worship_playlists (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  event_date TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS worship_song_arrangements (
  id TEXT PRIMARY KEY,
  song_id TEXT NOT NULL REFERENCES worship_songs(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  lyrics_chords TEXT NOT NULL DEFAULT '',
  original_key TEXT,
  last_transpose INTEGER NOT NULL DEFAULT 0 CHECK (last_transpose BETWEEN -11 AND 11),
  is_original INTEGER NOT NULL DEFAULT 0 CHECK (is_original IN (0,1)),
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(song_id, name)
);
CREATE INDEX IF NOT EXISTS idx_song_arrangements_song ON worship_song_arrangements(song_id, is_original DESC, name);

CREATE TABLE IF NOT EXISTS worship_playlist_songs (
  id TEXT PRIMARY KEY,
  playlist_id TEXT NOT NULL,
  song_id TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  UNIQUE (playlist_id, song_id)
);

CREATE TABLE IF NOT EXISTS worship_playlist_shares (
  id TEXT PRIMARY KEY,
  playlist_id TEXT NOT NULL,
  shared_with_user_id TEXT NOT NULL,
  shared_with_username TEXT NOT NULL,
  shared_with_nickname TEXT,
  shared_by_user_id TEXT NOT NULL,
  shared_by_username TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (playlist_id, shared_with_user_id)
);

CREATE INDEX IF NOT EXISTS worship_playlist_shares_playlist_idx
  ON worship_playlist_shares (playlist_id, shared_by_user_id, shared_with_user_id);

CREATE INDEX IF NOT EXISTS worship_playlist_songs_playlist_position_idx
  ON worship_playlist_songs (playlist_id, position);

CREATE TABLE IF NOT EXISTS worship_service_flow (
  playlist_id TEXT PRIMARY KEY,
  items TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(items) AND json_type(items) = 'array'),
  created_by TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS worship_live_sessions (
  id TEXT PRIMARY KEY,
  playlist_id TEXT,
  song_id TEXT,
  song_index INTEGER NOT NULL DEFAULT 0,
  transpose INTEGER NOT NULL DEFAULT 0,
  scroll_position REAL NOT NULL DEFAULT 0,
  annotations TEXT NOT NULL DEFAULT '[]',
  is_live INTEGER NOT NULL DEFAULT 0,
  controller_user_id TEXT,
  updated_by TEXT,
  updated_at TEXT NOT NULL,
  session_code TEXT UNIQUE,
  created_at TEXT NOT NULL,
  presentation_state TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS worship_live_state (
  id TEXT PRIMARY KEY DEFAULT 'main',
  playlist_id TEXT,
  song_id TEXT,
  song_index INTEGER NOT NULL DEFAULT 0,
  transpose INTEGER NOT NULL DEFAULT 0,
  scroll_position REAL NOT NULL DEFAULT 0,
  annotations TEXT NOT NULL DEFAULT '[]',
  is_live INTEGER NOT NULL DEFAULT 0,
  controller_user_id TEXT,
  updated_by TEXT,
  updated_at TEXT NOT NULL,
  session_code TEXT UNIQUE
);

CREATE TABLE IF NOT EXISTS worship_presentation_assets (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 120),
  asset_type TEXT NOT NULL CHECK (asset_type IN ('image','video')),
  category TEXT NOT NULL DEFAULT 'General',
  storage_path TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  created_by TEXT,
  created_at TEXT NOT NULL,
  file_hash TEXT
);

CREATE TABLE IF NOT EXISTS worship_app_settings (
  id TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 0,
  notice TEXT NOT NULL DEFAULT 'The JTNAAN Worship Team Hub is temporarily under maintenance. Please check back soon.',
  updated_by TEXT,
  updated_at TEXT NOT NULL,
  lyrics_color TEXT NOT NULL DEFAULT '#f5f5f5',
  chords_color TEXT NOT NULL DEFAULT '#facc15',
  church_logo_url TEXT,
  church_logo_path TEXT
);

CREATE TABLE IF NOT EXISTS worship_auth_settings (
  id INTEGER PRIMARY KEY CHECK (id IN (0,1)),
  bootstrap_used INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS worship_playlist_name_options (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE CHECK (length(trim(name)) BETWEEN 1 AND 80),
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS worship_password_reset_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target_user_id TEXT NOT NULL,
  target_username TEXT NOT NULL,
  reset_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS worship_password_recovery_attempts (
  attempt_key TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  window_started_at TEXT NOT NULL,
  locked_until TEXT,
  updated_at TEXT NOT NULL
);


CREATE TABLE IF NOT EXISTS migration_storage_manifest (
  bucket_id TEXT NOT NULL,
  object_name TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  mime_type TEXT,
  etag TEXT,
  last_modified TEXT,
  transferred INTEGER NOT NULL DEFAULT 0,
  checksum TEXT,
  PRIMARY KEY(bucket_id,object_name)
);

-- Patch 1.1 recovery tables are retained as data, not discarded.
CREATE TABLE IF NOT EXISTS patch_1_1_backup_worship_playlists (
  id TEXT PRIMARY KEY,
  name TEXT,
  description TEXT,
  event_date TEXT,
  created_by TEXT,
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS patch_1_1_backup_worship_playlist_songs (
  id TEXT PRIMARY KEY,
  playlist_id TEXT,
  song_id TEXT,
  position INTEGER
);

-- Worker-managed refresh sessions; refresh tokens are stored only as hashes.
CREATE TABLE IF NOT EXISTS auth_refresh_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE INDEX IF NOT EXISTS auth_refresh_sessions_user_idx
  ON auth_refresh_sessions (user_id, revoked_at);

CREATE INDEX IF NOT EXISTS worship_live_sessions_playlist_idx
  ON worship_live_sessions (playlist_id);

CREATE INDEX IF NOT EXISTS worship_presentation_assets_type_category_idx
  ON worship_presentation_assets (asset_type, category);

-- Expected source inventory at the time of preflight (verification values only):
-- worship_songs=1143; worship_accounts=16; auth.users=16;
-- worship_playlists=3; worship_playlist_songs=7; worship_live_sessions=67;
-- worship_presentation_assets=188; worship_live_state=1; worship_service_flow=3;
-- worship_app_settings=4; worship_playlist_name_options=4; worship_auth_settings=1;
-- worship_password_reset_audit=1; patch backup playlists=3; backup playlist songs=8.
-- Reconcile imported counts and checksums against a fresh source export before cutover.
