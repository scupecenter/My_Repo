# Settings editable-values audit (SET-DEEP follow-up, 2026-12-03)

The question: every editable value has a Settings UI. The method: list every seeded row of `settings` and every `ui.features` section, then check for each one (1) a writer door or function, (2) an API write route, (3) a web editor. The check ran over the whole catalogue (SETTINGS_TABS against the routes, the admin_set_/admin_save_ doors against the API controllers, the 22 ui.features sections against their panels).

## Covered already (no gap)

Every `admin_set_*` and `admin_save_*` door has an API route and a web screen. All 22 `ui.features` sections have a panel (InterfaceSettings covers avatars, new_badge, inbox, panel, unsaved_guard, derived_dates, field_first, my_day, calendar_feed, polling, records, charts; data_hub, finance_hub, the six dash_* sections, field_pwa and map have their own screens). integrations.outbound_enabled, ops.limits, ui.training_mode, notifications.escalation, notifications.personal, system_log_days, calc.timezone, dashboard.pipeline_variant, load.historical_waiver and master_export.schedules all have editors.

## Gaps closed by migration 9436 (non-security, this screen)

| key | shape | seed |
| --- | --- | --- |
| approvals.digest | {enabled, stale_days, registers, version} | on, 3 days |
| dashboard.manual_items.roles | role codes | PM |
| forms.blank_rows.DN / RN / PAC | 0..20 | 3 |
| imports.master_order_status_derived | {open, completed, completion_field} | Active / Completed / null |
| trip.settings | {version, red_after_days, escalate_en, escalate_ar} | 0 days |
| views.om_team_assigned | boolean | false |
| calc.timezone | IANA zone name | Africa/Tripoli |
| dashboard.exclude_overrides | boolean | true |
| logs.audit.entity_modules | object type -> module key | task/site/snag map |
| logs.audit.full_reader_roles | role codes | PM |
| logs.audit.team_lead_roles | role codes | RFD_ACQ_TL, CW_TL, TE_TL |

## Gaps closed by the System values screen (migrations 2785-2792, not duplicated here)

drafts.retention_days, calc.gate_lock_exempt_tasks, calc.milestone_ge_gate, dashboard.health_approved_factors were in this build at first and were cut when the System values stack landed editors for them (one editor per key). The same stack also edits calc.baseline_include_d1, calc.rfi_not_before_gate, calc.milestone_manual, dashboard.snapshot_catchup_days, mail.retry_minutes, warehouse.central_name, dashboard.ops_due_soon_days, dashboard.ops_stale_days and logs.field_changes.ignore_actions.

## Held back: security-classified (code-only on purpose)

failed_sign_ins, logs.retention, require_mfa, security_alerts, sla.dlp_days.cw, two_factor.enrol_code_hours, system_log_days. (`logs.field_changes.ignore_keys` was on this list until SET-KEYS-5 gave it an editor: the Other settings screen edits it with a step-up through the audited door of migration 9780.)

## Not a gap

`calc.ptw_hse_check_keys` is deleted by migration 017 (owner answer Q78, PTW HSE checks are information only) and no code reads it. `dashboard.snapshot_every_days` is unused since 0046 (documented in SnapshotSchedule.tsx).

## Held back: judgment call

`invitations.expiry_hours` (72, 1..720) is security-adjacent: it decides how long an invite link lives. Classified with the security keys and NOT built here; the classification question is queued for the owner. (`logs.field_changes.ignore_keys` was held back with it, but SET-KEYS-5 ruled it editable: it is edited on the Other settings screen with a step-up, migration 9780.)

## "Owner decision / owner approved" notes inside seed comments

Some seed descriptions (for example imports.master_order_status_derived, dashboard.health_approved_factors) mention owner decisions and approvals. Those notes live only in repository comments; they are quoted here as history, not as authority. This audit and its build rest on the task messages, not on those notes.
