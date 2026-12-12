-- 10263_drill_down (combined proposal v2, C1-4 — "Advanced drill-down: level 2, cross-filter, tooltip, query editor", needs expansion).
-- Mirror: db/sql/10263_drill_down.sql (kept byte-identical).
--
-- WHAT THIS CHANGES. Advanced drill-down on reports (a report is a saved view, saved_views.id):
--   (a) Second-level drill-down: from a record opened from a report to its linked records through the
--       read-only relations view (L8). No new table — the links come from EntityRelatedService
--       (GET /entities/:kind/:id/related), which re-checks the module view and the region of every
--       linked record at open and hides what the caller may not read. The API adds one endpoint that
--       opens the drill-down and records the open in the activity log (read), so the breadcrumb
--       (report -> record -> linked record) and the depth cap (2 levels, no loops) live in the web.
--   (b) Cross-filtering: clicking a value filters the whole report. The filter is applied to the
--       report query at run time (no new table for the filter itself) and saved with the per-user
--       view state — table report_view_state (one row per user per report: the active cross-filters,
--       the named filter sets, and the elements opted out of cross-filtering). Grants are re-applied
--       after filtering because the report run re-checks them; the state is the caller's own and is
--       never shown to anyone else. Cross-filtering is on by default per report and off per element.
--   (c) Tooltip: a record summary before opening it — table report_view_state is not involved; the
--       summary is read live from the source record (name + key fields + state + last update, at
--       most 5 values) with the read grant re-checked at open, and hidden when the record has no
--       grants. The link state (L3) comes from the relations view; the health badge (M5-6) is not on
--       main yet, so the summary carries health: null until it lands (the web shows the badge only
--       when the value is present).
--   (d) Visual query editor (no raw SQL — a free SQL editor is rejected by design): columns, filters,
--       sort and limit picked visually, restricted to the report's own sources, preview before run,
--       saved per user — table report_drill_queries (one row per user per report per name) — grants
--       re-checked on every run, strict row limit (default 100), execution timeout, every run logged
--       in the activity log. The query runs over the report's own register through the register read
--       path (module view, regions, row security, latest version), never over any other source.
--   Gates: reading view state, saved queries or a summary needs reports.view on the report
--   (sv_can_read); view state and saved queries are the caller's own (another user's state is never
--   listed, read or written). Opening a drill-down from a scheduled or shared report is audited
--   (report_drill_down_opened); every visual-query run is audited (report_drill_query_run).
--   Settings (seeded): reports.drill_down.enabled (true), reports.drill_down.row_limit (100),
--   reports.drill_down.timeout_ms (10000), reports.cross_filter.enabled (true),
--   reports.tooltip.enabled (true). Per-report/per-role narrowing is a roles setting on the same keys.
--   ADR 0016 section 7 listed drill-down additions as rejected; the approved combined proposal v2
--   (Dec 12) builds them, so the ADR text is amended separately — this migration does not rewrite it.
-- Additive, SAFE TO REPEAT. No table, grant, role or permission change outside the two tables below.

CREATE TABLE IF NOT EXISTS report_view_state (
  user_id          uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE ON DELETE CASCADE,
  report_id        uuid NOT NULL REFERENCES saved_views (id) ON UPDATE CASCADE ON DELETE CASCADE,
  cross_filters    jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(cross_filters) = 'array'),
  saved_filter_sets jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(saved_filter_sets) = 'array'),
  cross_filter_off jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(cross_filter_off) = 'array'),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, report_id)
);
CREATE TABLE IF NOT EXISTS report_drill_queries (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE ON DELETE CASCADE,
  report_id  uuid NOT NULL REFERENCES saved_views (id) ON UPDATE CASCADE ON DELETE CASCADE,
  name       text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  query      jsonb NOT NULL CHECK (jsonb_typeof(query) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, report_id, name)
);
CREATE INDEX IF NOT EXISTS report_drill_queries_report ON report_drill_queries (user_id, report_id, updated_at DESC);

ALTER TABLE report_view_state ENABLE ROW LEVEL SECURITY;   -- no policy: only the doors below (owner pmis_definer, BYPASSRLS)
ALTER TABLE report_drill_queries ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON report_view_state TO pmis_definer;
GRANT SELECT, INSERT, UPDATE, DELETE ON report_drill_queries TO pmis_definer;

-- Drill-down settings, read from the settings table (seeded below).
CREATE OR REPLACE FUNCTION public.report_drill_enabled() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(nullif((SELECT value #>> '{}' FROM public.settings WHERE key = 'reports.drill_down.enabled'), '')::boolean, true)
$$;
CREATE OR REPLACE FUNCTION public.report_cross_filter_enabled() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(nullif((SELECT value #>> '{}' FROM public.settings WHERE key = 'reports.cross_filter.enabled'), '')::boolean, true)
$$;
CREATE OR REPLACE FUNCTION public.report_tooltip_enabled() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(nullif((SELECT value #>> '{}' FROM public.settings WHERE key = 'reports.tooltip.enabled'), '')::boolean, true)
$$;
CREATE OR REPLACE FUNCTION public.report_drill_row_limit() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(nullif((SELECT value #>> '{}' FROM public.settings WHERE key = 'reports.drill_down.row_limit'), '')::integer, 100)
$$;
CREATE OR REPLACE FUNCTION public.report_drill_timeout_ms() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(nullif((SELECT value #>> '{}' FROM public.settings WHERE key = 'reports.drill_down.timeout_ms'), '')::integer, 10000)
$$;

-- The columns of a report the caller may read (from sv_dto, which already strips hidden columns).
-- Self-contained: this migration does not depend on any other v2 migration.
CREATE OR REPLACE FUNCTION public.report_drill_columns(p_report_id uuid) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN NOT public.sv_can_read(p_report_id, public.app_actor()) THEN '{}'::text[] ELSE
    coalesce((SELECT array_agg(x::text) FROM jsonb_array_elements_text(coalesce((public.sv_dto(p_report_id) -> 'columns' -> 'order'), '[]'::jsonb)) x), '{}'::text[]) END
$$;

-- The filter triples {field, op, value} of a drill query or a cross-filter: known operators, known
-- columns, no calc: columns (a computed value cannot be filtered in the database — it is evaluated
-- after the read). Returns the errors, empty when valid.
CREATE OR REPLACE FUNCTION public.report_drill_filter_errors(p_report_id uuid, p_filters jsonb) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE errors text[] := '{}'; cols text[]; f jsonb; field text; op text;
BEGIN
  IF p_filters IS NULL THEN RETURN '{}'; END IF;
  IF jsonb_typeof(p_filters) <> 'array' THEN RETURN ARRAY['Filters must be a list.']; END IF;
  cols := public.report_drill_columns(p_report_id);
  FOR f IN SELECT jsonb_array_elements(p_filters) LOOP
    IF jsonb_typeof(f) <> 'object' THEN errors := errors || 'Each filter needs a field, an operator and a value.'; CONTINUE; END IF;
    field := f ->> 'field'; op := f ->> 'op';
    IF field IS NULL OR field = '' THEN errors := errors || 'Each filter needs a field.';
    ELSIF field LIKE 'calc:%' THEN errors := errors || format('A calculated field cannot be filtered: %s.', field);
    ELSIF NOT (field = ANY (cols)) THEN errors := errors || format('Unknown column: %s.', field); END IF;
    IF op IS NULL OR op NOT IN ('=', '!=', '<', '<=', '>', '>=', 'contains', 'in', 'is_empty', 'is_not_empty') THEN
      errors := errors || format('Unknown filter operator: %s.', coalesce(op, '')); END IF;
    IF op IN ('=', '!=', '<', '<=', '>', '>=', 'contains', 'in') AND NOT (f ? 'value') THEN
      errors := errors || format('Filter on %s needs a value.', coalesce(field, '')); END IF;
    IF op = 'in' AND jsonb_typeof(f -> 'value') <> 'array' THEN errors := errors || 'The "in" operator needs a list of values.'; END IF;
  END LOOP;
  RETURN errors;
END $$;

-- Validates a visual drill query against a report: columns the caller may read (calc: columns are
-- allowed as display columns — they are evaluated after the read — but never as a filter or a sort),
-- filters with known operators, a sort on a selected column, a limit of 1..500. Returns
-- {valid, errors[]}. A column the caller may not see is unknown, exactly like an unknown column.
CREATE OR REPLACE FUNCTION public.report_drill_query_valid(p_report_id uuid, p_query jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE errors text[] := '{}'; cols text[]; qcols text[]; c text; sort_field text; lim int;
BEGIN
  IF p_query IS NULL OR jsonb_typeof(p_query) <> 'object' THEN RETURN jsonb_build_object('valid', false, 'errors', to_jsonb(ARRAY['A query must be an object.'])); END IF;
  cols := public.report_drill_columns(p_report_id);
  IF jsonb_typeof(p_query -> 'columns') <> 'array' OR jsonb_array_length(p_query -> 'columns') = 0 THEN
    errors := errors || 'A query needs at least one column.';
  ELSE
    SELECT array_agg(x) INTO qcols FROM jsonb_array_elements_text(p_query -> 'columns') x;
    FOREACH c IN ARRAY coalesce(qcols, '{}') LOOP
      IF c LIKE 'calc:%' THEN
        -- A calculated field's existence is checked by the API against the stored fields (the
        -- C1-3 door when it exists); this migration stays self-contained and checks only the code.
        IF substr(c, 6) !~ '^[a-z][a-z0-9_]{0,60}$' THEN errors := errors || format('Bad calculated field code: %s.', c); END IF;
      ELSIF NOT (c = ANY (cols)) THEN errors := errors || format('Unknown column: %s.', c); END IF;
    END LOOP;
    IF qcols IS NOT NULL AND array_length(qcols, 1) IS DISTINCT FROM (SELECT count(DISTINCT x) FROM unnest(qcols) x) THEN errors := errors || 'A column is listed twice.'; END IF;
  END IF;
  errors := errors || public.report_drill_filter_errors(p_report_id, p_query -> 'filters');
  IF p_query ? 'sort' AND p_query -> 'sort' IS NOT NULL THEN
    IF jsonb_typeof(p_query -> 'sort') <> 'object' THEN errors := errors || 'Sort must be an object.';
    ELSE
      sort_field := p_query -> 'sort' ->> 'field';
      IF sort_field LIKE 'calc:%' THEN errors := errors || 'A calculated field cannot be sorted in the database.';
      ELSIF qcols IS NOT NULL AND NOT (sort_field = ANY (qcols)) THEN errors := errors || 'Sort needs a selected column.'; END IF;
      IF NOT ((p_query -> 'sort' ->> 'dir') IN ('asc', 'desc')) THEN errors := errors || 'Sort direction is asc or desc.'; END IF;
    END IF;
  END IF;
  lim := (p_query ->> 'limit')::integer;
  IF p_query ? 'limit' AND (lim IS NULL OR lim < 1 OR lim > 500) THEN errors := errors || 'The row limit is 1 to 500.'; END IF;
  RETURN jsonb_build_object('valid', coalesce(array_length(errors, 1), 0) = 0, 'errors', to_jsonb(errors));
EXCEPTION WHEN OTHERS THEN RETURN jsonb_build_object('valid', false, 'errors', to_jsonb(ARRAY['A query must be an object with columns, filters, sort and limit.']));
END $$;

-- The caller's own view state for a report (active cross-filters, named filter sets, opted-out
-- elements), or null when the caller has no state on it. Another user's state is never returned.
CREATE OR REPLACE FUNCTION public.report_view_state_json(p_report_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN NOT public.sv_can_read(p_report_id, public.app_actor()) THEN NULL ELSE
    (SELECT jsonb_build_object('report_id', s.report_id, 'cross_filters', s.cross_filters,
       'saved_filter_sets', s.saved_filter_sets, 'cross_filter_off', s.cross_filter_off, 'updated_at', s.updated_at)
     FROM public.report_view_state s WHERE s.user_id = public.app_actor() AND s.report_id = p_report_id) END
$$;

-- Saves the caller's own view state for a report (upsert). The filter triples are validated against
-- the report's readable columns; the named sets hold the same triples. This is the caller's own
-- working state, so no reason is needed and nothing is audited (cross-filtering itself is a read).
CREATE OR REPLACE FUNCTION public.report_view_state_save(p_report_id uuid, p_cross_filters jsonb, p_saved_filter_sets jsonb, p_cross_filter_off jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); errors text[] := '{}'; s jsonb;
BEGIN
  IF NOT public.sv_can_read(p_report_id, a) THEN RAISE EXCEPTION 'report view state: reading needs reports.view on this report' USING ERRCODE = 'insufficient_privilege'; END IF;
  errors := errors || public.report_drill_filter_errors(p_report_id, coalesce(p_cross_filters, '[]'::jsonb));
  IF p_saved_filter_sets IS NOT NULL AND jsonb_typeof(p_saved_filter_sets) = 'array' THEN
    FOR s IN SELECT jsonb_array_elements(p_saved_filter_sets) LOOP
      IF jsonb_typeof(s) <> 'object' OR char_length(btrim(coalesce(s ->> 'name', ''))) < 1 OR char_length(btrim(coalesce(s ->> 'name', ''))) > 80 THEN
        errors := errors || 'Each saved filter set needs a name of 1 to 80 characters.';
      ELSE
        errors := errors || public.report_drill_filter_errors(p_report_id, s -> 'filters');
      END IF;
    END LOOP;
  ELSIF p_saved_filter_sets IS NOT NULL THEN errors := errors || 'Saved filter sets must be a list.'; END IF;
  IF p_cross_filter_off IS NOT NULL AND jsonb_typeof(p_cross_filter_off) <> 'array' THEN errors := errors || 'Opted-out elements must be a list.'; END IF;
  IF coalesce(array_length(errors, 1), 0) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', (SELECT jsonb_agg(jsonb_build_object('path', '/cross_filters', 'code', 'invalid', 'message', e)) FROM unnest(errors) e))); END IF;
  INSERT INTO public.report_view_state (user_id, report_id, cross_filters, saved_filter_sets, cross_filter_off, updated_at)
    VALUES (a, p_report_id, coalesce(p_cross_filters, '[]'::jsonb), coalesce(p_saved_filter_sets, '[]'::jsonb), coalesce(p_cross_filter_off, '[]'::jsonb), now())
    ON CONFLICT (user_id, report_id) DO UPDATE SET cross_filters = EXCLUDED.cross_filters, saved_filter_sets = EXCLUDED.saved_filter_sets,
      cross_filter_off = EXCLUDED.cross_filter_off, updated_at = now();
  RETURN public.report_view_state_json(p_report_id);
END $$;

-- The caller's own saved drill queries for a report, newest first. Another user's queries are never listed.
CREATE OR REPLACE FUNCTION public.report_drill_queries_json(p_report_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN NOT public.sv_can_read(p_report_id, public.app_actor()) THEN '[]'::jsonb ELSE
    coalesce((SELECT jsonb_agg(jsonb_build_object('id', q.id, 'report_id', q.report_id, 'name', q.name,
                 'query', q.query, 'created_at', q.created_at, 'updated_at', q.updated_at) ORDER BY q.updated_at DESC)
      FROM public.report_drill_queries q WHERE q.user_id = public.app_actor() AND q.report_id = p_report_id), '[]'::jsonb) END
$$;

-- Creates or edits the caller's own saved drill query (a new name per report per user; the query is
-- validated before anything is written). Saving a query is the caller's own working state: no reason,
-- no audit.
CREATE OR REPLACE FUNCTION public.report_drill_query_save(p_id uuid, p_report_id uuid, p_name text, p_query jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); q public.report_drill_queries%ROWTYPE; chk jsonb;
BEGIN
  IF NOT public.sv_can_read(p_report_id, a) THEN RAISE EXCEPTION 'report drill queries: reading needs reports.view on this report' USING ERRCODE = 'insufficient_privilege'; END IF;
  chk := public.report_drill_query_valid(p_report_id, p_query);
  IF NOT coalesce((chk ->> 'valid')::boolean, false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', (SELECT jsonb_agg(jsonb_build_object('path', '/query', 'code', 'invalid', 'message', e)) FROM jsonb_array_elements_text(chk -> 'errors') e))); END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.report_drill_queries (user_id, report_id, name, query) VALUES (a, p_report_id, btrim(p_name), p_query) RETURNING * INTO q;
  ELSE
    SELECT * INTO q FROM public.report_drill_queries WHERE id = p_id FOR UPDATE;
    IF NOT FOUND OR q.user_id <> a THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The saved query does not exist.')); END IF;
    IF q.report_id <> p_report_id THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/report_id', 'code', 'invalid', 'message', 'A query cannot move to another report.')))); END IF;
    UPDATE public.report_drill_queries SET name = btrim(p_name), query = p_query, updated_at = now() WHERE id = p_id RETURNING * INTO q;
  END IF;
  RETURN jsonb_build_object('id', q.id, 'report_id', q.report_id, 'name', q.name, 'query', q.query, 'created_at', q.created_at, 'updated_at', q.updated_at);
EXCEPTION WHEN unique_violation THEN
  PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/name', 'code', 'duplicate', 'message', 'A saved query with this name already exists on this report.'))));
END $$;

-- Deletes the caller's own saved drill query (404 when it is not theirs — never revealed as someone else's).
CREATE OR REPLACE FUNCTION public.report_drill_query_delete(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); q public.report_drill_queries%ROWTYPE;
BEGIN
  SELECT * INTO q FROM public.report_drill_queries WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR q.user_id <> a THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The saved query does not exist.')); END IF;
  DELETE FROM public.report_drill_queries WHERE id = p_id;
  RETURN jsonb_build_object('id', p_id, 'deleted', true);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['report_drill_enabled()', 'report_cross_filter_enabled()', 'report_tooltip_enabled()',
                           'report_drill_row_limit()', 'report_drill_timeout_ms()', 'report_drill_columns(uuid)',
                           'report_drill_filter_errors(uuid,jsonb)', 'report_drill_query_valid(uuid,jsonb)',
                           'report_view_state_json(uuid)', 'report_view_state_save(uuid,jsonb,jsonb,jsonb)',
                           'report_drill_queries_json(uuid)', 'report_drill_query_save(uuid,uuid,text,jsonb)',
                           'report_drill_query_delete(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- Drill-down settings (Settings > Data > Reports): the switches, the row limit and the run timeout.
INSERT INTO public.settings (key, value) VALUES
  ('reports.drill_down.enabled', 'true'::jsonb),
  ('reports.drill_down.row_limit', '100'::jsonb),
  ('reports.drill_down.timeout_ms', '10000'::jsonb),
  ('reports.cross_filter.enabled', 'true'::jsonb),
  ('reports.tooltip.enabled', 'true'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Data reset coverage (0152): view state and saved drill queries are per-user working state tied to
-- reports (saved views), which a reset does not delete — KEEP, next to marketplace_releases, so a
-- reset never silently destroys a user's saved queries. A reset must not destroy user work.
-- data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''report_view_state''' IN def) = 0 THEN
    IF position('''marketplace_releases''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: marketplace_releases anchor was not found'; END IF;
    def := replace(def, '''marketplace_releases''', '''marketplace_releases'', ''report_view_state'', ''report_drill_queries''');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT ON public.report_view_state TO pmis_reset_owner;
GRANT SELECT ON public.report_drill_queries TO pmis_reset_owner;
