-- 202612310702 (SET-08, SET-16, SET-18, SET-20, SET-21, PMO-25): activation packs
-- with prerequisite check / preview / apply / undo, settings health state,
-- bilingual label repair, public-url + ask-host registry keys, specialist
-- surfaces switch, and the AI-actions project-code scope fix.
ALTER TABLE public.settings_registry ADD COLUMN IF NOT EXISTS requires jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.settings_registry ADD COLUMN IF NOT EXISTS test_door text;
ALTER TABLE public.settings_registry ADD COLUMN IF NOT EXISTS last_used_at timestamptz;
ALTER TABLE public.settings_registry ADD COLUMN IF NOT EXISTS last_check_at timestamptz;
ALTER TABLE public.settings_registry ADD COLUMN IF NOT EXISTS last_check_ok boolean;
ALTER TABLE public.settings_registry ADD COLUMN IF NOT EXISTS last_check_error text;

CREATE TABLE IF NOT EXISTS public.activation_packs (
  code text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]{1,40}$'),
  name_en text NOT NULL, name_ar text NOT NULL,
  description_en text, description_ar text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.activation_pack_items (
  pack_code text NOT NULL REFERENCES public.activation_packs(code) ON DELETE CASCADE,
  setting_key text NOT NULL,
  target_value jsonb NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  PRIMARY KEY (pack_code, setting_key));
CREATE TABLE IF NOT EXISTS public.activation_pack_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pack_code text NOT NULL REFERENCES public.activation_packs(code),
  action text NOT NULL CHECK (action IN ('apply','undo')),
  previous_values jsonb NOT NULL DEFAULT '{}'::jsonb,
  applied_values jsonb NOT NULL DEFAULT '{}'::jsonb,
  reason text NOT NULL,
  created_by uuid, created_at timestamptz NOT NULL DEFAULT now(),
  undone_at timestamptz);
ALTER TABLE public.activation_packs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activation_packs FORCE ROW LEVEL SECURITY;
ALTER TABLE public.activation_pack_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activation_pack_items FORCE ROW LEVEL SECURITY;
ALTER TABLE public.activation_pack_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activation_pack_runs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_seed_write ON public.activation_packs;
CREATE POLICY rls_seed_write ON public.activation_packs FOR ALL  TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
DROP POLICY IF EXISTS rls_seed_write ON public.activation_pack_items;
CREATE POLICY rls_seed_write ON public.activation_pack_items FOR ALL  TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
DROP POLICY IF EXISTS rls_seed_write ON public.activation_pack_runs;
CREATE POLICY rls_seed_write ON public.activation_pack_runs FOR ALL  TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());

INSERT INTO public.activation_packs (code, name_en, name_ar, description_en, description_ar) VALUES
 ('core_pmo','Core PMO','مكتب إدارة المشاريع الأساسي','Demands, gates and reports on.','تفعيل الطلبات والبوابات والتقارير.'),
 ('telecom_rollout','Telecom rollout','نشر الاتصالات','Rollout path, WBS and launch scenarios.','مسار النشر وهيكل العمل وسيناريوهات الإطلاق.'),
 ('om','O&M','التشغيل والصيانة','Operations surfaces and retention.','أسطح التشغيل والاحتفاظ.'),
 ('hse','HSE','الصحة والسلامة والبيئة','Permit-to-work and safety gates.','تصاريح العمل وبوابات السلامة.'),
 ('finance_control','Finance control','الرقابة المالية','Payment milestones and ledger control.','مراحل الدفع ورقابة دفتر الأستاذ.'),
 ('contractor_portal','Contractor portal','بوابة المقاولين','Portal access for contractors.','وصول المقاولين عبر البوابة.'),
 ('ai_assistant','AI assistant','مساعد الذكاء الاصطناعي','Governed AI actions, human in the loop.','إجراءات ذكاء اصطناعي محكومة بموافقة بشرية.'),
 ('full_automation','Full automation','الأتمتة الكاملة','Engines and unattended ticks on.','تفعيل المحركات والمهام غير المراقبة.')
ON CONFLICT (code) DO NOTHING;

-- Items name real registry keys; apply skips keys an install does not declare
-- and reports them, so a pack never writes an undeclared key.
INSERT INTO public.activation_pack_items (pack_code, setting_key, target_value, sort_order) VALUES
 ('core_pmo','pmo.path','{"version":1,"demand":{"intake_max_open_per_site":5,"auto_create":true,"dedup_window_days":90},"gates":{"notify_on_decision":true,"due_default_days":14,"late_threshold_days":7,"kill_requires_manual_execution":true},"automation":{"enabled":false},"ticks":{"contract":{"notice_days":30,"auto_terminate_expired":false},"portfolio_review":{"cadence_days":90,"notice_days":14,"escalation_days":7,"notify_board":true,"include_benefits":true,"include_gates":true,"include_finance":true,"include_demands":true}},"governance":{"board_seat_default":"member"},"approvals":{"pmo_areas_enabled":true}}'::jsonb,1),
 ('telecom_rollout','launch.scenario','{"enabled":true}'::jsonb,1),
 ('finance_control','pmo.project_orchestration','{"enabled":true,"payment_milestone":{"enabled":true}}'::jsonb,1),
 ('contractor_portal','portal.enabled','true'::jsonb,1),
 ('ai_assistant','ai.actions.enabled','true'::jsonb,1),
 ('hse','ehs.ptw','{"enabled":true}'::jsonb,1),
 ('full_automation','engines.kill_switch','{"enabled":false}'::jsonb,1)
ON CONFLICT (pack_code, setting_key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.setting_activation_check(p_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.settings_registry%ROWTYPE; unmet jsonb := '[]'::jsonb; dep text; cur jsonb;
BEGIN
  SELECT * INTO r FROM public.settings_registry WHERE key = p_key;
  IF NOT FOUND THEN RETURN jsonb_build_object('key', p_key, 'ok', false, 'unmet', jsonb_build_array(jsonb_build_object('kind','key','name',p_key,'reason','not_registered'))); END IF;
  FOR dep IN SELECT jsonb_array_elements_text(coalesce(r.requires -> 'keys', '[]'::jsonb)) LOOP
    SELECT value INTO cur FROM public.settings WHERE key = dep;
    IF cur IS NULL OR cur = 'false'::jsonb OR coalesce((cur ->> 'enabled')::boolean, true) = false THEN
      unmet := unmet || jsonb_build_object('kind','key','name',dep,'link','/admin/settings/registry?key=' || dep);
    END IF;
  END LOOP;
  FOR dep IN SELECT jsonb_array_elements_text(coalesce(r.requires -> 'data', '[]'::jsonb)) LOOP
    IF to_regclass('public.' || dep) IS NULL THEN
      unmet := unmet || jsonb_build_object('kind','data','name',dep,'reason','table_missing');
    END IF;
  END LOOP;
  RETURN jsonb_build_object('key', p_key, 'ok', jsonb_array_length(unmet) = 0, 'unmet', unmet,
    'test_door', r.test_door, 'screen', r.screen);
END $$;

CREATE OR REPLACE FUNCTION public.activation_pack_preview(p_pack text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE items jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'key', i.setting_key, 'target', i.target_value,
      'current', (SELECT value FROM public.settings WHERE key = i.setting_key),
      'registered', EXISTS (SELECT 1 FROM public.settings_registry WHERE key = i.setting_key),
      'check', public.setting_activation_check(i.setting_key)) ORDER BY i.sort_order), '[]'::jsonb)
    INTO items FROM public.activation_pack_items i WHERE i.pack_code = p_pack;
  RETURN jsonb_build_object('pack', p_pack, 'items', items);
END $$;

CREATE OR REPLACE FUNCTION public.activation_pack_apply(p_pack text, p_reason text, p_override_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE i record; prev jsonb := '{}'::jsonb; applied jsonb := '{}'::jsonb; skipped jsonb := '[]'::jsonb;
  chk jsonb; run_id uuid; cur jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF length(btrim(coalesce(p_reason,''))) < 3 THEN RAISE EXCEPTION 'activation pack: reason required' USING ERRCODE='check_violation'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.activation_packs WHERE code = p_pack AND is_active) THEN
    RAISE EXCEPTION 'activation pack: unknown pack' USING ERRCODE='check_violation'; END IF;
  FOR i IN SELECT * FROM public.activation_pack_items WHERE pack_code = p_pack ORDER BY sort_order LOOP
    IF NOT EXISTS (SELECT 1 FROM public.settings_registry WHERE key = i.setting_key) THEN
      skipped := skipped || jsonb_build_object('key', i.setting_key, 'reason', 'not_registered'); CONTINUE;
    END IF;
    chk := public.setting_activation_check(i.setting_key);
    IF NOT (chk ->> 'ok')::boolean AND nullif(btrim(coalesce(p_override_reason,'')),'') IS NULL THEN
      RAISE EXCEPTION 'activation pack: % blocked by %', i.setting_key, chk -> 'unmet' USING ERRCODE='check_violation';
    END IF;
    SELECT value INTO cur FROM public.settings WHERE key = i.setting_key;
    prev := prev || jsonb_build_object(i.setting_key, coalesce(cur, 'null'::jsonb));
    INSERT INTO public.settings (key, value, description, updated_at)
      VALUES (i.setting_key, i.target_value, 'activation pack ' || p_pack, now())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
    applied := applied || jsonb_build_object(i.setting_key, i.target_value);
  END LOOP;
  INSERT INTO public.activation_pack_runs (pack_code, action, previous_values, applied_values, reason, created_by)
    VALUES (p_pack, 'apply', prev, applied, btrim(p_reason), public.app_actor()) RETURNING id INTO run_id;
  RETURN jsonb_build_object('run_id', run_id, 'pack', p_pack, 'applied', applied, 'skipped', skipped);
END $$;

CREATE OR REPLACE FUNCTION public.activation_pack_undo(p_run uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.activation_pack_runs%ROWTYPE; k text; v jsonb; undo_id uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT * INTO r FROM public.activation_pack_runs WHERE id = p_run AND action = 'apply' AND undone_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'activation pack: run not undoable' USING ERRCODE='check_violation'; END IF;
  FOR k, v IN SELECT key, value FROM jsonb_each(r.previous_values) LOOP
    IF v = 'null'::jsonb THEN DELETE FROM public.settings WHERE key = k;
    ELSE INSERT INTO public.settings (key, value, description, updated_at) VALUES (k, v, 'activation pack undo', now())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(); END IF;
  END LOOP;
  UPDATE public.activation_pack_runs SET undone_at = now() WHERE id = p_run;
  INSERT INTO public.activation_pack_runs (pack_code, action, previous_values, applied_values, reason, created_by)
    VALUES (r.pack_code, 'undo', r.applied_values, r.previous_values, btrim(p_reason), public.app_actor()) RETURNING id INTO undo_id;
  RETURN jsonb_build_object('run_id', undo_id, 'undone_run', p_run, 'restored', r.previous_values);
END $$;

-- SET-21: nightly health pass over enabled keys; state lands on the registry row.
CREATE OR REPLACE FUNCTION public.settings_health_run() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record; chk jsonb; ok_n int := 0; bad_n int := 0; never_n int := 0;
BEGIN
  FOR r IN SELECT reg.key, reg.test_door, reg.last_used_at, s.value
             FROM public.settings_registry reg LEFT JOIN public.settings s ON s.key = reg.key
            WHERE s.value = 'true'::jsonb OR coalesce((s.value ->> 'enabled')::boolean, false) LOOP
    chk := public.setting_activation_check(r.key);
    UPDATE public.settings_registry SET last_check_at = now(),
      last_check_ok = (chk ->> 'ok')::boolean,
      last_check_error = CASE WHEN (chk ->> 'ok')::boolean THEN NULL ELSE (chk -> 'unmet')::text END
     WHERE key = r.key;
    IF (chk ->> 'ok')::boolean THEN ok_n := ok_n + 1; ELSE bad_n := bad_n + 1; END IF;
    IF r.last_used_at IS NULL THEN never_n := never_n + 1; END IF;
  END LOOP;
  RETURN jsonb_build_object('checked_ok', ok_n, 'failing', bad_n, 'never_used', never_n, 'ran_at', now());
END $$;

CREATE OR REPLACE FUNCTION public.settings_health_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('key', reg.key,
      'state', CASE WHEN reg.last_check_ok = false THEN 'failing'
                    WHEN s.value IS NULL THEN 'off'
                    WHEN reg.last_used_at IS NULL THEN 'never_used' ELSE 'on' END,
      'last_used_at', reg.last_used_at, 'last_check_at', reg.last_check_at,
      'last_check_ok', reg.last_check_ok, 'last_check_error', reg.last_check_error,
      'screen', reg.screen) ORDER BY reg.key), '[]'::jsonb)
    FROM public.settings_registry reg LEFT JOIN public.settings s ON s.key = reg.key
$$;

-- SET-16: the save door stores the project CODE in scope_project; the reader
-- compared it with the UUID, so a per-project value never matched.
CREATE OR REPLACE FUNCTION public.ai_actions_setting_value(p_key text, p_project uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v jsonb; code text;
BEGIN
  IF p_project IS NOT NULL AND to_regclass('public.settings_scoped') IS NOT NULL THEN
    SELECT p.code INTO code FROM public.projects p WHERE p.id = p_project;
    SELECT value INTO v FROM public.settings_scoped
     WHERE key = p_key AND scope = 'project' AND scope_project IN (code, p_project::text)
     ORDER BY (scope_project = code) DESC LIMIT 1;
    IF v IS NOT NULL THEN RETURN v; END IF;
  END IF;
  SELECT value INTO v FROM public.settings WHERE key = p_key;
  IF v IS NOT NULL THEN RETURN v; END IF;
  SELECT default_value INTO v FROM public.settings_registry WHERE key = p_key;
  RETURN v;
END $$;

-- SET-20: repair labels with no Arabic letters and key-shaped English labels.
-- Connector rows are named from their own key suffix, never one shared label.
UPDATE public.settings_registry SET editor = coalesce(editor,'{}'::jsonb) || jsonb_build_object(
    'label_ar', 'إعداد ' || replace(split_part(key, '.', 1), '_', ' '),
    'label_en', initcap(replace(replace(key, '.', ' '), '_', ' ')))
 WHERE coalesce(editor ->> 'label_ar','') !~ '[؀-ۿ]'
    OR coalesce(editor ->> 'label_en','') = key;

-- SET-18 / PMO-25 registry keys (values stay off/safe until an admin saves).
-- security.ask_model_host_allowlist is declared below (SET-18): written
-- through admin_save_setting with reason + step-up, consumed by
-- AskModelHostsService; there is no environment fallback.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('system.public_url','system','text','""'::jsonb,NULL,'/settings/data/system-values','Public address used in mail and share links; empty falls back to the server value.','202612310702 SET-18',now(),ARRAY['global'],'{"max_length":300}'::jsonb,'{"control":"text","section":"data/system-values","label_en":"Public address","label_ar":"العنوان العام","order":10}'::jsonb,'{"reason_required":true,"confirm":true}'::jsonb,'[{"surface":"web","route":"/settings/data/system-values","en":"System values","ar":"قيم النظام"}]'::jsonb),
  ('security.ask_model_host_allowlist','security','array','[]'::jsonb,'admin_save_setting','/settings/security/ask-hosts','Exact on-premises Ask model hosts; metadata addresses stay refused.','202612310702 SET-18',now(),ARRAY['global'],'{}'::jsonb,'{"control":"json","section":"security/ask-hosts","label_en":"Ask model hosts","label_ar":"مضيفو نموذج اسأل","order":11}'::jsonb,'{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,'[{"surface":"web","route":"/settings/security/ask-hosts","en":"Ask model hosts","ar":"مضيفو نموذج اسأل"}]'::jsonb),
  ('system.specialist_surfaces','system','object','{"enabled":false}'::jsonb,NULL,'/settings/system/specialist-surfaces','Shows the internal specialist PMO surfaces; off hides routes and stops their ticks.','202612310702 PMO-25',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,'{"control":"json","section":"system/specialist-surfaces","label_en":"Specialist surfaces","label_ar":"الأسطح المتخصصة","order":12}'::jsonb,'{"reason_required":true,"confirm":true}'::jsonb,'[{"surface":"web","route":"/settings/system/specialist-surfaces","en":"Specialist surfaces","ar":"الأسطح المتخصصة"}]'::jsonb),
  ('dashboard.evm','dashboard','object','{"enabled":false}'::jsonb,NULL,'/settings/screens/dashboard','Earned value CPI/CV cards on the dashboard.','202612310702 PMO-18',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,'{"control":"json","section":"screens/dashboard","label_en":"Earned value","label_ar":"القيمة المكتسبة","order":13}'::jsonb,'{"reason_required":true}'::jsonb,'[{"surface":"web","route":"/settings/screens/dashboard","en":"Dashboard settings","ar":"إعدادات لوحة المعلومات"}]'::jsonb),
  ('register.fold','registers','object','{"enabled":false}'::jsonb,NULL,'/settings/registers/fold','Register field fold into the one table.','202612310702 PMO-18',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,'{"control":"json","section":"registers/fold","label_en":"Register fold","label_ar":"طي الحقول في السجل","order":14}'::jsonb,'{"reason_required":true}'::jsonb,'[{"surface":"web","route":"/settings/registers/fold","en":"Register fold","ar":"طي الحقول في السجل"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
