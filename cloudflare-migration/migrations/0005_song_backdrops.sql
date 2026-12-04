-- Persist each song's selected still or motion background for every authorized user.
ALTER TABLE worship_songs ADD COLUMN backdrop_json TEXT;
