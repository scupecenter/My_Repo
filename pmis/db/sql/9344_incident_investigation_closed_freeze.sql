-- 9344_incident_investigation_closed_freeze (SEC-PL-3425): a closed investigation stays frozen. Additive: CREATE OR REPLACE of incident_investigation_save (9135 version plus one check), one new trigger function and one trigger.
--   1. incident_investigation_save refuses an investigation that is already closed (before 9344 its upsert rewrote method, root cause, factors, timeline, lead and due date of a closed one; only the status was kept).
--   2. A BEFORE UPDATE trigger on incident_investigations refuses any change to a row that is already closed, whoever writes it (the closing door itself changes an open row to closed, so it is not affected).
--   3. incident_investigation_save refuses status 'closed' from the request (a close goes only through incident_investigation_close, which checks the root cause and the CAPA).
--   4. incident_safety_indicators_json counts only the incidents, investigations and CAPA actions of the regions the caller may view (incidents view, roles and delegations); before, every signed-in user saw the figures of every region.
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
  IF p_body ->> 'status' = 'closed' THEN
    RAISE EXCEPTION 'an investigation is closed only through incident_investigation_close' USING ERRCODE = 'check_violation'; END IF;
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

CREATE OR REPLACE FUNCTION incident_safety_indicators_json(p_from date DEFAULT NULL, p_to date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs int[];
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  regs := public.wf_actor_regions('incidents', 'view');  -- NULL = every region, else only these (empty = none); roles and delegations both count
  RETURN jsonb_build_object(
    'from', p_from, 'to', p_to,
    'incidents', (SELECT count(*) FROM public.register_records r
      WHERE r.register_key = 'incidents' AND r.is_current
        AND (regs IS NULL OR r.region_id = ANY (regs))
        AND (p_from IS NULL OR (r.data ->> 'incident_date')::date >= p_from)
        AND (p_to IS NULL OR (r.data ->> 'incident_date')::date <= p_to)),
    'by_severity', coalesce((SELECT jsonb_object_agg(sev, n)
      FROM (SELECT coalesce(data ->> 'severity', 'unknown') AS sev, count(*) n
              FROM public.register_records
             WHERE register_key = 'incidents' AND is_current
               AND (regs IS NULL OR region_id = ANY (regs)) GROUP BY 1) r), '{}'::jsonb),
    'investigations_open', (SELECT count(*) FROM public.incident_investigations
      WHERE status <> 'closed' AND (regs IS NULL OR region_id = ANY (regs))),
    'investigations_overdue', (SELECT count(*) FROM public.incident_investigations
      WHERE status <> 'closed' AND due_date < CURRENT_DATE AND (regs IS NULL OR region_id = ANY (regs))),
    'investigations_closed', (SELECT count(*) FROM public.incident_investigations
      WHERE status = 'closed' AND (regs IS NULL OR region_id = ANY (regs))),
    'capa_open', (SELECT count(*) FROM public.incident_capa_actions c
      JOIN public.incident_investigations i ON i.id = c.investigation_id
      WHERE c.status IN ('open', 'in_progress') AND (regs IS NULL OR i.region_id = ANY (regs))),
    'capa_overdue', (SELECT count(*) FROM public.incident_capa_actions c
      JOIN public.incident_investigations i ON i.id = c.investigation_id
      WHERE c.status IN ('open', 'in_progress') AND c.due_date < CURRENT_DATE AND (regs IS NULL OR i.region_id = ANY (regs))),
    'capa_verified', (SELECT count(*) FROM public.incident_capa_actions c
      JOIN public.incident_investigations i ON i.id = c.investigation_id
      WHERE c.status = 'verified' AND (regs IS NULL OR i.region_id = ANY (regs))),
    'avg_days_to_close', (SELECT round(avg(extract(epoch FROM (closed_at - created_at)) / 86400)::numeric, 1)
      FROM public.incident_investigations WHERE closed_at IS NOT NULL AND (regs IS NULL OR region_id = ANY (regs))),
    'repeat_root_causes', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'category', root_cause_category, 'count', n) ORDER BY n DESC)
      FROM (SELECT root_cause_category, count(*) n FROM public.incident_investigations
             WHERE root_cause_category IS NOT NULL AND (regs IS NULL OR region_id = ANY (regs))
             GROUP BY 1 HAVING count(*) > 1) s), '[]'::jsonb));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['incident_investigation_save(jsonb)', 'incident_investigation_closed_guard()', 'incident_safety_indicators_json(date, date)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
