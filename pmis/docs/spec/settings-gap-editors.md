# Settings > Data > Other settings (migration 3990)

Closes the non-security gaps of `docs/spec/settings-editable-values-audit.md`: the ten seeded settings that had no editor get one screen (Settings > Data > Other settings, adminOnly section `other` of the data tab) and one audited door each.

## Database (migration 3990, mirror db/sql/3990_settings_gap_editors.sql)

One door per card, each `calc_require_admin('admin.settings', true)` + `calc_require_reason`, a closed validated body, an `UPDATE` with `updated_by`/`updated_at`, and `log_audit_write('settings_gap_update', 'setting', <key>, before, after, reason)`:

- `admin_set_approval_digest(p_enabled, p_stale_days, p_reason, p_version)`: 1..90 days, keeps the per-register `registers` map, If-Match on the value's `version`, bumps it.
- `admin_set_gate_lock_exempt_tasks(p_tasks, p_reason)`, `admin_set_milestone_ge_gate(p_milestones, p_reason)`, `admin_set_health_approved_factors(p_factors, p_reason)`, `admin_set_manual_items_roles(p_roles, p_reason)`: a jsonb array of non-empty strings (`settings_str_array_ok`).
- `admin_set_drafts_retention(p_days, p_reason)`: 1..365.
- `admin_set_form_blank_rows(p_form, p_rows, p_reason)`: form in DN/RN/PAC, rows 0..20; one door writes the key `forms.blank_rows.<form>`.
- `admin_set_master_order_status(p_open, p_completed, p_completion_field, p_reason)`: open and completed non-empty; an empty completion_field stores null.
- `admin_set_trip_settings(p_red_after_days, p_escalate_en, p_escalate_ar, p_reason, p_version)`: 0..365 days, both texts non-empty, If-Match + version bump.
- `admin_set_om_team_assigned(p_assigned, p_reason)`.

The twelve keys join the guarded set (`settings_guarded_keys` triggers on INSERT/UPDATE/DELETE), so they change only through the doors. No new permission key: the doors use the existing `admin.settings` edit. invitations.expiry_hours is not built (security-adjacent, see the audit doc).

## API (contract tag `settings`)

`GET /settings/gap-settings` (admin.settings view): all ten values in one answer; ETag is a content hash. One PUT per card (admin.settings edit for all regions, a reason of 3 characters or more, closed bodies): `approval-digest` and `trip-settings` take If-Match (428 missing, 412 stale), `gate-lock-exempt-tasks`, `milestone-ge-gate`, `health-approved-factors`, `manual-items-roles` take `{items, reason}`, `drafts-retention` takes `{days, reason}`, `form-blank-rows` takes `{form, rows, reason}`, `master-order-status` takes `{open, completed, completion_field, reason}`, `om-team-assigned` takes `{assigned, reason}`. Each PUT answers the full GET body.

## Web

`pages/settings/SettingsOther.tsx`: one card per setting with its current value; a person with admin.settings edit gets a Save per card that asks for the reason (FormDialog) and PUTs. Read-only without the edit grant. i18n en/ar under `settingsOther.*`; WHERE_USED entry `data/other`; hybrid pass-through lines in `mocks/realApi.ts` (and the missing `put /settings/feature-flags/:key` line, a repair of the flags follow-up). Tests `settingsOther.test.tsx` (5) and `apps/api/test/settings-gap.test.ts` (CI).
