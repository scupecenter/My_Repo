# Idempotency-Key store in PostgreSQL (S-4 / B5 of the security review, migration 1405, no contract change)

The in-memory store of `IdempotencyService` (`apps/api/src/common/idempotency.service.ts`) moves to one table, `idempotency_keys` (id = user | operation | key, body hash, time in ms, state `pending` or `done`, stored JSON result). No Redis, no new service.

- Owner decision 2026-11-30: store it in the existing PostgreSQL database, same pattern as the rate-limit store (`docs/spec/rate-limit-store.md`). No new setting; `idempotency.max_entries` (Settings > Security > Limits, default 5000) still caps the finished entries.
- Same contract as before: a replay of the same request within 24 hours returns the first response; the same key with another body is 422 `key_reused`; a failed request is not remembered; a key is scoped to the user and the operation; keys are 8 to 128 printable characters.
- The first request inserts its row (`pending`) before it runs. Only one request can insert a key. A parallel replay waits for it (up to 120 s, then 409) and returns its answer. If the first request fails, its row is deleted and a waiting replay runs the work itself.
- The result is stored as JSON. A result that cannot be stored is not remembered (the caller still gets it; a replay runs again).
- What changes: entries survive an API restart and are shared by several API processes. Rows older than 24 hours and `pending` rows older than 10 minutes (the API stopped mid-request) are deleted; once a minute the table is cut to the newest `idempotency.max_entries` finished rows.
- Writes use the plain client, outside the request transaction (as the rate-limit store does).
- Out of scope: every other security setting and permission, and the callers (the `run` signature is unchanged).
