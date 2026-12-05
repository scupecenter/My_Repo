-- 1776_save_warnings: early conflict warning before save (L7). Read only, additive: one function, no table, no grant of a role changes.
-- Mirror: db/sql/1776_save_warnings.sql (kept identical to prisma/migrations/1776_save_warnings/migration.sql).
--
-- register_save_warnings(register, site, data): the conflicts a record would meet later, shown while it is still being typed. Nothing is blocked and nothing is saved.
-- It reuses the rules that already decide the outcome, so the warning and the later answer never differ:
--   team_scope   (Procurement) team_scope_problem(scope, team): the team specialization is not allowed for the scope (Settings, team / scope match).
--   no_contract  (Procurement) party_contract_for(party of the team, scope, order date) finds no active contract that covers the scope on that date.
--   permit_expired (Procurement, Dismantle) the site has permits with an expiry and none of that permit type is valid today (permit_valid_on), the latest ended on `on`.
-- (U-18: the permit warning reads the approved permits_hse register records; the validity test is inlined so the migration needs no permit helper.)
-- The permit warning follows the permit register view (region filter of the caller). Each warning is {kind, message, ...}. SECURITY DEFINER because the rule helpers are definer only; the API checks the register view and that the caller can read the site.
CREATE OR REPLACE FUNCTION register_save_warnings(p_register text, p_site uuid, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  out jsonb := '[]'::jsonb; team uuid; party uuid; scope text; d date; p jsonb; pt record; today date := public.cal_today(); regs int[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  p_data := coalesce(p_data, '{}'::jsonb);
  scope := nullif(btrim(coalesce(p_data ->> 'scope', '')), '');
  regs := public.app_actor_region_filter('permits_hse', 'view');   -- NULL = every region; the permit warning never shows a site the caller cannot see
  IF p_register = 'procurement' THEN
    IF coalesce(p_data ->> 'team_id', '') ~* '^[0-9a-f-]{36}$' THEN team := (p_data ->> 'team_id')::uuid; END IF;
    p := public.team_scope_problem(scope, team);
    IF p IS NOT NULL THEN
      out := out || jsonb_build_array(jsonb_build_object('kind', 'team_scope', 'message', p ->> 'message', 'scope', p -> 'scope', 'specialization', p -> 'specialization'));
    END IF;
    IF team IS NOT NULL THEN SELECT t.party_id INTO party FROM public.external_teams t WHERE t.id = team; END IF;
    IF party IS NULL AND coalesce(p_data ->> 'external_party_id', '') ~* '^[0-9a-f-]{36}$' THEN party := (p_data ->> 'external_party_id')::uuid; END IF;
    IF party IS NOT NULL AND scope IS NOT NULL THEN
      d := coalesce(CASE WHEN coalesce(p_data ->> 'po_wo_date', '') ~ '^\d{4}-\d{2}-\d{2}$' THEN (p_data ->> 'po_wo_date')::date END,
                    CASE WHEN coalesce(p_data ->> 'pr_date', '') ~ '^\d{4}-\d{2}-\d{2}$' THEN (p_data ->> 'pr_date')::date END, today);
      IF public.party_contract_for(party, scope, d) IS NULL THEN
        out := out || jsonb_build_array(jsonb_build_object('kind', 'no_contract', 'scope', scope, 'on', d,
          'message', 'No active contract of this company covers the scope ' || scope || ' on ' || d::text || '.'));
      END IF;
    END IF;
  END IF;
  IF p_site IS NOT NULL AND p_register IN ('procurement', 'dismantle') THEN
    FOR pt IN SELECT r.permit_type, max(r.valid_to) AS last_to
                FROM (
      SELECT DISTINCT ON (rgr.entity_id) rgr.entity_id AS id, rgr.site_id, rgr.region_id, rgr.data ->> 'permit_type' AS permit_type, rgr.data ->> 'status' AS status,
        CASE WHEN rgr.data ->> 'valid_from' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN (rgr.data ->> 'valid_from')::date END AS valid_from, CASE WHEN rgr.data ->> 'valid_to' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN (rgr.data ->> 'valid_to')::date END AS valid_to,
        coalesce(CASE WHEN rgr.data ->> 'has_expiry' IN ('true', 'false') THEN (rgr.data ->> 'has_expiry')::boolean END,
                 (SELECT t.has_expiry FROM public.permit_types t WHERE t.code = rgr.data ->> 'permit_type')) AS has_expiry
      FROM public.register_records rgr
      WHERE rgr.register_key = 'permits_hse' AND rgr.state = 'approved' AND rgr.is_current AND rgr.voided_at IS NULL AND rgr.site_id IS NOT NULL
      ORDER BY rgr.entity_id, rgr.version_no DESC) r
               WHERE r.site_id = p_site AND (regs IS NULL OR r.region_id = ANY(regs)) AND lower(coalesce(r.status, '')) = 'approved' AND r.has_expiry IS TRUE AND r.valid_to IS NOT NULL
               GROUP BY r.permit_type
              HAVING NOT bool_or(r.valid_from IS NOT NULL AND r.valid_from <= today AND r.valid_to >= today) AND max(r.valid_to) < today
               ORDER BY r.permit_type LOOP
      out := out || jsonb_build_array(jsonb_build_object('kind', 'permit_expired', 'permit_type', pt.permit_type, 'on', pt.last_to,
        'message', 'The ' || pt.permit_type || ' permit of this site ended on ' || pt.last_to::text || ' and no other one is valid today.'));
    END LOOP;
  END IF;
  RETURN jsonb_build_object('warnings', out);
END $$;

DO $$
BEGIN
  ALTER FUNCTION register_save_warnings(text, uuid, jsonb) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION register_save_warnings(text, uuid, jsonb) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION register_save_warnings(text, uuid, jsonb) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION register_save_warnings(text, uuid, jsonb) TO pmis_app;
  END IF;
END $$;
