-- 4839_snag_register_votes (contract 0.15.4839, U-17 rest, step 6): the snag approval votes on the level engine, idempotent, reversible, parity-checked, never run by the migration. Mirror: apps/api/prisma/migrations/4839_snag_register_votes/migration.sql (kept identical).
--
-- Additive: three functions and nothing else. The register 'snags' stays switched off, qc_transition_snag and snag_level_voters stay the live approval path and the source of truth. An administrator
-- with the existing 'fields' admin right runs the copy after snag_register_copy() (4827) when the move is decided:
--   snag_register_copy_votes(): for every copied snag (register_records of 'snags' with a snag_id) sets level_round to the snag's level_round and copies its all-members votes of level 2
--     (snag_level_voters) to register_level_voters, same round, same voters, same voted_at. Idempotent. Returns the number of vote rows added.
--   snag_register_uncopy_votes(): removes exactly those rows (level 2 of copied snags) and sets level_round back to 0. Returns the number removed.
--   snag_votes_parity(): votes missing in the register, votes only in the register, differing voted_at, and level rounds that differ (empty = in step).
-- The level engine already knows the all_members rule (018: reg_rule, vote and last-vote completion), so no engine change is needed. No new key, role or widening: calc_require_admin('fields').
CREATE OR REPLACE FUNCTION snag_register_copy_votes() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  UPDATE public.register_records r SET level_round = s.level_round
    FROM public.snags s WHERE r.register_key = 'snags' AND r.entity_id = s.id AND r.data ? 'snag_id' AND r.level_round IS DISTINCT FROM s.level_round;
  INSERT INTO public.register_level_voters (record_id, level, round, user_id, voted_at)
  SELECT r.id, 2, v.round, v.user_id, v.voted_at
  FROM public.snag_level_voters v JOIN public.register_records r ON r.register_key = 'snags' AND r.entity_id = v.snag_id AND r.data ? 'snag_id'
  ON CONFLICT (record_id, level, round, user_id) DO UPDATE SET voted_at = EXCLUDED.voted_at;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION snag_register_uncopy_votes() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  DELETE FROM public.register_level_voters x USING public.register_records r
   WHERE x.record_id = r.id AND r.register_key = 'snags' AND r.data ? 'snag_id' AND x.level = 2;
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE public.register_records r SET level_round = 0 WHERE r.register_key = 'snags' AND r.data ? 'snag_id' AND r.level_round <> 0;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION snag_votes_parity() RETURNS TABLE (snag_id uuid, problem text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT v.snag_id, 'vote missing in the register'::text FROM public.snag_level_voters v JOIN public.register_records r ON r.register_key = 'snags' AND r.entity_id = v.snag_id AND r.data ? 'snag_id'
   WHERE public.app_actor() IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.register_level_voters x WHERE x.record_id = r.id AND x.level = 2 AND x.round = v.round AND x.user_id = v.user_id)
  UNION ALL
  SELECT r.entity_id, 'vote only in the register' FROM public.register_level_voters x JOIN public.register_records r ON r.id = x.record_id AND r.register_key = 'snags' AND r.data ? 'snag_id'
   WHERE public.app_actor() IS NOT NULL AND x.level = 2 AND NOT EXISTS (SELECT 1 FROM public.snag_level_voters v WHERE v.snag_id = r.entity_id AND v.round = x.round AND v.user_id = x.user_id)
  UNION ALL
  SELECT v.snag_id, 'voted_at differs' FROM public.snag_level_voters v JOIN public.register_records r ON r.register_key = 'snags' AND r.entity_id = v.snag_id AND r.data ? 'snag_id'
   JOIN public.register_level_voters x ON x.record_id = r.id AND x.level = 2 AND x.round = v.round AND x.user_id = v.user_id
   WHERE public.app_actor() IS NOT NULL AND x.voted_at IS DISTINCT FROM v.voted_at
  UNION ALL
  SELECT s.id, 'level round differs' FROM public.snags s JOIN public.register_records r ON r.register_key = 'snags' AND r.entity_id = s.id AND r.data ? 'snag_id'
   WHERE public.app_actor() IS NOT NULL AND r.level_round IS DISTINCT FROM s.level_round;
$$;

DO $$
BEGIN
  ALTER FUNCTION snag_register_copy_votes() OWNER TO pmis_definer;
  ALTER FUNCTION snag_register_uncopy_votes() OWNER TO pmis_definer;
  ALTER FUNCTION snag_votes_parity() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION snag_register_copy_votes(), snag_register_uncopy_votes(), snag_votes_parity() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION snag_register_copy_votes(), snag_register_uncopy_votes(), snag_votes_parity() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION snag_register_copy_votes(), snag_register_uncopy_votes(), snag_votes_parity() TO pmis_app;
  END IF;
END $$;
