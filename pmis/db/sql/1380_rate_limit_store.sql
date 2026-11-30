-- 1380_rate_limit_store: the rate limiter keeps its windows in PostgreSQL instead of in the API process (S-4 of the security review, 2026-11-30).
-- Mirror: db/sql/1380_rate_limit_store.sql (kept identical to prisma/migrations/1380_rate_limit_store/migration.sql).
--
-- One small table, rate_limit_events: one row per counted attempt (kind 'hit') or failed sign-in (kind 'fail'), with the time in milliseconds.
-- The API reads and writes it with the plain client (granted by the blanket application grant), checks and inserts under one advisory lock per key, and
-- deletes rows older than the window (and every row older than a day once a minute). It holds no personal data: the key is the same label the
-- in-memory limiter used (an address, a user id or a masked identifier). No limit value changes: the numbers stay in Settings > Security > Limits.
-- Idempotent. No permission widened, nothing deleted from existing tables.

CREATE TABLE IF NOT EXISTS rate_limit_events (
  id    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  key   text   NOT NULL,
  kind  text   NOT NULL CHECK (kind IN ('hit', 'fail')),
  at_ms bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS rate_limit_events_key_idx ON rate_limit_events (key, kind, at_ms);
CREATE INDEX IF NOT EXISTS rate_limit_events_at_idx ON rate_limit_events (at_ms);
