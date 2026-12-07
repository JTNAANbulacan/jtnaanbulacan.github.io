-- Song arrangements are separate records owned by one library song.
-- Seed one protected Original Version for every existing song without changing the source song.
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
INSERT OR IGNORE INTO worship_song_arrangements
  (id, song_id, name, lyrics_chords, original_key, last_transpose, is_original, created_by, created_at, updated_at)
SELECT lower(hex(randomblob(16))), id, 'Original Version', lyrics_chords, original_key, last_transpose, 1, created_by, created_at, updated_at
FROM worship_songs
WHERE title <> '__app_logo__';
