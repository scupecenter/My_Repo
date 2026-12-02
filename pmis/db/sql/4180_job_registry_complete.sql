-- 4180_job_registry_complete (links and relations gap 31): the four scheduler steps that were missing from the Jobs list.
-- Mirror: apps/api/prisma/migrations/4180_job_registry_complete/migration.sql (kept identical).
--
-- Why: job_registry (1097) listed nine ticks. jobs.service.ts also runs alert_rules, link_triggers, calendar_year_reset and dashboard_snapshot, but they were not in the list and never
-- asked job_enabled(), so an admin could not pause link triggers, alert rules, the calendar year reset or the weekly dashboard snapshot. Now each has a row and the service asks
-- job_enabled(code) before the step. Every row starts ON (is_active default true), so behaviour does not change until an admin switches one off with a reason.
-- Not added on purpose: the core of the daily job (sla_apply_due_sets and the tentative reminders). It keeps running; the SLA clock must not be switchable from this list.
-- Reuse: job_registry, job_enabled(), job_registry_json() and admin_save_job_registry() are unchanged. No table, no function, no permission key, no role. Seed rows only.

INSERT INTO job_registry (code, label_en, label_ar, cadence) VALUES
  ('alert_rules', 'Alert rules', 'قواعد التنبيه', 'daily'),
  ('link_triggers', 'Link triggers (proposals)', 'محفزات الربط (اقتراحات)', 'daily'),
  ('calendar_year_reset', 'Calendar year reset', 'إعادة ضبط تقويم السنة', 'daily'),
  ('dashboard_snapshot', 'Weekly dashboard snapshot', 'لقطة لوحة المتابعة الأسبوعية', 'daily')
ON CONFLICT (code) DO NOTHING;
