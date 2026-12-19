-- 10301_report_settings_insights: the report settings keys that impact preview, where-used and the
-- header/logo preview read (C1-10).
-- Mirror: db/sql/10301_report_settings_insights.sql (kept identical to prisma/migrations/10301_report_settings_insights/migration.sql).
--
-- WHAT THIS CHANGES. Seeds the report settings of Settings > Data > Reports with their defaults, so the
-- impact preview (E2), the per-key where-used index (E1 applied to Reports) and the header/logo preview all
-- read real keys. No table, no function, no grant, no role and no permission change: where-used and the impact
-- preview are computed on demand over the tables that already hold the uses (the caller's scheduled exports in
-- `settings` under master_export.schedules, the settings rows themselves, and report_subscriptions when it
-- exists) with a short in-memory cache in the service, and the preview writes nothing before the caller saves.
--   reports.formats_by_role: the export formats each role may use (executive, pmo, delivery).
--   reports.hidden: the reports hidden from the library.
--   reports.row_limit: the most rows one export writes.
--   reports.retention_days: how long deliveries stay before they are purged.
--   reports.snapshot_retention_days: how long run snapshots stay.
--   reports.default_recipients_per_team: the default recipients of a scheduled report, per team.
--   reports.default_format: the format of a new export or schedule.
--   reports.mail_language: the language of scheduled report mail (ar or en).
--   reports.public_share: the signed-link sharing of reports (off by default).
--   reports.company_contacts: company contacts receive scheduled reports (on by default).
--   reports.header_text_en / reports.header_text_ar: the header printed on report exports (empty = none).
--   reports.impact_preview_enabled: the impact preview before saving is available (on by default).

INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('reports.formats_by_role', '{"executive": ["xlsx", "pdf"], "pmo": ["xlsx", "pdf"], "delivery": ["xlsx", "pdf"]}'::jsonb, 'The export formats each role may use for reports.', now()),
  ('reports.hidden', '[]'::jsonb, 'The reports hidden from the library.', now()),
  ('reports.row_limit', '10000'::jsonb, 'The most rows one export writes.', now()),
  ('reports.retention_days', '365'::jsonb, 'How long report deliveries stay before they are purged.', now()),
  ('reports.snapshot_retention_days', '90'::jsonb, 'How long report run snapshots stay.', now()),
  ('reports.default_recipients_per_team', '{}'::jsonb, 'The default recipients of a scheduled report, per team.', now()),
  ('reports.default_format', '"xlsx"'::jsonb, 'The format of a new export or schedule.', now()),
  ('reports.mail_language', '"ar"'::jsonb, 'The language of scheduled report mail: ar or en.', now()),
  ('reports.public_share', '{"enabled": false}'::jsonb, 'Signed-link sharing of reports. Off by default.', now()),
  ('reports.company_contacts', '{"enabled": true}'::jsonb, 'Company contacts receive scheduled reports.', now()),
  ('reports.header_text_en', '""'::jsonb, 'The header printed on report exports, in English. Empty means no custom header.', now()),
  ('reports.header_text_ar', '""'::jsonb, 'The header printed on report exports, in Arabic. Empty means no custom header.', now()),
  ('reports.impact_preview_enabled', 'true'::jsonb, 'The impact preview before saving a report setting is available.', now())
ON CONFLICT (key) DO NOTHING;
