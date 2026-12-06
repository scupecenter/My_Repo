# Idempotency-Key store in PostgreSQL (S-4 / B5 of the security review, migration 1405, no contract change)

Status (checked against main 2026-12-04): built, code found: `apps/api/src/common/idempotency.service.ts`, `apps/api/test/idempotency-db.test.ts`.

The in-memory store of `IdempotencyService` (`apps/api/src/common/idempotency.service.ts`) moves to one table, `idempotency_keys` (id = user | operation | key, body hash, time in ms, state `pending` or `done`, stored JSON result). No Redis, no new service.

- Owner decision 2026-11-30: store it in the existing PostgreSQL database, same pattern as the rate-limit store (`docs/spec/rate-limit-store.md`). No new setting; `idempotency.max_entries` (Settings > Security > Limits, default 5000) still caps the finished entries.
- Store it in the existing PostgreSQL database, same pattern as the rate-limit store (`docs/spec/rate-limit-store.md`). No new setting; `idempotency.max_entries` (Settings > Security > Limits, default 5000) still caps the finished entries.
- Same contract as before: a replay of the same request within 24 hours returns the first response; the same key with another body is 422 `key_reused`; a failed request is not remembered; a key is scoped to the user and the operation; keys are 8 to 128 printable characters.
- The first request inserts its row (`pending`) before it runs. Only one request can insert a key. A parallel replay waits for it (up to 120 s, then 409) and returns its answer. If the first request fails, its row is deleted and a waiting replay runs the work itself.
- The result is stored as JSON. A result that cannot be stored is not remembered (the caller still gets it; a replay runs again).
- What changes: entries survive an API restart and are shared by several API processes. Rows older than 24 hours and `pending` rows older than 10 minutes (the API stopped mid-request) are deleted; once a minute the table is cut to the newest `idempotency.max_entries` finished rows.
- Writes use the plain client, outside the request transaction (as the rate-limit store does).
- Out of scope: every other security setting and permission, and the callers (the `run` signature is unchanged).
- Out of scope: every other security setting and permission. The `run` signature is unchanged.

## Layer 2 (migration 1406)

- **Definer doors.** `idempotency_keys` has row security on and forced; its only policy is for `pmis_definer`. `pmis_app` has no right on the table (`app_grants.sql` revokes it). The API calls five `SECURITY DEFINER` functions: `idem_begin` (expire an old row of the id, insert the first request as `pending`, or say what is there), `idem_get` (the same answer without inserting; a waiting replay polls it), `idem_finish` (`pending` to `done` with the JSON result), `idem_release` (delete: a failed request is not remembered) and `idem_sweep` (expired and stale rows, then all but the newest `max` finished rows). EXECUTE on exactly these five goes to `pmis_app`. The helper `idem_state` has no grant to `pmis_app`.
- **Retention is a limit.** `idempotency.retention_hours` (default 24, 1 to 168) joins Settings > Security > Limits next to `idempotency.max_entries`, with English and Arabic labels and hover hints. It replaces the fixed 24 hours. A limit has no off switch, so none was added.
- **Data reset.** `idempotency_keys` is KEEP in `data_reset_plan()` (transient request state, no site data).
- **Audit of queued POST routes.** Already keyed before: snag photo and snag submit (the queue's two kinds), bulk assignments, imports, exports and the other 15 routes that use `IdempotencyService`. Newly keyed: `POST /tasks/{id}/comments`, `POST /registers/{key}/records/{id}/comments`, `POST /tasks/{task_id}/checklist`, `POST /sites/{id}/snags`, `POST /warehouse/quarantine-exits` (its contract already listed the header; the service ignored it). `POST /warehouse/movements` is keyed by the open ENG-5 and ENG-6 branches and is not touched here. A route without the header behaves as before.
- **Not changed:** the Settings page, every other limit, and every other permission.
