-- 4181_sla_end_events_health (links and relations gap 30): a read-only check that each SLA end event still resolves to a live field.
-- Mirror: apps/api/prisma/migrations/4181_sla_end_events_health/migration.sql (kept identical).
--
-- Why: the four end events (gecol.installation_finish, hlc.installation_date, hlc.in_service_date, task.layout_submitted_date) are written out in the code, in two CHECK constraints and in
-- sla_end_ref_valid(). They are not read from register_fields, so renaming or hiding one of those fields would break an SLA rule without a message. This function reports, for each event,
-- whether it still resolves. It changes nothing: the list itself stays in code and in the constraints (a new end event is still a migration).
-- Per event: for gecol and hlc, a register_fields row (active, type date) AND the typed column the SLA close reads in gecol_records or hlc_records; for task.layout_submitted_date, the task value guard function.
-- state: ok | field_missing | field_inactive | not_date | column_missing | guard_missing. Also the number of SLA rules and rule-set rows that use the event.
-- No table, no setting, no permission key, no role. One function, owner pmis_definer, EXECUTE to pmis_definer and pmis_app. admin.settings view.

CREATE OR REPLACE FUNCTION sla_end_events_health() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE e record; f record; out jsonb := '[]'::jsonb; st text; tbl text; col text; used_rules int; used_items int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  FOR e IN SELECT * FROM (VALUES ('gecol.installation_finish', 'gecol', 'installation_finish', 'gecol_records'),
                                 ('hlc.installation_date', 'hlc', 'installation_date', 'hlc_records'),
                                 ('hlc.in_service_date', 'hlc', 'in_service_date', 'hlc_records'),
                                 ('task.layout_submitted_date', 'task', 'layout_submitted_date', NULL)) AS t(ref, reg, fld, tbl) LOOP
    IF e.reg = 'task' THEN
      st := CASE WHEN EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'task_values_guard') THEN 'ok' ELSE 'guard_missing' END;
    ELSE
      SELECT rf.is_active, rf.field_type INTO f FROM public.register_fields rf WHERE rf.register_key = e.reg AND rf.code = e.fld;
      IF NOT FOUND THEN st := 'field_missing';
      ELSIF NOT f.is_active THEN st := 'field_inactive';
      ELSIF f.field_type <> 'date' THEN st := 'not_date';
      ELSIF NOT EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema = 'public' AND c.table_name = e.tbl AND c.column_name = e.fld) THEN st := 'column_missing';
      ELSE st := 'ok';
      END IF;
    END IF;
    SELECT count(*) INTO used_rules FROM public.sla_rules r WHERE r.end_ref = e.ref;
    SELECT count(*) INTO used_items FROM public.sla_rule_set_items i WHERE i.end_ref = e.ref;
    out := out || jsonb_build_array(jsonb_build_object('ref', e.ref, 'register', e.reg, 'field', e.fld, 'state', st, 'rules', used_rules, 'rule_set_rows', used_items));
  END LOOP;
  RETURN out;
END
$$;

DO $$
DECLARE f text := 'sla_end_events_health()';
BEGIN
  EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
  END IF;
END $$;
