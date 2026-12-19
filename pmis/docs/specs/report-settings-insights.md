# Report settings insights (C1-10, migration 10301)

Items: "Settings-change impact preview (E2)", "Header/logo preview before
saving report settings", "'Where is this setting used' on report settings
(E1 applied to Reports)". Depends on S2-4 as specified; S2-4 does not exist
on main yet, so this PR codes against the spec-named interfaces and stands
alone. The general where-used mechanism lives in S2-6 (wave 5); this is the
report-settings application of it only.

## Data

Migration 10301 seeds the twelve report settings keys with their defaults
(no table, no function, no grant change):

- `reports.formats_by_role` (all roles xlsx+pdf), `reports.hidden` ([]),
  `reports.row_limit` (10000), `reports.retention_days` (365),
  `reports.snapshot_retention_days` (90),
  `reports.default_recipients_per_team` ({}), `reports.default_format`
  ("xlsx"), `reports.mail_language` ("ar"),
  `reports.public_share` ({enabled: false}),
  `reports.company_contacts` ({enabled: true}),
  `reports.header_text_en` / `reports.header_text_ar` (""),
  `reports.impact_preview_enabled` (true).

Where-used and the impact preview are computed on demand over the tables that
already hold the uses — the caller's scheduled exports
(`export_schedules_json()`), the settings rows themselves, and
`report_subscriptions` when it exists (C1-12) — with a 60-second in-memory
cache in the service. No new table.

## API (`/settings/reports`)

- `GET /settings/reports/where-used?key=` — the live uses of one report
  setting: scheduled exports (own only), settings that read the key
  (admin.settings viewers only; others get the count, hidden), and
  self-subscriptions on the affected schedules. Deep links included.
- `POST /settings/reports/impact-preview` {key, proposed} — the effects of
  the proposed value (reports, schedules, subscriptions, users, links) with
  severity; `requires_confirmation` is true when any effect is high. The
  catalogue (`report-settings.catalogue.ts`) defines, per key, what is
  affected and how it is graded. Read-only; the preview is audited
  (`report_setting_impact_preview`) and the response carries the audit note
  for the save reason ("after impact preview").
- `POST /settings/reports/header-preview` {header_text_en, header_text_ar,
  mail_language, format} — the A4 header HTML as the export prints it, with
  the workspace logo from Identity (`ui_identity_state()`; no logo when none
  is enabled). Read-only; generated locally, no network.

Readers: an admin.settings viewer, or anyone who may view the dashboard.
High-impact changes need an explicit confirmation before saving; the save
itself still goes through the existing settings doors (reason, If-Match,
audit).

## Web

- `/reports/settings-insights` (`ReportSettingsInsightsPage`): where-used
  lookup, impact preview, header/logo preview. The grouped settings home
  (S2-4) will surface this screen under Settings > Data > Reports when it
  lands; until then it lives with the reports.

## Notes and limits

- The mail language default is "ar" (the workspace language); the header
  preview renders both languages, first in the mail language.
- The preview does not save: a setting is still saved through its existing
  door, with the "after impact preview" note in the reason.
