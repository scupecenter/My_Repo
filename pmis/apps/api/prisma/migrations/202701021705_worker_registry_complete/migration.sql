-- 202701021705_worker_registry_complete (Report2 A1/A2): every background loop in the job registry, one job_runs row per pass.
-- Mirror: db/sql/202701021705_worker_registry_complete.sql (kept byte-identical).
--
-- Reused, unchanged: job_registry / job_enabled(code) / job_registry_json() / admin_save_job_registry(rows, reason, version)
-- (1097: switch with a reason, the version and the audit row job_registry_update; a tick is never added or deleted there),
-- job_runs / job_run_start / job_run_finish (0045), the Logs > Job runs panel, which lists every registry row.
-- This migration only widens the cadence list with 'minutes' and seeds the loops that were missing, all default ON, so no
-- behaviour changes until an admin switches a loop off. It preserves #2047 (alert_rules, link_triggers, calendar_year_reset,
-- dashboard_snapshot) and #2032 (the loops outside jobs.service), with codes equal to the job_runs name of the pass
-- (mail_send, outbound_send, document_text_index, import_batch_resume, log_purge, historical_waiver_expire) so registry,
-- run history and audit context name the same thing. External integrations keep their own OFF defaults (SMTP, VAPID web
-- push, outbound destinations, weather, OCR): a registry row never switches an external channel on.
-- No table, no function, no permission key, no role, no grant change. job_runs.name stays free text on purpose: historical
-- and request-triggered runs (zip/master exports) have no registry row, so no foreign key is added.
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE c text;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'public.job_registry'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%cadence%' LOOP
    EXECUTE format('ALTER TABLE public.job_registry DROP CONSTRAINT %I', c);
  END LOOP;
  ALTER TABLE public.job_registry ADD CONSTRAINT job_registry_cadence_check CHECK (cadence IN ('minutes', 'hourly', 'daily', 'weekly'));
END $$;

INSERT INTO job_registry (code, label_en, label_ar, cadence) VALUES
  ('daily', 'Daily job (SLA and reminders)', 'المهام اليومية (SLA والتذكيرات)', 'daily'),
  ('alert_rules', 'Alert rules', 'قواعد التنبيه', 'daily'),
  ('link_triggers', 'Link triggers (proposals)', 'محفزات الربط (اقتراحات)', 'daily'),
  ('calendar_year_reset', 'Calendar year reset', 'إعادة ضبط تقويم السنة', 'daily'),
  ('dashboard_snapshot', 'Weekly dashboard snapshot', 'لقطة لوحة المتابعة الأسبوعية', 'daily'),
  ('security_alerts', 'Security alert evaluation', 'تقييم تنبيهات الأمان', 'minutes'),
  ('backup_check', 'Backup missing check', 'فحص غياب النسخ الاحتياطي', 'hourly'),
  ('historical_waiver_expire', 'Historical entry waiver expiry', 'انتهاء إعفاء الإدخال التاريخي', 'minutes'),
  ('daily_plan', 'Daily plan lock and reminder', 'قفل الخطة اليومية والتذكير', 'minutes'),
  ('log_purge', 'Log retention purge', 'تنظيف السجلات حسب الاحتفاظ', 'daily'),
  ('integrity_chain', 'Log integrity chain check', 'فحص سلسلة سلامة السجلات', 'daily'),
  ('storage_purge', 'Expired export purge', 'تنظيف التصديرات المنتهية', 'daily'),
  ('malware_rescan', 'Malware rescan', 'إعادة فحص البرمجيات الخبيثة', 'daily'),
  ('mail_send', 'Outgoing mail queue', 'طابور البريد الصادر', 'minutes'),
  ('web_push', 'Web push sending', 'إرسال إشعارات المتصفح', 'minutes'),
  ('outbound_send', 'Outbound webhook queue', 'طابور الويب هوك الصادر', 'minutes'),
  ('document_text_index', 'Document text indexing', 'فهرسة نصوص المستندات', 'minutes'),
  ('document_ocr', 'Document OCR pass', 'مسح المستندات ضوئيًا', 'minutes'),
  ('import_batch_resume', 'Import resume sweep', 'استئناف الاستيراد المتوقف', 'minutes'),
  ('export_schedules', 'Scheduled and unattended exports', 'التصدير المجدول وغير المراقب', 'hourly'),
  ('weather_refresh', 'Weather refresh', 'تحديث الطقس', 'minutes'),
  ('data_reset_cooloff', 'Data reset cool-off notice', 'إشعار فترة تهدئة إعادة الضبط', 'minutes')
ON CONFLICT (code) DO NOTHING;
