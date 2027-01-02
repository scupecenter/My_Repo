-- 202701021345_om_ci_repair: CI shard3 repair on carrier #4463 (project_isolation,
-- data-reset classification, event registry order). Byte order runs 12938
-- before the O&M carriers on a fresh install: the whole body is one guarded
-- EXECUTE, a no-op until the carrier tables exist (the same body is appended
-- to 202701021351_om_connector_packages for fresh install).
-- Mirror: db/sql/202701021345_om_ci_repair.sql (byte-identical).
DO $t12938$ BEGIN
  IF to_regclass('public.om_tickets') IS NULL OR to_regclass('public.wh_boms') IS NULL
     OR to_regclass('public.automation_event_coverage_registry') IS NULL THEN RETURN; END IF;
  EXECUTE $t12938body$
-- 12938 body (also appended to 999760 for fresh install): CI shard3 repair
-- on carrier #4463. (1) project_isolation restrictive policy on every
-- site-bound O&M table that lacked it (999685 qr_labels pattern);
-- (2) data-reset classification for the 16 om_* project-data tables
-- (docs/ops/data-reset.md already classifies them; part sites, children
-- first in the delete order) with reset-owner grant + policy;
-- (3) event-coverage registry event order equals the TypeScript registry
-- (append-with-DISTINCT had reordered om_operations/om_oss events).
DO $do12938a$
DECLARE t text; roles text;
BEGIN
  IF to_regprocedure('public.app_project_isolation_on()') IS NULL
     OR to_regprocedure('public.app_site_project_visible(uuid)') IS NULL
     OR to_regprocedure('public.app_is_seeding()') IS NULL THEN
    RAISE EXCEPTION '12938: project isolation helpers are missing';
  END IF;
  SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO roles
    FROM unnest(ARRAY['sham_app', 'sham_app', 'sham_migrator', 'sham_migrator',
                      'sham_reset_owner', 'sham_reset_owner', 'sham_definer', 'sham_definer',
                      'sham_identity_owner', 'sham_identity_owner']) WITH ORDINALITY AS want(rolname, ord)
   WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname);
  IF roles IS NULL THEN
    RAISE EXCEPTION '12938: no application/owner role exists; refusing isolation policies';
  END IF;
  FOREACH t IN ARRAY ARRAY['om_lease_permit_obligations','om_maintenance_windows',
                           'om_noc_events','om_oncall_shifts','om_pm_plans','om_ptw_loto',
                           'om_telemetry_readings','om_tickets','wh_boms'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      RAISE EXCEPTION '12938: table % is missing', t;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                    AND tablename = t AND policyname = 'project_isolation') THEN
      EXECUTE format('CREATE POLICY project_isolation ON public.%I AS RESTRICTIVE FOR ALL TO %s TO sham_app, pmis_app
  USING (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id)) WITH CHECK (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id))', t, roles);
    END IF;
  END LOOP;
END $do12938a$;

DO $do12938b$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['om_dispatches','om_hypercare_windows','om_lease_permit_obligations',
                           'om_maintenance_windows','om_noc_events','om_oncall_shifts',
                           'om_pm_dues','om_pm_plans','om_ptw_loto','om_readiness_assessments',
                           'om_runbooks','om_sla_measurements','om_sla_pauses',
                           'om_technician_skills','om_telemetry_readings','om_tickets'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      RAISE EXCEPTION '12938: table % is missing', t;
    END IF;
    FOREACH r IN ARRAY ARRAY['sham_reset_owner','sham_reset_owner'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT SELECT, DELETE ON public.%I TO %I', t, r);
        IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                         AND tablename = t AND policyname = t || '_reset') THEN
          EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO %I TO sham_app, pmis_app
  USING (true) WITH CHECK (true)', t || '_reset', t, r);
        END IF;
      END IF;
    END LOOP;
  END LOOP;
END $do12938b$;

DO $do12938c$
DECLARE def text; t text;
  plan_rows text := '';
  del_order text := '''om_sla_pauses'', ''om_dispatches'', ''om_pm_dues'', ''om_hypercare_windows'', '
    || '''om_tickets'', ''om_pm_plans'', ''om_readiness_assessments'', ''om_noc_events'', '
    || '''om_oncall_shifts'', ''om_runbooks'', ''om_technician_skills'', ''om_sla_measurements'', '
    || '''om_telemetry_readings'', ''om_lease_permit_obligations'', ''om_ptw_loto'', '
    || '''om_maintenance_windows'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''om_tickets''' IN def) = 0 THEN
    FOREACH t IN ARRAY ARRAY['om_dispatches','om_hypercare_windows','om_lease_permit_obligations',
                             'om_maintenance_windows','om_noc_events','om_oncall_shifts',
                             'om_pm_dues','om_pm_plans','om_ptw_loto','om_readiness_assessments',
                             'om_runbooks','om_sla_measurements','om_sla_pauses',
                             'om_technician_skills','om_telemetry_readings','om_tickets'] LOOP
      plan_rows := plan_rows || ', (''' || t || ''', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
    END LOOP;
    def := regexp_replace(def,
      '\(\s*''site_weather''\s*,\s*''delete''\s*,\s*''sites''\s*,\s*''ARRAY\[''''sites''''\]''\s*\)',
      '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')' || plan_rows, 1, 1);
    IF position('''om_tickets''' IN def) = 0 THEN
      RAISE EXCEPTION '12938 data_reset_plan: the site_weather row was not found';
    END IF;
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''om_tickets''' IN def) = 0 THEN
    def := regexp_replace(def, '''site_weather''\s*,\s*', del_order || '''site_weather'', ', 1, 1);
    IF position('''om_tickets''' IN def) = 0 THEN
      RAISE EXCEPTION '12938 data_reset_core: the site_weather anchor was not found';
    END IF;
    EXECUTE def;
  END IF;
END $do12938c$;

UPDATE public.automation_event_coverage_registry
   SET events = ARRAY['sla_breached','sla_reopened','sla_at_risk']
 WHERE unit = 'om_operations';
UPDATE public.automation_event_coverage_registry
   SET events = ARRAY['alarm_ingested','alarm_critical','alarm_restored']
 WHERE unit = 'om_oss';

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
SELECT 'om_ci_repair_12938_applied', 'register', 'om_tickets',
        jsonb_build_object('migration', 12938, 'carrier', 4463),
        'Migration 12938: project_isolation on site-bound O&M tables, data-reset classification for om_* project data, event registry order equals the TypeScript registry.'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'om_ci_repair_12938_applied');
$t12938body$;
END $t12938$;
