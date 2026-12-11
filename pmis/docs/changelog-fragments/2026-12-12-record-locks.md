# 2026-12-12 — Record locks (L4-1, migration 10020, contract 0.15.10020)

- Record locks extend the `entity_locks` store (no second lock table): the kinds `site`, `company`,
  `task`, `snag`, `document` and the six PMO kinds (`project`, `baseline`, `gate`, `benefit`,
  `contract`, `risk`) lock through the same door (`lock_set()`, `GET /entity-locks`,
  `POST`/`DELETE /entity-locks/{kind}/{id}`) and appear in the unified `locks_open` list.
- Full freeze: a trigger guard on the five record tables and on comments, document files, snag
  photos and follows refuses every write on a locked record (403 `register_locked` with who locked
  it, when and why); reads stay allowed and only unlock writes. Sub-records cannot be created under
  a locked site or task.
- Settings `locks.records` (Settings > Registers > Record locks, off by default): master switch,
  excluded kinds, default expiry, stale review window, follower notifications (on by default) and
  who may lock (scope administer, or System Admin only). Locks may expire (`expires_at`, sweep
  `record_lock_sweep_expired()`); stale locks are flagged for review. Only a System Admin unlocks
  a lock placed by someone else. Users cannot be locked (sign-in writes the person row).
- Tests: `record-lock-guard.test.ts` (all five tables, rights, expiry, exclusion) and db-security
  case C14. The switch must stay off until they pass in CI.
