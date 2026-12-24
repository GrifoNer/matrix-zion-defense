-- Схема БД «Матрица: Защита Зиона» (SQLite).
-- Пароли хранятся только в виде bcrypt-хэшей, refresh-токены — только в виде SHA-256 хэшей.

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT    NOT NULL,
  created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id           TEXT    PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  refresh_jti  TEXT    NOT NULL,
  refresh_hash TEXT    NOT NULL,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at   INTEGER,
  ip           TEXT,
  user_agent   TEXT
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);

CREATE TABLE IF NOT EXISTS progress (
  user_id          INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  best_score       INTEGER NOT NULL DEFAULT 0,
  best_level       INTEGER NOT NULL DEFAULT 1,
  total_games      INTEGER NOT NULL DEFAULT 0,
  total_kills      INTEGER NOT NULL DEFAULT 0,
  total_elite_kills INTEGER NOT NULL DEFAULT 0,
  total_time_ms    INTEGER NOT NULL DEFAULT 0,
  updated_at       INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS game_runs (
  id         TEXT    PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  started_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at    INTEGER
);

CREATE INDEX IF NOT EXISTS idx_game_runs_user_id ON game_runs(user_id);
