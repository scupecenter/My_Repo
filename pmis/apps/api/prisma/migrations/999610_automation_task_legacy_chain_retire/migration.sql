-- 999610_automation_task_legacy_chain_retire: AUTO-12/AUTO-17 tail on
-- feat/batch1c-loops (#4540). Two leftovers close here:
--   * AUTO-12: the legacy direct database save door
--     admin_automation_flow_save still validates through the old action
--     catalogue and rejects task_create/task_complete, so any direct
--     caller of the legacy name fails where the API (save_v2) succeeds.
--     automation_task_bind() replaces the legacy body with a plain
--     delegation to admin_automation_flow_save_v2. Byte order runs 999610
--     before 4297/99977, so on a fresh install the legacy body lands
--     after this migration; the bind therefore also runs from the API
--     boot (AutomationFlowsService.onModuleInit) and at the end of this
--     migration on upgrade installs. Idempotent: a body already carrying
--     the 999610 marker is left alone, and no stored body is patched by
--     text anchor.
--   * AUTO-17: register_chain_rules_convert() (12847) converts but never
--     drops. register_chain_rules_retire() converts, proves every source
--     row has its link rule, and only then drops the chain table. The
--     table does not exist on main, so there this is a counted no-op;
--     where a 4116-era table survives, one call retires it with proof.
-- Mirror: db/sql/999610_automation_task_legacy_chain_retire.sql
-- (byte-identical).
DO $b12902$ BEGIN
  IF to_regclass('public.register_records') IS NULL OR to_regclass('public.settings') IS NULL THEN RETURN; END IF;
  EXECUTE $b12902body$
SELECT set_config('app.region_ids', '*', true);
-- The bind door below runs as sham_definer and installs its delegate/wrapper
-- by DDL at boot (the legacy body lands after this migration in byte order);
-- CREATE on the schema is the one privilege that DDL needs.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT CREATE ON SCHEMA public TO sham_definer;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    GRANT CREATE ON SCHEMA public TO pmis_definer;
  END IF;
END $$;

-- Legacy save delegates to the v2 door (task actions included).
CREATE OR REPLACE FUNCTION public.automation_task_bind() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $fn$
DECLARE bound jsonb := '[]'::jsonb; src text;
BEGIN
  IF to_regprocedure('public.admin_automation_flow_save_v2(jsonb,text,uuid,integer)') IS NOT NULL
     AND to_regprocedure('public.admin_automation_flow_save(jsonb,text,uuid,integer)') IS NOT NULL THEN
    SELECT p.prosrc INTO src
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = 'admin_automation_flow_save'
       AND pg_get_function_identity_arguments(p.oid) = 'p_rule jsonb, p_reason text, p_id uuid, p_version integer';
    IF src IS NULL OR position('999610 legacy delegate' IN src) = 0 THEN
      EXECUTE $ddl$
        CREATE OR REPLACE FUNCTION public.admin_automation_flow_save(
          p_rule jsonb, p_reason text, p_id uuid DEFAULT NULL, p_version integer DEFAULT NULL)
        RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
        SET search_path = pg_catalog, public, pg_temp AS $body$
        BEGIN
          -- 999610 legacy delegate: one save door, task actions included.
          RETURN public.admin_automation_flow_save_v2(p_rule, p_reason, p_id, p_version);
        END $body$
      $ddl$;
      bound := bound || '"legacy_save_delegate"'::jsonb;
    ELSE
      bound := bound || '"legacy_save_delegate_present"'::jsonb;
    END IF;
        -- The delegate must stay callable from the definer doors that call
        -- the legacy name (sector_blueprint_apply is pmis_definer-owned):
        -- same execute grants the legacy door carried, never PUBLIC.
        EXECUTE 'REVOKE ALL ON FUNCTION public.admin_automation_flow_save(jsonb,text,uuid,integer) FROM PUBLIC';
        FOREACH src IN ARRAY ARRAY['sham_app','pmis_app','sham_definer','pmis_definer'] LOOP
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = src) THEN
            EXECUTE format('GRANT EXECUTE ON FUNCTION public.admin_automation_flow_save(jsonb,text,uuid,integer) TO %I', src);
            EXECUTE format('GRANT EXECUTE ON FUNCTION public.admin_automation_flow_save_v2(jsonb,text,uuid,integer) TO %I', src);
          END IF;
        END LOOP;
  END IF;
  RETURN jsonb_build_object('bound', bound);
END $fn$;

-- Convert, prove, then drop the chain table (AUTO-17 step 3).
CREATE OR REPLACE FUNCTION public.register_chain_rules_retire() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $fn$
DECLARE conv jsonb; src int; missing int;
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = ''
     AND NOT coalesce(public.app_is_seeding(), false) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  IF to_regclass('public.register_chain_rules') IS NULL THEN
    RETURN jsonb_build_object('source', 0, 'converted', 0, 'dropped', false,
      'skipped', 'chain_table_absent', 'can_execute', false);
  END IF;
  IF to_regprocedure('public.register_chain_rules_convert()') IS NULL
     OR to_regclass('public.automation_link_rules') IS NULL THEN
    RETURN jsonb_build_object('dropped', false,
      'skipped', 'converter_absent', 'can_execute', false);
  END IF;
  conv := public.register_chain_rules_convert();
  src := coalesce((conv ->> 'source')::int, -1);
  IF coalesce((conv ->> 'complete')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'register_chain_rules retire refused: conversion incomplete (%)', conv
      USING ERRCODE = 'raise_exception';
  END IF;
  EXECUTE $q$
    SELECT count(*) FROM public.register_chain_rules c
     WHERE NOT EXISTS (SELECT 1 FROM public.automation_link_rules r
                        WHERE r.register_key = c.register_key
                          AND r.target_register = c.target_register
                          AND r.record_type = coalesce(c.record_type, '')
                          AND r.action_kind = 'open_draft'
                          AND r.source = 'chain_convert')
  $q$ INTO missing;
  IF missing <> 0 THEN
    RAISE EXCEPTION 'register_chain_rules retire refused: % source row(s) without a link rule', missing
      USING ERRCODE = 'raise_exception';
  END IF;
  DROP TABLE public.register_chain_rules;
  RETURN conv || jsonb_build_object('dropped', true, 'missing', 0);
END $fn$;

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['automation_task_bind()', 'register_chain_rules_retire()'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

-- Upgrade installs bind now; fresh installs bind at API boot.
SELECT public.automation_task_bind();
$b12902body$;
END $b12902$;

-- data_reset classification (union repair): every table this carrier creates
-- has a decision in data_reset_plan() and docs/ops/data-reset.md, patched in
-- place (0361/99965 pattern), never redefined from an old base. Delete tables
-- take the first places in data_reset_core's delete order (children first).
DO $$
DECLARE def text; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['automation_link_rules'] LOOP
    def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
    IF position('''' || t || '''' IN def) = 0 THEN
      IF position('''automation_flows''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: automation_flows anchor was not found'; END IF;
      def := replace(def, '''automation_flows''', '''automation_flows'', ''' || t || '''');
      EXECUTE def;
    END IF;
  END LOOP;
  FOREACH t IN ARRAY ARRAY['automation_flow_task_runs'] LOOP
    def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
    IF position('''' || t || '''' IN def) = 0 THEN
      IF position('''automation_flow_fires''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: automation_flow_fires anchor was not found'; END IF;
      def := replace(def, '''automation_flow_fires''', '''automation_flow_fires'', ''' || t || '''');
      EXECUTE def;
    END IF;
  END LOOP;
END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.automation_flow_task_runs TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.automation_link_rules TO sham_reset_owner'; END IF; END $$;
