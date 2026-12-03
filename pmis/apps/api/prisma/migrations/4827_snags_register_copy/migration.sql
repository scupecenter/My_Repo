-- 4827_snags_register_copy (contract 0.15.4827, U-17 rest, step 4): the data copy of snags into the register 'snags', idempotent, reversible, parity-checked, never run by the migration. Mirror: apps/api/prisma/migrations/4827_snags_register_copy/migration.sql (kept identical).
--
-- Additive: three functions and nothing else. The migration copies no row. The register 'snags' stays switched off and snags stay the source of truth, so no route, screen or
-- approval path changes. An administrator who holds the existing 'fields' admin right runs the copy when the move is decided; it is idempotent and can be undone:
--   snag_register_copy(): one register_records row per snag that is not copied yet (entity_id = the snag id, data carries snag_id, title, description, scope, stage_ref, severity,
--     target_date, responsible and closed_on from the snag; status open -> entry, fix_uploaded -> in_review, in_review -> in_approval, closed -> approved and current, cancelled -> voided).
--     Returns the number of rows added.
--   snag_register_uncopy(): removes exactly the rows the copy added (register_key 'snags' and data has snag_id). Returns the number removed.
--   snag_copy_parity(): snags without a copied row, copied rows without a snag, and rows whose state, site or description differ (empty = in step).
-- No new permission key, no role, no access widening: the copy reuses calc_require_admin('fields'), the right that already guards the register field definitions.
CREATE OR REPLACE FUNCTION snag_register_copy() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  INSERT INTO public.register_records (entity_id, version_no, is_current, register_key, record_type, site_id, region_id, is_global, state, current_level, levels_required, return_count, last_return_note,
                                       ball_in_court_user_id, self_approval, data, source, created_by, created_at, updated_at, submitted_at, approved_at, approved_by, voided_at, voided_by)
  SELECT s.id, 1, s.status::text = 'closed', 'snags', 'snag', s.site_id, s.region_id, false,
         CASE s.status::text WHEN 'open' THEN 'entry' WHEN 'fix_uploaded' THEN 'in_review' WHEN 'in_review' THEN 'in_approval' WHEN 'closed' THEN 'approved' ELSE 'voided' END,
         CASE WHEN s.status::text = 'in_review' THEN 2 ELSE 1 END, 2, s.return_count, s.last_return_note,
         s.ball_in_court_user_id, s.self_approval,
         jsonb_strip_nulls(jsonb_build_object('snag_id', s.id, 'title', s.title, 'description', s.description, 'scope', s.scope, 'stage_ref', s.stage_ref, 'severity', s.severity,
                                              'target_date', s.target_date, 'responsible', s.responsible_party_id, 'closed_on', s.closed_at::date)),
         'manual', s.raised_by, s.raised_at, s.updated_at, s.submitted_at,
         CASE WHEN s.status::text = 'closed' THEN s.closed_at END, CASE WHEN s.status::text = 'closed' THEN s.closed_by END,
         CASE WHEN s.status::text = 'cancelled' THEN s.updated_at END, CASE WHEN s.status::text = 'cancelled' THEN s.closed_by END
  FROM public.snags s
  WHERE NOT EXISTS (SELECT 1 FROM public.register_records r WHERE r.register_key = 'snags' AND r.entity_id = s.id);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION snag_register_uncopy() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  DELETE FROM public.register_records r WHERE r.register_key = 'snags' AND r.data ? 'snag_id';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION snag_copy_parity() RETURNS TABLE (snag_id uuid, problem text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT s.id, 'not copied'::text FROM public.snags s
   WHERE public.app_actor() IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.register_records r WHERE r.register_key = 'snags' AND r.entity_id = s.id)
  UNION ALL
  SELECT r.entity_id, 'copied row without a snag' FROM public.register_records r
   WHERE public.app_actor() IS NOT NULL AND r.register_key = 'snags' AND r.data ? 'snag_id' AND NOT EXISTS (SELECT 1 FROM public.snags s WHERE s.id = r.entity_id)
  UNION ALL
  SELECT s.id, 'state, site or description differs' FROM public.snags s JOIN public.register_records r ON r.register_key = 'snags' AND r.entity_id = s.id
   WHERE public.app_actor() IS NOT NULL AND r.data ? 'snag_id' AND (
     r.site_id IS DISTINCT FROM s.site_id OR r.data ->> 'description' IS DISTINCT FROM s.description
     OR r.state IS DISTINCT FROM CASE s.status::text WHEN 'open' THEN 'entry' WHEN 'fix_uploaded' THEN 'in_review' WHEN 'in_review' THEN 'in_approval' WHEN 'closed' THEN 'approved' ELSE 'voided' END);
$$;
DO $$
BEGIN
  ALTER FUNCTION snag_register_copy() OWNER TO pmis_definer;
  ALTER FUNCTION snag_register_uncopy() OWNER TO pmis_definer;
  ALTER FUNCTION snag_copy_parity() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION snag_register_copy(), snag_register_uncopy(), snag_copy_parity() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION snag_register_copy(), snag_register_uncopy(), snag_copy_parity() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION snag_register_copy(), snag_register_uncopy(), snag_copy_parity() TO pmis_app;
  END IF;
END $$;
