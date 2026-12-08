-- 9344_incident_investigation_closed_freeze (SEC-PL-3425): a closed investigation stays frozen. Additive: CREATE OR REPLACE of incident_investigation_save (9135 version plus one check), one new trigger function and one trigger.
--   1. incident_investigation_save refuses an investigation that is already closed (before 9344 its upsert rewrote method, root cause, factors, timeline, lead and due date of a closed one; only the status was kept).
--   2. A BEFORE UPDATE trigger on incident_investigations refuses any change to a row that is already closed, whoever writes it (the closing door itself changes an open row to closed, so it is not affected).
--   No table, no policy, no grant to pmis_app, no permission key. Nothing is widened; it refuses more.
-- Mirror: db/sql/9344_incident_investigation_closed_freeze.sql (kept byte-identical).

CREATE OR REPLACE FUNCTION incident_investigation_save(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rec record; r record;
BEGIN
  PERFORM public.advanced_ops_require('incident_investigation');
  IF NOT (public.app_actor_is_system_admin() OR public.app_actor_is_admin('incidents', 'edit')
          OR public.app_actor_is_admin('settings', 'edit')) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO rec FROM public.register_records
   WHERE entity_id = (p_body ->> 'incident_entity_id')::uuid AND register_key = 'incidents'
   ORDER BY version_no DESC LIMIT 1;
  IF rec.id IS NULL THEN RAISE EXCEPTION 'incident record not found' USING ERRCODE = 'no_data_found'; END IF;
  IF NOT public.advanced_ops_incident_region_ok(rec.region_id) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF EXISTS (SELECT 1 FROM public.incident_investigations i WHERE i.incident_entity_id = rec.entity_id AND i.status = 'closed') THEN
    RAISE EXCEPTION 'investigation is closed' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.incident_investigations AS x
    (incident_entity_id, site_id, region_id, method, status, lead_id, root_cause_category, root_cause,
     contributing_factors, timeline, due_date, created_by)
  VALUES (rec.entity_id, rec.site_id, rec.region_id,
    coalesce(nullif(p_body ->> 'method', ''), 'five_whys'),
    coalesce(nullif(p_body ->> 'status', ''), 'investigating'),
    nullif(p_body ->> 'lead_id', '')::uuid, nullif(p_body ->> 'root_cause_category', ''),
    nullif(p_body ->> 'root_cause', ''), coalesce(p_body -> 'contributing_factors', '[]'::jsonb),
    coalesce(p_body -> 'timeline', '[]'::jsonb), (p_body ->> 'due_date')::date, public.app_actor())
  ON CONFLICT (incident_entity_id) DO UPDATE SET method = EXCLUDED.method,
    status = CASE WHEN x.status = 'closed' THEN x.status ELSE EXCLUDED.status END,
    lead_id = EXCLUDED.lead_id, root_cause_category = EXCLUDED.root_cause_category,
    root_cause = EXCLUDED.root_cause, contributing_factors = EXCLUDED.contributing_factors,
    timeline = EXCLUDED.timeline, due_date = EXCLUDED.due_date
  RETURNING x.* INTO r;
  PERFORM public.log_audit_write('incident_investigation_save', 'incident_investigation', r.id::text,
    NULL, to_jsonb(r), nullif(p_body ->> 'reason', ''));
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION incident_investigation_closed_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF OLD.status = 'closed' THEN
    RAISE EXCEPTION 'investigation is closed' USING ERRCODE = 'check_violation'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS incident_investigation_closed_guard ON incident_investigations;
CREATE TRIGGER incident_investigation_closed_guard BEFORE UPDATE ON incident_investigations
  FOR EACH ROW EXECUTE FUNCTION incident_investigation_closed_guard();

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['incident_investigation_save(jsonb)', 'incident_investigation_closed_guard()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
