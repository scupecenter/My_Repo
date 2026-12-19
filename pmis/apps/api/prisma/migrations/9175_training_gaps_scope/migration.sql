-- BR5 (P-L30): training_gaps(uuid) checks the caller: the person themself, or a person in a region the caller can see
-- (sites view); anyone else is refused (insufficient_privilege). Body as in 1147 plus the check. No table, key or grant change.
CREATE OR REPLACE FUNCTION training_gaps(p_user uuid) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := public.training_assignment_settings(); t text; gaps text[] := ARRAY[]::text[]; a uuid := public.app_actor(); regs int[];
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  -- caller check: a person may ask about themself; anyone else only about a person in a region the caller can see (sites view)
  IF p_user IS DISTINCT FROM a THEN
    regs := public.wf_actor_regions('sites', 'view');
    IF regs IS NOT NULL AND NOT EXISTS (SELECT 1 FROM unnest(regs) r WHERE public.wf_user_in_scope(p_user, r)) THEN
      RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = 'training_records' AND d.enabled) THEN RETURN gaps; END IF;
  FOR t IN SELECT x FROM jsonb_array_elements_text(c -> 'required_types') x WHERE x ~ '^[A-Za-z][A-Za-z0-9_]{0,40}$' LOOP
    IF NOT EXISTS (
      SELECT 1 FROM public.register_records r
      WHERE r.register_key = 'training_records' AND r.is_current AND r.state = 'approved'
        AND r.data ->> 'person' = p_user::text AND r.data ->> 'training_type' = t
        AND (coalesce(r.data ->> 'expiry_date', '') !~ '^\d{4}-\d{2}-\d{2}$' OR (r.data ->> 'expiry_date')::date >= public.cal_today())
    ) THEN gaps := gaps || t; END IF;
  END LOOP;
  RETURN gaps;
END $$;

DO $$
BEGIN
  ALTER FUNCTION training_gaps(uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION training_gaps(uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION training_gaps(uuid) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION training_gaps(uuid) TO pmis_app;
  END IF;
END $$;
