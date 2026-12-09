# SETTINGS-GAP A: System values screen, group `timing` (2026-12-03)

Status (checked against main 2026-12-09): 9 of 9 points executed, 0 open.

Request (Main, 2026-12-03 18:39 and 18:41): find options that the backend or config reads and no Settings page edits (non-security), and build each gap as a stacked draft PR.

## Audit method
All keys inserted into the `settings` table by `db/sql/*.sql` (118 live keys) were compared with the web sources, then checked against the API and the contract. Every `/settings` write route in the contract is already used by the web. The gaps are keys the database reads with a default and no screen writes.

Already covered elsewhere (not rebuilt): `qc.exif_tolerance_hours` and `documents.new_version_inherit` (Settings > Documents QC), `notify_admins.cooldown_minutes`, `require_mfa` (guarded security keys, out of scope).

## Group A (this PR): timing
| Key | Limits (the reader's clamp) | Default |
| --- | --- | --- |
| `invitations.expiry_hours` | 1 to 720 | 72 |
| `drafts.retention_days` | 1 to 365 | 30 |
| `dashboard.snapshot_catchup_days` | 1 to 31 | 7 |
| `mail.retry_minutes` | 1 to 10 steps, each 1 to 1440 | 1, 5, 15, 60, 240 |

## Design
One generic door for all later groups (B, C, D add rows to `system_values_catalogue()` and card text, nothing else):
- `system_values_catalogue()`: the keys, group, kind (`int`, `int_list`, `bool`, `text_list`) and limits.
- `system_values_json(group)`: values, defaults, `is_set`, version (seconds of the last change, 0 when never), updated by.
- `admin_save_system_values(group, values, reason, version)`: `admin.settings` edit for all regions, reason, If-Match, only the keys sent change, unknown key and out-of-range value are field errors, one audit row `system_values_update` (before and after of the changed keys).
- API `GET`/`PUT /settings/system-values/{group}`; web card in Settings > Data > System values (admin only).

## Security and data
New objects: three functions, owner `sham_definer`, `REVOKE ALL FROM PUBLIC`, `EXECUTE` to `sham_app`. No table, no RLS change, no role, no permission key, no grant on data. A save never changes existing rows; the readers pick the value up on the next call. Existing values in the settings table are shown as they are.

## Tests
Web: defaults, bad value refused, save with reason, server refusals, limits helper. API: `system-values.test.ts` (needs the database, runs in CI). Migration mirrors are byte-identical.

## Rollback
Functions only: `DROP FUNCTION admin_save_system_values(text,jsonb,text,integer), system_values_json(text), system_values_catalogue()`. Saved values stay in `settings` and keep applying; delete the four keys' rows to return to the code defaults only if wanted.

## Done (verified 2026-12-09)

system_values_catalogue, system_values_json, admin_save_system_values functions; GET/PUT /settings/system-values/{group} in contract; pages/settings/SystemValues.tsx + test; the four timing keys read with clamps
