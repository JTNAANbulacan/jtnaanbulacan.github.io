-- Password recovery attempt throttling for temporary-password redemption.
CREATE TABLE IF NOT EXISTS worship_password_recovery_attempts (
  attempt_key TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  window_started_at TEXT NOT NULL,
  locked_until TEXT,
  updated_at TEXT NOT NULL
);
