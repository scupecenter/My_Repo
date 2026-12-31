-- 202612311820_dom09_orchestration_settings (DOM-09): the orchestration
-- form wrote keys the engine never reads (require_package/require_plans/
-- require_gates/plan_domains/payment_milestone.pct) and the assignment
-- cards saved unregistered keys (422). This migration strips the stray
-- keys from stored values and registry defaults, registers
-- pmo.assignment.settings + pmo.assignment.hub.settings with defaults
-- and validation, declares allowed_keys for the three object settings,
-- and installs the settings guard that rejects unknown keys inside
-- object settings carrying an allowed_keys schema (incl. the nested
-- payment_milestone object). Stray project-board keys are removed.
-- Mirror: prisma migration byte-identical. RESET: settings KEEP.

-- 1) Strip stray orchestration keys from the stored value.
UPDATE public.settings
   SET value = (value - 'require_package' - 'require_plans' - 'require_gates' - 'plan_domains')
               || jsonb_build_object('payment_milestone',
                    coalesce(value -> 'payment_milestone', '{}'::jsonb) - 'pct')
 WHERE key = 'pmo.project_orchestration' AND jsonb_typeof(value) = 'object';

UPDATE public.settings_registry
   SET default_value = (default_value - 'require_package' - 'require_plans'
                        - 'require_gates' - 'plan_domains')
               || jsonb_build_object('payment_milestone',
                    coalesce(default_value -> 'payment_milestone', '{}'::jsonb) - 'pct'),
       validation = coalesce(validation, '{}'::jsonb) || '{
         "required_keys":["enabled","require_plc_package","require_initiation_plans","require_wbs","require_stage_gates","require_steering","payment_milestone","can_execute"],
         "allowed_keys":["enabled","require_plc_package","require_initiation_plans","initiation_plan_domains","require_wbs","require_wbs_dictionary","require_stage_gates","stage_gate_keys","require_steering","payment_milestone","can_execute"],
         "nested_allowed_keys":{"payment_milestone":["enabled","require_po","require_ipc","require_approval","weight_group"]}
       }'::jsonb,
       screen = '/admin/settings/pmo/overview',
       updated_at = now()
 WHERE key = 'pmo.project_orchestration';

-- 2) Register the two assignment keys (defaults + validation) and seed
--    their stored values so saving from the card never returns 422.
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('pmo.assignment.settings',
   '{"enabled": false, "sla_hours": 24, "escalation_hours": 48, "inbox_limit": 50, "work_types": []}'::jsonb,
   'PMO assignment settings (DOM-09): off by default; edited only through admin_save_setting.', now()),
  ('pmo.assignment.hub.settings',
   '{"enabled": false, "inbox_limit": 50, "escalation_hours": 48}'::jsonb,
   'PMO assignment hub settings (DOM-09): off by default; edited only through admin_save_setting.', now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('pmo.assignment.settings', 'pmo', 'object',
   '{"enabled": false, "sla_hours": 24, "escalation_hours": 48, "inbox_limit": 50, "work_types": []}'::jsonb,
   'admin_save_setting', '/admin/settings/pmo/overview',
   'PMO assignment: SLA/escalation hours, inbox limit and work types with AR/EN names. Off by default.',
   'settings registry assignment key (202612311820 DOM-09)', now(), ARRAY['global'],
   '{"required_keys":["enabled"],"allowed_keys":["enabled","sla_hours","escalation_hours","inbox_limit","work_types"]}'::jsonb,
   '{"control":"card","section":"pmo/governance","label_en":"PMO assignment","label_ar":"تعيين مكتب إدارة المشاريع","order":107}'::jsonb,
   '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/pmo/overview","en":"PMO assignment settings card","ar":"بطاقة إعدادات تعيين مكتب إدارة المشاريع"}]'::jsonb),
  ('pmo.assignment.hub.settings', 'pmo', 'object',
   '{"enabled": false, "inbox_limit": 50, "escalation_hours": 48}'::jsonb,
   'admin_save_setting', '/admin/settings/pmo/overview',
   'PMO assignment hub: inbox limit and escalation hours. Off by default.',
   'settings registry assignment hub key (202612311820 DOM-09)', now(), ARRAY['global'],
   '{"required_keys":["enabled"],"allowed_keys":["enabled","inbox_limit","escalation_hours"]}'::jsonb,
   '{"control":"card","section":"pmo/governance","label_en":"PMO assignment hub","label_ar":"مركز تعيين مكتب إدارة المشاريع","order":108}'::jsonb,
   '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/pmo/overview","en":"PMO assignment hub settings card","ar":"بطاقة إعدادات مركز التعيين"}]'::jsonb)
ON CONFLICT (key) DO UPDATE SET
  validation = EXCLUDED.validation, screen = EXCLUDED.screen, updated_at = now();

-- 3) Remove stray project-board keys if a broken save ever stored them.
DELETE FROM public.settings
 WHERE key IN ('governance.project_board_escalation_policy', 'governance.project_board_badge');
DELETE FROM public.settings_registry
 WHERE key IN ('governance.project_board_escalation_policy', 'governance.project_board_badge');

-- 4) Settings guard: reject unknown keys inside object settings that
--    declare allowed_keys (and nested_allowed_keys per sub-object).
CREATE OR REPLACE FUNCTION public.settings_object_allowed_keys_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_validation jsonb;
  v_allowed text[];
  v_unknown text;
  v_nested record;
BEGIN
  IF NEW.value IS NULL OR jsonb_typeof(NEW.value) <> 'object' THEN
    RETURN NEW;
  END IF;
  SELECT r.validation INTO v_validation
    FROM public.settings_registry r WHERE r.key = NEW.key;
  IF v_validation IS NULL OR NOT (v_validation ? 'allowed_keys') THEN
    RETURN NEW;
  END IF;
  SELECT array_agg(x) INTO v_allowed
    FROM jsonb_array_elements_text(v_validation -> 'allowed_keys') x;
  SELECT string_agg(k, ', ' ORDER BY k) INTO v_unknown
    FROM jsonb_object_keys(NEW.value) k
   WHERE NOT (k = ANY (v_allowed));
  IF v_unknown IS NOT NULL THEN
    RAISE EXCEPTION 'unknown settings key(s) for %: %', NEW.key, v_unknown
      USING ERRCODE = 'check_violation';
  END IF;
  FOR v_nested IN
    SELECT e.key AS sub, e.value AS allowed
      FROM jsonb_each(coalesce(v_validation -> 'nested_allowed_keys', '{}'::jsonb)) e
  LOOP
    IF jsonb_typeof(NEW.value -> v_nested.sub) = 'object' THEN
      SELECT array_agg(x) INTO v_allowed
        FROM jsonb_array_elements_text(v_nested.allowed) x;
      SELECT string_agg(k, ', ' ORDER BY k) INTO v_unknown
        FROM jsonb_object_keys(NEW.value -> v_nested.sub) k
       WHERE NOT (k = ANY (v_allowed));
      IF v_unknown IS NOT NULL THEN
        RAISE EXCEPTION 'unknown settings key(s) for %.%: %', NEW.key, v_nested.sub, v_unknown
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END LOOP;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS settings_object_allowed_keys_guard ON public.settings;
CREATE TRIGGER settings_object_allowed_keys_guard
  BEFORE INSERT OR UPDATE OF key, value ON public.settings
  FOR EACH ROW EXECUTE FUNCTION public.settings_object_allowed_keys_guard();

-- DOM-09 repair: definer owner for every door; sham_app EXECUTE only for
-- entry doors (API/job-called), internal helpers stay owner-only.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY['settings_object_allowed_keys_guard'])
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC', r.proname, r.args);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%I(%s) OWNER TO sham_definer', r.proname, r.args);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_definer', r.proname, r.args);
    END IF;
    IF r.proname = ANY (ARRAY[])
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_app', r.proname, r.args);
    END IF;
  END LOOP;
END $$;
