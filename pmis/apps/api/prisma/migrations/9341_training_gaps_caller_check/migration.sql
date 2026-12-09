-- 9341_training_gaps_caller_check (contract 0.15.9341): #1874, training gaps are HR-sensitive - only a lead asks.
-- Mirror: db/sql/9341_training_gaps_caller_check.sql (kept byte-identical).
-- Depends on 1147 (training_gaps, replaced here) and 0140 (rsn_lead_regions, the gate it copies).
--
-- WHY. 1147 granted training_gaps(uuid) to pmis_app with no caller check: any signed-in session could ask which
-- required training types any person lacks. And the API asked it before ops_reassign_tasks made its permission
-- decision, so a caller without the reassign grant could probe a person's training through the 409/422 answers
-- (fixed in reassignment.service.ts: a dry pass of ops_reassign_tasks decides permission first).
--
-- WHAT THIS CHANGES. training_gaps gains the same first gate as a reassignment decision (0140): a signed-in actor
-- who is a System Admin or a lead (rsn_lead_regions not empty). Everyone else gets action_forbidden. The gap
-- computation itself is the verified 1147 body, unchanged. No table, no data written, no grant change.

CREATE OR REPLACE FUNCTION training_gaps(p_user uuid) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := public.training_assignment_settings(); t text; gaps text[] := ARRAY[]::text[];
  a uuid := public.app_actor(); lr integer[];
BEGIN
  -- 9341 (#1874): the gaps of a person are HR-sensitive. Only a System Admin or a lead (the reassign grant for at
  -- least one region) may ask, the same first gate as the reassignment decision itself (ops_reassign_tasks, 0140).
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  lr := public.rsn_lead_regions(a);
  IF lr IS NOT NULL AND cardinality(lr) = 0 THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a lead (the reassign grant for the module and region) or a System Admin reads the training of a person.'));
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
  EXECUTE 'ALTER FUNCTION training_gaps(uuid) OWNER TO pmis_definer';
END $$;
