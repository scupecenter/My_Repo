-- 9154_staff_directory (REP2-F2, contract 0.15.9154): the employee directory — every signed-in employee can find people.
--
-- WHY. The registry (0142) serves one card at a time (people_staff_card) and the administrators' doors; there is no
-- way to list or search the people in it. The admin list (GET /staff-registry, people_staff_list in #3410) is a
-- different surface: full rows for the administrators only. This door is the directory for everyone: the same
-- card-shaped rows, the same field visibility as the card (people_staff_sees), search and filters, cursor paging.
--
-- WHAT IT RETURNS. Items are the card shape (employee_id, name_en, name_ar, position, team, region, status, email,
-- phone, hidden_fields, version): a hidden email or phone comes back null and is named in hidden_fields, exactly as
-- on the card; a registry administrator sees both. An inactive person is listed only when status is 'inactive' or
-- 'all' (the default is 'active').
--
-- SEARCH. q matches the English or Arabic name, the employee ID or the position. It never matches email or phone, so
-- a hidden contact cannot be probed through search. Filters: team (cw, te, both, none), region (the eight registry
-- regions), status (active, inactive, all). Limit 1..100, default 50; the cursor is the last employee_id seen.
--
-- No table, policy, grant, role or permission change: the registry stays readable only through the doors (0142), and
-- this door is SECURITY DEFINER, owner pmis_definer, PUBLIC revoked, EXECUTE to pmis_app. Additive, SAFE TO REPEAT.
--
-- Mirror: db/sql/9154_staff_directory.sql (kept byte-identical).

CREATE OR REPLACE FUNCTION people_staff_directory(p_q text, p_team text, p_region text, p_status text, p_limit integer, p_cursor text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  a uuid := public.app_actor();
  adm boolean;
  lim integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  q text := nullif(btrim(coalesce(p_q, '')), '');
  st text := coalesce(p_status, 'active');
  items jsonb;
  nxt text;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_team IS NOT NULL AND p_team NOT IN ('cw', 'te', 'both', 'none') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/team', 'code', 'invalid', 'message', 'cw, te, both or none.'))));
  END IF;
  IF p_region IS NOT NULL AND p_region NOT IN ('Tripoli', 'Middle', 'WM', 'Zawia', 'Benghazi', 'GM', 'Sebha', 'All') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/region', 'code', 'invalid', 'message', 'A registry region.'))));
  END IF;
  IF st NOT IN ('active', 'inactive', 'all') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/status', 'code', 'invalid', 'message', 'active, inactive or all.'))));
  END IF;
  IF p_cursor IS NOT NULL AND p_cursor !~ '^[0-9]{4}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/cursor', 'code', 'invalid', 'message', 'A 4-digit employee ID.'))));
  END IF;
  adm := public.people_staff_can_admin();
  WITH page AS (
    SELECT s.*
    FROM public.staff_registry s
    WHERE (st = 'all' OR s.status = st)
      AND (p_team IS NULL OR s.team = p_team)
      AND (p_region IS NULL OR s.region = p_region)
      AND (p_cursor IS NULL OR s.employee_id > p_cursor)
      AND (q IS NULL OR strpos(lower(s.name_en), lower(q)) > 0 OR strpos(lower(s.name_ar), lower(q)) > 0
           OR strpos(s.employee_id, q) > 0 OR strpos(lower(s.position), lower(q)) > 0)
    ORDER BY s.employee_id
    LIMIT lim + 1
  ), kept AS (
    SELECT * FROM page ORDER BY employee_id LIMIT lim
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'employee_id', s.employee_id, 'name_en', s.name_en, 'name_ar', s.name_ar, 'position', s.position, 'team', s.team,
      'region', s.region, 'status', s.status,
      'email', CASE WHEN public.people_staff_sees(a, adm, 'email', s.hidden_fields) THEN to_jsonb(s.email) ELSE 'null'::jsonb END,
      'phone', CASE WHEN public.people_staff_sees(a, adm, 'phone', s.hidden_fields) THEN to_jsonb(s.phone) ELSE 'null'::jsonb END,
      'hidden_fields', to_jsonb(ARRAY(SELECT f FROM (VALUES ('email'), ('phone')) AS v(f)
                                      WHERE NOT public.people_staff_sees(a, adm, f, s.hidden_fields))),
      'version', s.version) ORDER BY s.employee_id), '[]'::jsonb),
    (SELECT CASE WHEN (SELECT count(*) FROM page) > lim THEN (SELECT employee_id FROM kept ORDER BY employee_id DESC LIMIT 1) END)
    INTO items, nxt FROM kept s;
  RETURN jsonb_build_object('items', items, 'page', jsonb_build_object('next_cursor', nxt));
END $$;

DO $$
BEGIN
  ALTER FUNCTION people_staff_directory(text, text, text, text, integer, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION people_staff_directory(text, text, text, text, integer, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION people_staff_directory(text, text, text, text, integer, text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION people_staff_directory(text, text, text, text, integer, text) TO pmis_app;
  END IF;
END $$;
