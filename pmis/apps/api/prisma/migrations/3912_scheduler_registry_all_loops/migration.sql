-- 3912_scheduler_registry_all_loops (U-05, one scheduler registry): the background loops outside jobs.service.ts get a job code in job_registry (1097).
-- Mirror: db/sql/3912_scheduler_registry_all_loops.sql (kept byte-identical).
--
-- Reused: job_registry, job_enabled(code), job_registry_json(), admin_save_job_registry() (1097); the toggle panel in Logs > Job runs. Added:
--   1. the cadence check also allows 'minutes' (loops that run every few seconds or minutes);
--   2. nine rows, default ON (a missing or ON row changes nothing): mail_queue, web_push, document_text, outbound_webhooks, export_schedules,
--      import_resume, job_purge, historical_waiver, daily_plan. ops_limits is not listed (it only refreshes a read cache).
-- Not registered on purpose, they stay always on: alert evaluation, the backup-missing check and the data-reset cool-off notice (safety loops).
-- Additive. No table, no RLS, no grant, no permission key.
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
  ('mail_queue', 'Outgoing mail queue', 'طابور البريد الصادر', 'minutes'),
  ('web_push', 'Web push sending', 'إرسال إشعارات المتصفح', 'minutes'),
  ('document_text', 'Document text indexing', 'فهرسة نصوص المستندات', 'minutes'),
  ('outbound_webhooks', 'Outbound webhook queue', 'طابور الويب هوك الصادر', 'minutes'),
  ('export_schedules', 'Scheduled and unattended exports', 'التصدير المجدول وغير المراقب', 'minutes'),
  ('import_resume', 'Import resume sweep', 'استئناف الاستيراد المتوقف', 'minutes'),
  ('job_purge', 'Job run history purge', 'تنظيف سجل تشغيل المهام', 'daily'),
  ('historical_waiver', 'Historical entry waiver expiry', 'انتهاء إعفاء الإدخال التاريخي', 'hourly'),
  ('daily_plan', 'Daily plan lock and reminder', 'قفل الخطة اليومية والتذكير', 'hourly')
ON CONFLICT (code) DO NOTHING;
