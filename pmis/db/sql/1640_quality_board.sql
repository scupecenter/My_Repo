-- 1640 (data intake DI-8, contract 0.15.1640): the data quality board covers every register. The read-only report of 0476 (Settings > Data > Quality) gets two more checks
-- from the same closed list, switched on in the same Settings card (setting data_quality.report, changed only through admin_set_data_quality):
--   register_required_empty: a submitted or approved register record whose required field (register_fields.required, the rule that submit checks) has no value. All registers, one rule.
--   intake_waiting: the names of a file that wait in the review queue (DI-3), counted per kind; counts only, no names.
-- data_quality_normalize is patched in place, once, and raises when its anchor is gone. The report writes nothing. No table, no permission key.

DO $$
DECLARE def text; anchor text := '''orphan_ids'', ''missing_photos'']'; hits int;
BEGIN
  def := pg_get_functiondef('public.data_quality_normalize(jsonb,boolean)'::regprocedure);
  IF position('register_required_empty' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'data_quality_normalize: expected one check list to patch, found %', hits; END IF;
    def := replace(def, anchor, '''orphan_ids'', ''missing_photos'', ''register_required_empty'', ''intake_waiting'']');
    EXECUTE def;
  END IF;
END $$;

-- Counts of the names waiting in the review queue, per kind. Counts only.
CREATE OR REPLACE FUNCTION data_quality_intake() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('kind', x.kind, 'waiting', x.waiting, 'conflicts', x.conflicts) ORDER BY x.kind)
                   FROM (SELECT s.kind, count(*) FILTER (WHERE s.status = 'pending')::int AS waiting, count(*) FILTER (WHERE s.status = 'conflict')::int AS conflicts
                           FROM public.intake_staged s WHERE s.status IN ('pending', 'conflict') GROUP BY s.kind) x), '[]'::jsonb);
END $$;

DO $$
BEGIN
  ALTER FUNCTION data_quality_intake() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION data_quality_intake() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION data_quality_intake() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT EXECUTE ON FUNCTION data_quality_intake() TO pmis_app; END IF;
END $$;
