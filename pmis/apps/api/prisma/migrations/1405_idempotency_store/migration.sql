-- 1405_idempotency_store: the Idempotency-Key store lives in PostgreSQL instead of the API process (S-4 / B5 of the security review, 2026-11-30).
-- Mirror: db/sql/1405_idempotency_store.sql (kept identical to prisma/migrations/1405_idempotency_store/migration.sql).
--
-- One small table, idempotency_keys: one row per key (user id | operation | key), the SHA-256 of the request body, the time in milliseconds, the state
-- (pending while the first request runs, done after) and the stored JSON result. The API reads and writes it with the plain client (granted by the blanket
-- application grant). Rows older than 24 hours, and pending rows older than 10 minutes, are deleted; only the newest `idempotency.max_entries`
-- (Settings > Security > Limits, default 5000) finished rows are kept. The stored result is what the first response returned: it holds the same data the
-- caller already received. No limit value changes. Idempotent. No permission widened, nothing deleted from existing tables.

CREATE TABLE IF NOT EXISTS idempotency_keys (
  id        text   PRIMARY KEY,
  body_hash text   NOT NULL,
  at_ms     bigint NOT NULL,
  state     text   NOT NULL CHECK (state IN ('pending', 'done')),
  result    jsonb
);
CREATE INDEX IF NOT EXISTS idempotency_keys_at_idx ON idempotency_keys (at_ms);
