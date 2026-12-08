-- 3060_job_engine (ENG-25): one shared job engine; the Settings switch `jobs.engine` (default OFF) and the registry of every timer.
-- Mirror: db/sql/3060_job_engine.sql (kept byte-identical).
--
-- What already exists and is REUSED: job_registry and its Settings door (1097), job_runs (0045), job_enabled(code). This migration adds:
--   1. the registry cadence list is widened (minutely, seconds, continuous) so a timer of any cadence can be listed;
--   2. one registry row per timer (and per chain: jobs_daily, jobs_policy) that was not listed yet (default ON, so switching the engine on changes nothing until a row is switched off);
--   3. the setting `jobs.engine` = {"enabled": false, "rev": 0}: while OFF every timer runs exactly as before, with no new lock, no registry check
--      and no new run row; ON adds the shared lock, the registry check and the run row to every timer;
--   4. job_engine_on(): the one read of the switch; job_registry_json() also returns `engine`, and the version counts its changes;
--   5. the key is guarded like the other protected settings (only its door writes it);
--   6. admin_save_job_engine(on, reason, version): the audited door (job_engine_update), the same permission as the registry (settings, edit).
-- Additive: no new table, no permission key, no role, no grant change beyond EXECUTE on the new functions.
SELECT set_config('app.region_ids', '*', true);

ALTER TABLE job_registry DROP CONSTRAINT IF EXISTS job_registry_cadence_check;
ALTER TABLE job_registry ADD CONSTRAINT job_registry_cadence_check CHECK (cadence IN ('hourly', 'daily', 'weekly', 'minutely', 'seconds', 'continuous'));

INSERT INTO job_registry (code, label_en, label_ar, cadence) VALUES
  ('export_schedules',        'Scheduled exports',                 'التصدير المجدول',                'hourly'),
  ('mail_queue',              'Outgoing mail queue',               'طابور البريد الصادر',            'minutely'),
  ('import_resume',           'Resume of stalled imports',         'استئناف عمليات الاستيراد المتوقفة', 'minutely'),
  ('ops_limits',              'Operations limits refresh',         'تحديث حدود التشغيل',             'seconds'),
  ('integrity_chain',         'Log integrity chain check',         'فحص سلسلة سلامة السجلات',        'daily'),
  ('security_alerts',         'Security alert evaluation',         'تقييم تنبيهات الأمان',           'minutely'),
  ('historical_waiver_expire','Historical load waiver expiry',     'انتهاء إعفاء التحميل التاريخي',   'minutely'),
  ('daily_plan',              'Daily plan lock and reminder',      'قفل الخطة اليومية والتذكير',      'minutely'),
  ('backup_check',            'Backup missing check',              'فحص غياب النسخ الاحتياطي',        'hourly'),
  ('log_purge',               'Log retention purge',               'تنظيف السجلات حسب الاحتفاظ',     'daily'),
  ('push_send',               'Web push sending',                  'إرسال إشعارات الويب',            'seconds'),
  ('outbound_queue',          'Outbound integration queue',        'طابور التكامل الصادر',           'seconds'),
  ('document_text',           'Document text index batch',         'دفعة فهرسة نص المستندات',        'minutely'),
  ('storage_purge',           'Expired zip export purge',          'حذف ملفات الضغط المنتهية',       'daily'),
  ('storage_rescan',          'Malware rescan',                    'إعادة فحص البرمجيات الخبيثة',    'daily'),
  ('data_reset_notices',      'Data reset cool-off notices',       'إشعارات فترة تهدئة إعادة الضبط',  'minutely'),
  ('jobs_daily',              'Daily job chain',                   'سلسلة المهام اليومية',            'daily'),
  ('jobs_policy',             'Hourly notification policy chain',  'سلسلة سياسة الإشعارات كل ساعة',   'hourly')
ON CONFLICT (code) DO NOTHING;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('jobs.engine', '{"enabled": false, "rev": 0}'::jsonb, 'ENG-25: shared job engine (migration 3060). OFF = every timer runs as before; edited on the job registry screen.', now())
ON CONFLICT (key) DO NOTHING;

-- the setting changes only through its door (settings_guarded_keys of 0072); the seed row above is written before the guard exists
DROP TRIGGER IF EXISTS b_settings_jobs_engine ON settings;
DROP TRIGGER IF EXISTS b_settings_jobs_engine_update ON settings;
DROP TRIGGER IF EXISTS b_settings_jobs_engine_delete ON settings;
CREATE TRIGGER b_settings_jobs_engine BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'jobs.engine') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_jobs_engine_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'jobs.engine' OR NEW.key = 'jobs.engine') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_jobs_engine_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'jobs.engine') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION job_engine_on() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN (SELECT coalesce((SELECT (s.value ->> 'enabled')::boolean FROM public.settings s WHERE s.key = 'jobs.engine'), false));
END $$;

CREATE OR REPLACE FUNCTION job_registry_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', j.code, 'label_en', j.label_en, 'label_ar', j.label_ar, 'cadence', j.cadence,
                'is_active', j.is_active, 'updated_at', j.updated_at, 'updated_by_name', u.display_name) ORDER BY j.code), '[]'::jsonb)
              FROM public.job_registry j LEFT JOIN public.users u ON u.id = j.updated_by),
    'engine', public.job_engine_on(),
    'version', (SELECT coalesce(sum(j.rev), 0)::integer + count(*)::integer FROM public.job_registry j)
             + coalesce((SELECT (s.value ->> 'rev')::integer FROM public.settings s WHERE s.key = 'jobs.engine'), 0),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_save_job_engine(p_on boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_on IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/engine', 'invalid', 'true or false.')));
  END IF;
  LOCK TABLE public.job_registry IN SHARE ROW EXCLUSIVE MODE;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('jobs.engine', '{"enabled": false, "rev": 0}'::jsonb, 'ENG-25: shared job engine (migration 3060).', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'jobs.engine' FOR UPDATE;
  before := public.job_registry_json();
  IF p_version IS NOT NULL AND p_version <> (before ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_on, 'rev', coalesce((value ->> 'rev')::integer, 0) + 1), updated_at = now(), updated_by = public.app_actor()
   WHERE key = 'jobs.engine';
  PERFORM public.log_audit_write('job_engine_update', 'setting', 'jobs.engine', before, public.job_registry_json(), btrim(p_reason));
  RETURN public.job_registry_json();
END $$;

DO $$
DECLARE f text;
BEGIN
  GRANT SELECT, INSERT, UPDATE ON public.settings TO pmis_definer;
  FOREACH f IN ARRAY ARRAY['job_engine_on()', 'job_registry_json()', 'admin_save_job_engine(boolean,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION job_engine_on(), job_registry_json(), admin_save_job_engine(boolean,text,integer) TO pmis_app;
  END IF;
END $$;
