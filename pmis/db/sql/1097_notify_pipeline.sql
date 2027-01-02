-- 1097_notify_pipeline (FR-8 / F7, decision 8 of 15, contract 0.15.1097): one notify pipeline, one scheduler registry, one settings registry.
-- Mirror: db/sql/1097_notify_pipeline.sql (kept byte-identical).
--
-- What already exists and is REUSED, not rebuilt: the policy gate on INSERT (0530) and the personal layer (0583) apply the org policy, the
-- channel matrix, the rate cap, quiet time and dedupe to every row written; notifications_scope (0040) fills region and module; the hourly
-- and daily ticks of jobs.service.ts are the one scheduler loop; doc_sequences (0053) is the one numbering service (doc_next_number,
-- admin_save_doc_sequence, Settings screens). This migration adds the three missing single doors:
--   1. notify(event, entity, entity_id, recipients, title, body, link): THE one writer for an in-app notice. One row per recipient; the
--      existing trigger layers govern it (policy, channels, dedupe, quiet time), so a caller never re-implements them. Returns the count.
--   2. job_registry: the scheduler's own Settings list. One row per named tick of the one scheduler loop (jobs.service.ts); a tick is
--      switched off with is_active false, never deleted. job_registry_json() + admin_save_job_registry(rows, reason, version), audited
--      job_registry_update; job_enabled(code) is what the loop asks before each tick (a missing row means ON, so existing runs are unchanged).
--   3. settings_registry_json(): the one read catalogue of every settings key with its description and last change (the settings table),
--      for the Settings screens and the ops review. Read only.
-- Additive: one table (KEEP in the data reset plan, patched in place), functions. No permission, role or grant change.
SELECT set_config('app.region_ids', '*', true);

-- 1. The one notify pipeline.
CREATE OR REPLACE FUNCTION notify(p_event text, p_entity text, p_entity_id uuid, p_recipients uuid[], p_title text, p_body text DEFAULT NULL, p_link text DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int := 0; u uuid; tid uuid;
BEGIN
  IF p_event IS NULL OR p_event !~ '^[a-z][a-z0-9_]{1,60}$' THEN RAISE EXCEPTION 'bad event kind' USING ERRCODE = 'raise_exception'; END IF;
  IF p_title IS NULL OR btrim(p_title) = '' THEN RAISE EXCEPTION 'a title is required' USING ERRCODE = 'raise_exception'; END IF;
  tid := CASE WHEN p_entity = 'task' THEN p_entity_id ELSE NULL END;
  FOREACH u IN ARRAY coalesce(p_recipients, ARRAY[]::uuid[]) LOOP
    INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link)
    VALUES (u, 'in_app', p_event, btrim(p_title), p_body, tid, p_link)
    ON CONFLICT DO NOTHING;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- 2. The scheduler registry.
CREATE TABLE IF NOT EXISTS job_registry (
  code       text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]{1,60}$'),
  label_en   text NOT NULL CHECK (char_length(btrim(label_en)) BETWEEN 2 AND 120),
  label_ar   text,
  cadence    text NOT NULL CHECK (cadence IN ('hourly', 'daily', 'weekly')),
  is_active  boolean NOT NULL DEFAULT true,
  rev        integer NOT NULL DEFAULT 0,
  updated_at timestamptz,
  updated_by uuid
);
COMMENT ON TABLE job_registry IS '1097 (FR-8): the named ticks of the one scheduler loop; a tick is switched off, never deleted.';
ALTER TABLE job_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_registry FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON job_registry;
CREATE POLICY rls_select ON job_registry FOR SELECT USING (true);
DROP POLICY IF EXISTS rls_seed_write ON job_registry;
CREATE POLICY rls_seed_write ON job_registry FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

INSERT INTO job_registry (code, label_en, label_ar, cadence) VALUES
  ('notification_policy', 'Notification policy step', 'خطوة سياسة الإشعارات', 'hourly'),
  ('daily_digest', 'Daily digest', 'الملخص اليومي', 'daily'),
  ('weekly_digest', 'Weekly digest', 'الملخص الأسبوعي', 'weekly'),
  ('sla_escalation', 'SLA escalation notices', 'تنبيهات تصعيد SLA', 'hourly'),
  ('module_no_grants', 'Modules without grants notice', 'تنبيه الوحدات بلا صلاحيات', 'daily'),
  ('expiry_radar', 'Expiry radar notices', 'تنبيهات رادار الانتهاء', 'daily'),
  ('template_change_notice', 'Template change notice', 'تنبيه تغيير القوالب', 'daily'),
  ('approval_digest', 'Approval digest', 'ملخص الموافقات', 'daily'),
  ('contractor_alerts', 'Contractor alerts', 'تنبيهات المقاولين', 'daily')
ON CONFLICT (code) DO NOTHING;

CREATE OR REPLACE FUNCTION job_enabled(p_code text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT j.is_active FROM public.job_registry j WHERE j.code = p_code), true)
$$;

CREATE OR REPLACE FUNCTION job_registry_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', j.code, 'label_en', j.label_en, 'label_ar', j.label_ar, 'cadence', j.cadence,
                'is_active', j.is_active, 'updated_at', j.updated_at, 'updated_by_name', u.display_name) ORDER BY j.code), '[]'::jsonb)
              FROM public.job_registry j LEFT JOIN public.users u ON u.id = j.updated_by),
    'version', (SELECT coalesce(sum(j.rev), 0)::integer + count(*)::integer FROM public.job_registry j),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_save_job_registry(p_rows jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb; e jsonb; i int := 0; seen int := 0;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) > 100 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rows', 'invalid', 'A list of at most 100 rows.')));
  END IF;
  LOCK TABLE public.job_registry IN SHARE ROW EXCLUSIVE MODE;
  before := public.job_registry_json();
  IF p_version IS NOT NULL AND p_version <> (before ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  FOR e IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    i := i + 1;
    UPDATE public.job_registry j SET is_active = coalesce((e ->> 'is_active')::boolean, j.is_active), rev = j.rev + 1, updated_at = now(), updated_by = public.app_actor()
     WHERE j.code = e ->> 'code';
    IF NOT FOUND THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rows/' || i || '/code', 'invalid', 'A tick of the registry; a tick is never added or deleted here.'))); END IF;
    seen := seen + 1;
  END LOOP;
  PERFORM public.log_audit_write('job_registry_update', 'setting', 'job_registry', before, public.job_registry_json(), btrim(p_reason));
  RETURN public.job_registry_json();
END $$;

-- 3. The settings registry (read only).
CREATE OR REPLACE FUNCTION settings_registry_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_admin('settings', 'view') THEN RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('key', s.key, 'value', s.value #>> '{}', 'description', s.description, 'updated_at', s.updated_at,
                'updated_by_name', u.display_name) ORDER BY s.key), '[]'::jsonb)
              FROM public.settings s LEFT JOIN public.users u ON u.id = s.updated_by));
END $$;

-- the data reset plan keeps the registry (config), patched in place
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('job_registry' IN def) = 0 THEN
    IF position('''contractor_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no contractor_rules anchor'; END IF;
    def := replace(def, '''contractor_rules''', '''contractor_rules'', ''job_registry''');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  GRANT SELECT, INSERT, UPDATE ON public.job_registry TO pmis_definer;
  GRANT SELECT, UPDATE ON public.job_registry TO pmis_reset_owner;
  FOREACH f IN ARRAY ARRAY['notify(text,text,uuid,uuid[],text,text,text)', 'job_enabled(text)', 'job_registry_json()', 'admin_save_job_registry(jsonb,text,integer)', 'settings_registry_json()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION notify(text,text,uuid,uuid[],text,text,text), job_enabled(text), job_registry_json(), admin_save_job_registry(jsonb,text,integer), settings_registry_json() TO pmis_app;
  END IF;
END $$;
