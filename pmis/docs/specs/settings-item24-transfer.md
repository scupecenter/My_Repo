# Settings item 24: export and import of the settings between environments

Status: built in this PR (contract 0.15.2783, migration 2783, mirror `db/sql/2783_settings_transfer.sql`).

## Requirements
Move the tuned settings of one environment (test) to another (production) without re-clicking every screen. One JSON bundle out,
one bundle in. Source: Settings review, item 24.

## Decisions
- Permission key `settings.transfer`: a System Admin acting without delegation. The key is never seeded into a profile, a
  delegation or the module catalogue, so nothing can grant it (no delegation, no new role). The database doors check
  `app_actor_is_system_admin()`; anyone else gets 403 `delegate_forbidden`.
- The sign-in, MFA and Security-tab keys never leave or enter through the bundle: `security.*`, `require_mfa`, `login.*`,
  `session.*`. `settings_transfer_excluded(key)` holds the list in one place, so export, preview and import agree; the preview
  names those keys `excluded` and shows neither the value in force nor the value in the bundle.
- Import is two steps: the preview (the per-key diff, nothing written) and then the import with a reason and an explicit confirm
  (`confirm_required` without it). The writes run inside the audited definer door (`app_in_admin_path` is true there, so the
  guarded keys' triggers accept them), one audit row `settings_transfer_import` per written key with the value before and after.
- A key the target has never seen is `added`; an equal value is `unchanged` and left alone. The bundle is validated before
  anything is written (not a bundle, a version other than 1, a bad or duplicate key, more than 500 entries: 422
  `validation_failed` naming the path), and the door runs in one transaction, so an error changes nothing.
- No table, no role; the only new permission key is `settings.transfer` above.

## Built
- Migration 2783: `settings_transfer_excluded(text)`, `settings_transfer_diff(jsonb)` (the shared validation and diff),
  `settings_transfer_export_json()`, `settings_transfer_preview_json(jsonb)`, `admin_import_settings(jsonb, text, boolean)`.
  Owner pmis_definer, PUBLIC revoked, EXECUTE to pmis_definer; the three doors also to pmis_app.
- API (contract tag `settings`): `GET /settings/transfer/export`, `POST /settings/transfer/preview`,
  `POST /settings/transfer/import`.
- Web: Settings > Data > Export / import (`SettingsTransfer.tsx`): the export downloads the bundle as a file; the import reads a
  bundle file, previews the per-key diff (key, status, before, after) with the counts, then a confirm checkbox and the reason
  dialog. English and Arabic.
- Mocks mirror the flow with a small store (one `security.*` key included, to prove the exclusion), plus the real-API path list.

## Connections checked
- Guarded settings keys: the import writes them lawfully (definer path); the per-key triggers of migration 0072 accept it.
- The audit log reader rules are unchanged: the import writes ordinary `setting` audit rows.
- Nothing on the Security tab is touched; its keys are exactly the excluded list.
