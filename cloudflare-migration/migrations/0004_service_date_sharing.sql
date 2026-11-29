-- Explicit Service Date sharing and onward-sharing grants.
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
