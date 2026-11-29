-- Store Service Date presentation preferences independently from global song metadata.
-- This keeps each date's song backgrounds and display font stable when shared to another account.
CREATE TABLE IF NOT EXISTS worship_playlist_presentation (
  playlist_id TEXT PRIMARY KEY,
  song_backdrops TEXT NOT NULL DEFAULT '{}',
  section_backdrops TEXT NOT NULL DEFAULT '{}',
  default_backdrop TEXT,
  font_family TEXT NOT NULL DEFAULT 'system',
  updated_by TEXT,
  updated_at TEXT NOT NULL
);
