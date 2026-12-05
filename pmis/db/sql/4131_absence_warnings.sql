-- 4131_absence_warnings: links and relations gap 15 (and the absence part of gap 36), absences are read by the order form, the daily plan and the workload view. Warning only, never a block.
-- Mirror: db/sql/4131_absence_warnings.sql (kept byte-identical).
--
-- Additive and OFF by default. No table, no column, no permission key. One new internal function, three functions patched in place (idempotent), one new ui.features section.
--   * ui.features gets the section absence_warnings with three switches, all false: assignments, daily_plan, capacity (Settings > Interface, admin, reason, audit; the 1444 pattern).
--   * absence_cover(users, from, to): who of the given people has an absence overlapping the dates, as {user_id, from_date, to_date}. It answers only for the absences the caller may already see
--     (own, and the people the caller leads: rsn_visible_absences). The kind and the note of an absence are never returned.
--   * register_save_warnings(): Procurement orders gain the warning `member_absent` for each team member with an absence inside the field-work dates (switch assignments).
--   * dp_row_json(): a daily plan row gains `assignee_absent` (the assignee has an absence on the plan date, switch daily_plan).
--   * The workload view reads absence_cover() through the API (switch capacity).
--   * Nothing is blocked and nothing is moved: reassignment stays the lead decision of B12b.

SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION absence_warn_on(p_switch text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT (s.value #>> ARRAY['sections', 'absence_warnings', p_switch])::boolean FROM public.settings s WHERE s.key = 'ui.features'), false)
$$;

CREATE OR REPLACE FUNCTION absence_cover(p_users uuid[], p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_users IS NULL OR cardinality(p_users) = 0 OR p_from IS NULL THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('user_id', ab.user_id, 'from_date', ab.from_date, 'to_date', ab.to_date) ORDER BY ab.from_date, ab.user_id)
                     FROM public.rsn_visible_absences() ab
                    WHERE ab.user_id = ANY (p_users) AND ab.from_date <= coalesce(p_to, p_from) AND ab.to_date >= p_from), '[]'::jsonb);
END $$;

DO $$
DECLARE
  def text;
  seed_marker text := '"calendar_feed": {';
  seed_add text := '"absence_warnings": {"assignments": false, "daily_plan": false, "capacity": false}, ';
  list_marker text := '''calendar_feed'', ';
  list_add text := '''calendar_feed'', ''absence_warnings'', ';
  block_marker text := '  s := p_sections -> ''calendar_feed'';';
  block_add text := $blk$  s := p_sections -> 'absence_warnings';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/absence_warnings', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('assignments', 'daily_plan', 'capacity') THEN errs := errs || public.reg_err_item('/sections/absence_warnings/' || kk, 'unknown_key', 'Unknown key.');
        ELSIF jsonb_typeof(s -> kk) <> 'boolean' THEN errs := errs || public.reg_err_item('/sections/absence_warnings/' || kk, 'invalid', 'true or false.'); END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"absence_warnings"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no calendar_feed section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;
  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/absence_warnings' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no calendar_feed block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

-- Order form: a team member with an absence inside the field-work dates (read only, like the other save warnings).
DO $$
DECLARE
  def text;
  marker text := E'  RETURN jsonb_build_object(''warnings'', out);';
  add_sql text := $blk$  IF p_register = 'procurement' AND public.absence_warn_on('assignments')
     AND coalesce(p_data ->> 'planned_start', '') ~ '^\d{4}-\d{2}-\d{2}$' AND jsonb_typeof(p_data -> 'members') = 'array' THEN
    FOR pt IN SELECT x.user_id, x.from_date, x.to_date
                FROM jsonb_to_recordset(public.absence_cover(
                       ARRAY(SELECT (m ->> 'user_id')::uuid FROM jsonb_array_elements(p_data -> 'members') m WHERE coalesce(m ->> 'user_id', '') ~* '^[0-9a-f-]{36}$'),
                       (p_data ->> 'planned_start')::date,
                       CASE WHEN coalesce(p_data ->> 'planned_end', '') ~ '^\d{4}-\d{2}-\d{2}$' THEN (p_data ->> 'planned_end')::date END)) AS x(user_id uuid, from_date date, to_date date) LOOP
      out := out || jsonb_build_array(jsonb_build_object('kind', 'member_absent', 'user_id', pt.user_id, 'from', pt.from_date, 'to', pt.to_date,
        'message', (SELECT u.display_name FROM public.users u WHERE u.id = pt.user_id) || ' has an absence from ' || pt.from_date::text || ' to ' || pt.to_date::text || ' that overlaps the field work.'));
    END LOOP;
  END IF;
$blk$;
BEGIN
  def := pg_get_functiondef('public.register_save_warnings(text,uuid,jsonb)'::regprocedure);
  IF position('member_absent' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'register_save_warnings() has no return to patch'; END IF;
    EXECUTE replace(def, marker, add_sql || marker);
  END IF;
END $$;

-- Daily plan row: the assignee has an absence on the plan date.
DO $$
DECLARE
  def text;
  marker text := '''reason_missing'', below AND btrim(coalesce(p_row.reason, '''')) = '''', ''frozen'', false);';
  add_sql text := $blk$'reason_missing', below AND btrim(coalesce(p_row.reason, '')) = '', 'frozen', false,
    'assignee_absent', CASE WHEN p_row.assignee_user_id IS NOT NULL AND public.absence_warn_on('daily_plan')
                            THEN jsonb_array_length(public.absence_cover(ARRAY[p_row.assignee_user_id], p_date, p_date)) > 0 ELSE false END);$blk$;
BEGIN
  def := pg_get_functiondef('public.dp_row_json(integer,date,uuid,public.daily_plan_rows)'::regprocedure);
  IF position('assignee_absent' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'dp_row_json() has no row end to patch'; END IF;
    EXECUTE replace(def, marker, add_sql);
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['absence_warn_on(text)', 'absence_cover(uuid[],date,date)', 'ui_features_seed()', 'ui_features_validate(jsonb)', 'register_save_warnings(text,uuid,jsonb)', 'dp_row_json(integer,date,uuid,public.daily_plan_rows)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION absence_cover(uuid[], date, date) TO pmis_app;
  END IF;
END $$;
