-- Persist each song's last selected chord transposition independently.
-- Existing songs are initialized to the original key (0 semitones).
ALTER TABLE worship_songs ADD COLUMN last_transpose INTEGER NOT NULL DEFAULT 0 CHECK (last_transpose BETWEEN -11 AND 11);
