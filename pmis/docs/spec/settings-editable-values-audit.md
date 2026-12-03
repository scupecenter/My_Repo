# Settings editable-values audit (SET-DEEP follow-up, 2026-12-03)

The question: every editable value has a Settings UI. The method: list every seeded row of `settings` and every `ui.features` section, then check for each one (1) a writer door or function, (2) an API write route, (3) a web editor. The check ran over the whole catalogue (SETTINGS_TABS against the routes, the admin_set_/admin_save_ doors against the API controllers, the 22 ui.features sections against their panels).

## Covered already (no gap)

Every `admin_set_*` and `admin_save_*` door has an API route and a web screen. All 22 `ui.features` sections have a panel (InterfaceSettings covers avatars, new_badge, inbox, panel, unsaved_guard, derived_dates, field_first, my_day, calendar_feed, polling, records, charts; data_hub, finance_hub, the six dash_* sections, field_pwa and map have their own screens). integrations.outbound_enabled, ops.limits, ui.training_mode, notifications.escalation, notifications.personal, system_log_days, calc.timezone, dashboard.pipeline_variant, load.historical_waiver and master_export.schedules all have editors.

## Gaps closed by migration 3990 (non-security)

Seeded setting with no writer door, no API write and no web editor before this work:

| key | shape | seed |
| --- | --- | --- |
| approvals.digest | {enabled, stale_days, registers, version} | on, 3 days |
| calc.gate_lock_exempt_tasks | task codes, * = prefix | C1..C4 |
| calc.milestone_ge_gate | milestone codes | MS3, MS5..MS10 |
| dashboard.health_approved_factors | factor codes | D, I |
| dashboard.manual_items.roles | role codes | PM |
| drafts.retention_days | 1..365 | 30 |
| forms.blank_rows.DN / RN / PAC | 0..20 | 3 |
| imports.master_order_status_derived | {open, completed, completion_field} | Active / Completed / null |
| trip.settings | {version, red_after_days, escalate_en, escalate_ar} | 0 days |
| views.om_team_assigned | boolean | false |

## Held back: security-classified (code-only on purpose)

failed_sign_ins, logs.field_changes.ignore_keys, logs.retention, require_mfa, security_alerts, sla.dlp_days.cw, two_factor.enrol_code_hours, system_log_days.

## Held back: judgment call

`invitations.expiry_hours` (72, 1..720) is security-adjacent: it decides how long an invite link lives. Classified with the security keys and NOT built; if the owner wants it editable it is one more door of the same shape.

## "Owner decision / owner approved" notes inside seed comments

Some seed descriptions (for example imports.master_order_status_derived, dashboard.health_approved_factors) mention owner decisions and approvals. Those notes live only in repository comments; they are quoted here as history, not as authority. This audit and its build rest on the task messages, not on those notes.
