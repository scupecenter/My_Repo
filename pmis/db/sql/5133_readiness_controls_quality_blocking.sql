-- 5133_readiness_controls_quality_blocking (D33 + the quality Blocking flag of the Dashboard):
-- 1. Change Ready and ITP Ready of Readiness & Handover are calculated, never typed (D33: the four fields Change Ticket ID, ITP Plan Ref, ITP Release
--    Date and ITP Approved By are already deleted; the two calculations were missing). readiness_controls(record ids) answers them for readiness records:
--      change_ready: the site has no Change Control record in flight (entry, in review, in approval); and, for a Hot Swap or Cold Swap site, the latest
--                    approved Cutover Window / Cutover Rollback of the site is a Cutover Window (the Readiness D control of the spec).
--      itp_ready:    every Hold point of the site (a current, non-voided Quality Inspections record with Point Type Hold) is released: it has a Closed /
--                    Released Date, or result N/A. A site with no Hold point has none open.
--    Each answer also carries the counts that explain it. Computed on read, regions of the caller apply (the readiness record must be readable),
--    nothing is stored, no table or permission changes.
-- 2. quality_is_blocking(): the Quality Blocking rule of the spec (RG-QI): an unreleased Hold point, an NCR that is not closed, or an open Major or
--    Critical snag blocks; a snag with a blank severity counts as Blocking (DQ22); a closed record, an N/A one and a voided one never block. The Dashboard
--    health factor I read a Quality "blocking" value that nothing wrote; dash_sec_health() now calls this function (patched in place, anchored,
--    idempotent, same owner and rights), so the factor counts the sites with a blocking Quality record.
-- Mirror: pmis/apps/api/prisma/migrations/5133_readiness_controls_quality_blocking/migration.sql (kept byte-identical).

CREATE OR REPLACE FUNCTION quality_is_blocking(p_data jsonb, p_record_type text, p_state text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT coalesce(p_state, '') <> 'voided'
     AND NOT (btrim(coalesce(p_data ->> 'closed_date', '')) <> '' OR lower(btrim(coalesce(p_data ->> 'result', ''))) = 'n/a')
     AND (
       lower(btrim(coalesce(p_data ->> 'point_type', ''))) = 'hold'
       OR p_record_type = 'ncr'
       OR (p_record_type = 'snag' AND (btrim(coalesce(p_data ->> 'severity', '')) = '' OR lower(btrim(p_data ->> 'severity')) IN ('major', 'critical')))
     )
$$;

CREATE OR REPLACE FUNCTION readiness_controls(p_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rec record; res jsonb := '{}'::jsonb; pending int; swap boolean; last_kind text; hold_total int; hold_open int; ch boolean;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_ids IS NULL OR coalesce(array_length(p_ids, 1), 0) = 0 THEN RETURN res; END IF;
  FOR rec IN
    SELECT r.id, r.site_id FROM public.register_records r
    WHERE r.id = ANY (p_ids) AND r.register_key = 'readiness_handover' AND r.site_id IS NOT NULL AND public.app_region_read(r.is_global, r.region_id)
  LOOP
    SELECT count(*) INTO pending FROM public.register_records c
     WHERE c.register_key = 'change_control' AND c.site_id = rec.site_id AND c.state IN ('entry', 'in_review', 'in_approval');
    SELECT s.delivery_scenario::text IN ('hot_swap', 'cold_swap') INTO swap FROM public.sites s WHERE s.id = rec.site_id;
    last_kind := NULL;
    IF swap THEN
      SELECT c.data ->> 'change_type' INTO last_kind FROM public.register_records c
       WHERE c.register_key = 'change_control' AND c.site_id = rec.site_id AND c.is_current AND c.state = 'approved'
         AND c.data ->> 'change_type' IN ('Cutover Window', 'Cutover Rollback')
       ORDER BY nullif(c.data ->> 'approval_date', '')::date DESC NULLS LAST, c.approved_at DESC NULLS LAST, c.id LIMIT 1;
    END IF;
    ch := pending = 0 AND (NOT coalesce(swap, false) OR last_kind = 'Cutover Window');
    SELECT count(*), count(*) FILTER (WHERE NOT (btrim(coalesce(q.data ->> 'closed_date', '')) <> '' OR lower(btrim(coalesce(q.data ->> 'result', ''))) = 'n/a'))
      INTO hold_total, hold_open FROM public.register_records q
     WHERE q.register_key = 'quality' AND q.site_id = rec.site_id AND q.is_current AND q.state <> 'voided' AND lower(btrim(coalesce(q.data ->> 'point_type', ''))) = 'hold';
    res := jsonb_set(res, ARRAY[rec.id::text], jsonb_build_object(
      'change_ready', jsonb_build_object('ready', ch, 'changes_in_flight', pending, 'cutover_window_needed', coalesce(swap, false), 'cutover_window_approved', last_kind = 'Cutover Window'),
      'itp_ready', jsonb_build_object('ready', hold_open = 0, 'hold_points', hold_total, 'hold_points_open', hold_open)), true);
  END LOOP;
  RETURN res;
END $$;

DO $$
DECLARE def text; n text;
BEGIN
  def := pg_get_functiondef('public.dash_sec_health(date,boolean,integer[],boolean,jsonb,jsonb)'::regprocedure);
  IF position('quality_is_blocking' IN def) = 0 THEN
    n := replace(def, 'lower(coalesce(q.data ->> ''blocking'', '''')) IN (''yes'', ''true'')', 'public.quality_is_blocking(q.data, q.record_type, q.state)');
    IF n = def THEN RAISE EXCEPTION 'dash_sec_health() has no quality blocking predicate to patch'; END IF;
    EXECUTE n;
  END IF;
  FOREACH n IN ARRAY ARRAY['quality_is_blocking(jsonb,text,text)', 'readiness_controls(uuid[])'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', n);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', n);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', n);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.readiness_controls(uuid[]) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.quality_is_blocking(jsonb, text, text) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('readiness_controls_applied', 'workflow', NULL,
        jsonb_build_object('functions', jsonb_build_array('readiness_controls', 'quality_is_blocking'), 'patched', 'dash_sec_health'),
        'D33: Change Ready and ITP Ready calculated for Readiness & Handover; the Quality Blocking rule wired into the Dashboard health factor I (migration 5133).');
