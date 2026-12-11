# Full settings export/import (C1-11, migration 10302)

Item: "Settings export/import (E3)". Depends on S2-5 as specified; S2-5
does not exist on main yet, so this PR codes against the spec-named
interfaces and stands alone.

## Data

Migration 10302 adds two audit tables (RLS forced, app roles as usual):

- `settings_transfer_log`: one row per export or import (who, when, schema
  version, keys counted/applied/rejected, reason).
- `settings_transfer_previews`: one row per validated (dry-run) import, holding
  the payload, its hash and its expiry. The apply step only accepts a preview
  of the same caller that is unused, unexpired and at least 10 seconds old —
  the server-side countdown confirmation.

No settings key, grant, role or permission change.

## Behaviour

- Export (`GET /settings/transfer/export`, admin.settings view): every
  settings row — the global `settings` table and the scoped rows of
  `settings_scoped` — as one JSON file with `schema_version: 1`. Secrets
  (keys matching secret/password/token/api-key/private-key and their kin) are
  replaced by the placeholder `__REDACTED__`. Device rows and other people's
  user rows are never in the file (the count of the device rows left out is
  in the file).
- Validate (`POST /settings/transfer/import/validate`, System Admin only):
  the schema version is checked first (anything but 1 refuses the whole
  file), then the dry-run: per key, apply or refuse with the reason. Refused:
  unknown keys, a redacted placeholder for a secret, a value of another shape
  than the current one, a duplicate key, a scoped entry without its owner.
  Nothing is written; the response carries the preview id, the hash of the
  dry-run, the 10-second countdown and the expiry (10 minutes).
- Apply (`POST /settings/transfer/import/apply`, System Admin only): needs
  the preview id, `confirmed: true` and a reason. It refuses a preview of
  another caller, an already-used or expired preview, and any apply before
  the countdown ends; it re-validates the payload and refuses when the
  settings changed since the preview. Each applied key is written with the
  reason and an audit row (`settings_transfer_import`); a refused key never
  blocks the rest. The per-key report is returned.
- Log (`GET /settings/transfer/log`): the recent exports and imports.

The per-key report, the redaction and the countdown live in pure helpers
(`settings-transfer.redact.ts`) with unit tests.

## Relation to the Settings bundle

The bundle page covers a fixed catalogue of settings with the same dry-run
and per-setting audit. The transfer covers the whole store, including the
areas the bundle excludes (export schedules, alert rules, number sequences,
weight sets, SLA rule sets, holidays, register columns, lists, custom
registers, identity and the Security tab are settings rows here and travel
with the file). Workflow definitions, documents and files are not settings
and are not in the file.

## Web

- `/settings/transfer` (`SettingsTransferPage`): export download, file pick,
  dry-run table, the countdown apply button, the per-key report and the log.
