-- 9995_site_hub_automation_late_binding (carrier #1156, Site Hub slice 3,
-- Master decision 450, item 9662): late binding for
-- 12415_site_hub_automation_generation.
-- Mirror: db/sql/9995_site_hub_automation_late_binding.sql (kept
-- byte-identical to
-- prisma/migrations/9995_site_hub_automation_late_binding/migration.sql).
--
-- WHY. Migrations apply in lexicographic name order
-- (migration-reservations.md), so 12415 replays before 9643 creates
-- projects, before 9799 creates rollout_plans/rollout_plan_lines,
-- before register_records exists and before 4297 defines
-- automation_settings_changed_trg. On a fresh install the guarded
-- steps in 12415 therefore skip, and 4297 overwrites the narrowed
-- settings trigger function without the Site Hub rename/reorder
-- exemption. This migration sorts after all of them and installs
-- exactly those bindings, once: the generation guard, the line
-- guard, the source identity guard and the source event trigger, the
-- definer SELECT grant, and the narrowed
-- automation_settings_changed_trg (verbatim from 12415). Every step
-- is guarded and idempotent: on an existing install where 12415
-- applied last, each step finds its work already in place. No new
-- table, role, permission key or default.
SELECT set_config('app.region_ids', '*', true);

DO $$
BEGIN
  IF to_regclass('public.rollout_plans') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS site_hub_generation_guard ON public.rollout_plans';
    EXECUTE 'CREATE TRIGGER site_hub_generation_guard
      BEFORE INSERT OR UPDATE OR DELETE ON public.rollout_plans
      FOR EACH ROW
      EXECUTE FUNCTION public.site_hub_generation_guard_trg()';
  END IF;
  IF to_regclass('public.rollout_plan_lines') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS site_hub_generation_line_guard ON public.rollout_plan_lines';
    EXECUTE 'CREATE TRIGGER site_hub_generation_line_guard
      BEFORE INSERT OR UPDATE OR DELETE ON public.rollout_plan_lines
      FOR EACH ROW
      EXECUTE FUNCTION public.site_hub_generation_line_guard_trg()';
  END IF;
  IF to_regclass('public.register_records') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS site_hub_source_identity_guard ON public.register_records';
    EXECUTE 'CREATE TRIGGER site_hub_source_identity_guard
      BEFORE UPDATE OF entity_id, register_key, version_no, version
      ON public.register_records
      FOR EACH ROW
      EXECUTE FUNCTION public.site_hub_source_identity_guard_trg()';
    EXECUTE 'DROP TRIGGER IF EXISTS zz_site_hub_source_event ON public.register_records';
    EXECUTE 'CREATE TRIGGER zz_site_hub_source_event
      AFTER INSERT OR UPDATE OF data, custom ON public.register_records
      FOR EACH ROW EXECUTE FUNCTION public.site_hub_source_event_trg()';
  END IF;
  IF to_regclass('public.rollout_plans') IS NOT NULL
     AND to_regclass('public.rollout_plan_lines') IS NOT NULL
     AND to_regclass('public.launch_waves') IS NOT NULL
     AND to_regclass('public.launch_wave_sites') IS NOT NULL
     AND to_regclass('public.pmo_stage_gate_decisions') IS NOT NULL
     AND to_regclass('public.automation_flows') IS NOT NULL THEN
    EXECUTE 'GRANT SELECT ON public.rollout_plans, public.rollout_plan_lines,
      public.launch_waves, public.launch_wave_sites,
      public.pmo_stage_gate_decisions, public.automation_flows TO pmis_definer';
  END IF;
END $$;

-- The narrowed settings trigger function, verbatim from 12415, so a
-- fresh install keeps the Site Hub rename/reorder exemption and the
-- recorded-retry failure handling after 4297 has defined the door.
CREATE OR REPLACE FUNCTION public.automation_settings_changed_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE occ text; subj jsonb; changed text[]; res jsonb; emit_err text;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.value IS NOT DISTINCT FROM NEW.value THEN RETURN NULL; END IF;
  IF coalesce(current_setting('app.automation_emit', true), '') = '1' THEN RETURN NULL; END IF;
  IF NEW.key = 'ui.features' AND TG_OP = 'UPDATE' AND OLD.value IS NOT NULL
     AND (OLD.value #- '{sections,site_hub,names}'
                    #- '{sections,site_hub,scopes}'
                    #- '{sections,site_hub,default_scopes}')
         IS NOT DISTINCT FROM
         (NEW.value #- '{sections,site_hub,names}'
                    #- '{sections,site_hub,scopes}'
                    #- '{sections,site_hub,default_scopes}') THEN
    RETURN NULL;
  END IF;
  occ := 'settings:' || NEW.key || ':'
    || coalesce(extract(epoch FROM NEW.updated_at)::bigint::text, '0')
    || ':' || md5(coalesce(NEW.value::text, ''));
  -- The same subject the emit door builds (changed field names, never
  -- values), so a recorded retry dispatches exactly like the original.
  IF TG_OP = 'UPDATE'
     AND jsonb_typeof(OLD.value) = 'object' AND jsonb_typeof(NEW.value) = 'object' THEN
    SELECT coalesce(array_agg(k ORDER BY k), '{}') INTO changed FROM (
      SELECT k FROM jsonb_object_keys(OLD.value) k WHERE (OLD.value -> k) IS DISTINCT FROM (NEW.value -> k)
      UNION
      SELECT k FROM jsonb_object_keys(NEW.value) k WHERE (OLD.value -> k) IS DISTINCT FROM (NEW.value -> k)) u;
  ELSE
    changed := ARRAY['value'];
  END IF;
  subj := jsonb_build_object('setting_key', NEW.key,
    'changed_fields', to_jsonb(changed), 'actor_id', public.app_actor(),
    'target', NEW.key, 'occurrence_key', occ,
    'label_en', 'Setting changed: ' || NEW.key,
    'label_ar', 'تغيّر إعداد: ' || NEW.key, 'link', '/settings');
  BEGIN
    res := public.automation_settings_changed_emit(NEW.key,
      CASE WHEN TG_OP = 'UPDATE' THEN OLD.value END, NEW.value, occ);
  EXCEPTION WHEN OTHERS THEN
    -- The orchestration key itself never emits (the door returns
    -- 'skipped' for it before anything can fail), so a failure there is
    -- not recordable as an event: re-raise it rather than swallow it,
    -- and the admin's disable switch is never silently lost either.
    IF NEW.key = 'automation.orchestration' THEN RAISE; END IF;
    emit_err := SQLERRM;
    PERFORM public.site_hub_record_emit_failure(
      'settings', 'settings_changed', subj, occ, emit_err);
    RAISE WARNING 'automation settings_changed emit % recorded for retry: %',
      NEW.key, emit_err;
    RETURN NULL;
  END;
  IF jsonb_typeof(res -> 'errors') = 'array'
     AND jsonb_array_length(res -> 'errors') > 0 THEN
    PERFORM public.site_hub_record_emit_failure(
      'settings', 'settings_changed', subj, occ, (res -> 'errors')::text);
    RAISE WARNING 'automation settings_changed emit % consumer failure recorded for retry: %',
      NEW.key, res -> 'errors';
  END IF;
  RETURN NULL;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('site_hub_automation_late_binding_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9995, 'item', '9662', 'slice', 3,
          'doors', jsonb_build_array('site_hub_generation_guard',
            'site_hub_generation_line_guard', 'site_hub_source_identity_guard',
            'zz_site_hub_source_event', 'automation_settings_changed_trg')),
        'Site Hub automation late binding (migration 9995): installs the 12415 generation/line/identity/source-event triggers, the definer grant and the narrowed settings trigger function after the tables they bind exist in lexicographic replay order; guarded and idempotent.');
