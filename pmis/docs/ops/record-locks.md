# Record locks — operations

The record lock is a governance freeze: a human decision that a record is finished and must not be touched. It is enforced
in the database, never only in the interface, so no API call or import can go around it. System Admins are exempt from the
guard; system tasks (no signed-in actor) and seeding are exempt too. Every lock, unlock and settings change is
audited with before/after and a reason.

## Stores

- `entity_locks` / `entity_column_locks` (0565): Warehouse items and movements, Daily Plans and rows.
- `record_locks` (L4-1): the five record kinds — site, company, task, snag, document.
- `register_record_locks` / `register_column_locks` (0103): register records and columns.
- `locks_open` (4814): the one read model over the four stores. `lock_set()` is the one door.
- `lock_settings` (10440, C4-1): the per-kind column-lock enable switches.

## Column locks for the five record kinds (C4-1, contract 0.15.10440)

A column lock freezes one column of every record of a kind (site, company, task, snag, document). It covers every
region, so it needs the administer grant of the kind's register in all regions (0103 model); the kind maps to its
register through `entity_lock_kind_registers` (seeded from `register_definitions`; L4-1 owns the mapping). No mapping
row means the door refuses (fail-closed). The column must exist in `register_fields` of the mapped register.

Rules that never bend:

- Column locks of a kind are off until enabled for that kind (`locks.column_locks.enabled_by_kind`, off by default).
- A locked column refuses only a write that actually changes the stored value; re-sending the same value is accepted.
- The guard is built on the existing column guard, not beside it; every lock and unlock is audited
  (`record_column_lock` / `record_column_unlock`, before/after, reason).
- The record-lock door itself stays L4-1's: `GET /entity-locks/{kind}/{id}/lock` reports a five-kind record as
  unlocked until L4-1 lands, and lists its open column locks either way.

The settings door is `column_lock_settings_json()` / `admin_set_column_lock_settings(jsonb, reason, version)`
(System Admin only, reason + step-up + If-Match, audited as `column_lock_settings_update`).
