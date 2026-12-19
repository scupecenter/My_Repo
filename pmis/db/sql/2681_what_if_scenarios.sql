-- 2681_what_if_scenarios: N-134, What-if schedule simulation. A sandbox copy of the plan that a planner shifts (supply delay, a milestone shift, extra crews) to see
-- the effect on the end date of each site and of the portfolio before any change is approved. Mirror: db/sql/2681_what_if_scenarios.sql (kept byte-identical).
--
-- WHAT. The plan is read, never written: the starting point is a frozen plan (0621) or, without one, the approved baseline in force (the 0621 rule). For each
-- active site and milestone the current expected date is the actual date when the milestone is approved, else the later of its baseline date and today. The
-- adjustments move the expected date of OPEN milestones only; a done milestone never moves. Three kinds, applied in the order given:
--   supply_delay  days 1..365, optional region_id / site_id / from_milestone: every open milestone in scope (from the stage from_milestone onward, per site) later by days.
--   shift         site_id + milestone_code + days -365..365: that milestone and every later open milestone of the site moved by days, never earlier than today.
--   extra_crew    crews_pct 1..100, optional region_id / site_id: the time left from today on open milestones in scope shrinks by 1 / (1 + pct/100) (rounded up to a day).
-- The result is the end date of every site (its latest milestone), the portfolio, the regions, and the change in calendar days against the current expectation
-- and against the baseline. Nothing is stored by a run. A saved scenario keeps only its name, its adjustments and the headline of its last save.
-- WHO. Switch: ui.features what_if.enabled (2680, default off); while off every function below answers not_found. A read needs view on the dashboard module and is
-- limited to the caller's regions. Saving and hiding need the existing overrides.reassign grant (administer; a System Admin has it for every region) and, when it is
-- limited to regions, a scenario scoped to one of them. No new permission key. Hide, never delete. Every save and hide is one audit row.
-- NEW OBJECTS (listed for the PR body): tables what_if_scenarios and what_if_adjustments (RLS on, forced; SELECT only; no grant to the application role; written only
-- by the definer functions); functions what_if_enabled, what_if_scope, what_if_adjust_errors, what_if_run, what_if_scenarios_json, what_if_scenario_get,
-- what_if_scenario_save, what_if_scenario_hide. Data reset: both tables go with the plan freezes (sites part).

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE public.what_if_scenarios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  note text CHECK (note IS NULL OR char_length(note) <= 1000),
  freeze_id uuid REFERENCES public.plan_freezes(id),
  region_id integer,
  version integer NOT NULL DEFAULT 1,
  last_summary jsonb,
  created_by uuid NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE TABLE public.what_if_adjustments (
  scenario_id uuid NOT NULL REFERENCES public.what_if_scenarios(id),
  pos integer NOT NULL CHECK (pos BETWEEN 1 AND 20),
  kind text NOT NULL CHECK (kind IN ('supply_delay', 'shift', 'extra_crew')),
  params jsonb NOT NULL,
  PRIMARY KEY (scenario_id, pos)
);

ALTER TABLE public.what_if_scenarios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.what_if_scenarios FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.what_if_scenarios FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.what_if_scenarios FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
ALTER TABLE public.what_if_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.what_if_adjustments FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.what_if_adjustments FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.what_if_adjustments FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

-- The switch. Internal helper: not_found when the feature is off.
CREATE OR REPLACE FUNCTION public.what_if_enabled() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT (s.value #>> ARRAY['sections', 'what_if', 'enabled'])::boolean FROM public.settings s WHERE s.key = 'ui.features'), false)
$$;

-- Regions of the caller. p_write: the reassign grant (NULL = every region); a read: view on the dashboard module (NULL = every region).
CREATE OR REPLACE FUNCTION public.what_if_scope(p_write boolean) RETURNS int[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); regs int[];
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.what_if_enabled() THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_write THEN
    regs := public.wf_actor_regions('overrides.reassign', 'administer');
    IF regs IS NOT NULL AND cardinality(regs) = 0 THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a lead (the reassign grant) or a System Admin saves a what-if scenario.')); END IF;
    RETURN regs;
  END IF;
  regs := public.wf_actor_regions('dashboard', 'view');
  IF regs IS NOT NULL AND cardinality(regs) = 0 THEN PERFORM public.wf_err('action_forbidden'); END IF;
  RETURN regs;
END $$;

-- Validation of the adjustment list: an array of at most 20 objects of the three kinds with their own keys and ranges. Returns the error items (empty array = valid).
CREATE OR REPLACE FUNCTION public.what_if_adjust_errors(p_adjust jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
DECLARE errs jsonb := '[]'::jsonb; a jsonb; i int := 0; k text; kk text; allowed text[];
BEGIN
  IF p_adjust IS NULL THEN RETURN errs; END IF;
  IF jsonb_typeof(p_adjust) <> 'array' THEN RETURN jsonb_build_array(jsonb_build_object('path', '/adjustments', 'code', 'invalid', 'message', 'A list of adjustments.')); END IF;
  IF jsonb_array_length(p_adjust) > 20 THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/adjustments', 'code', 'too_many', 'message', 'At most 20 adjustments.')); RETURN errs; END IF;
  FOR a IN SELECT value FROM jsonb_array_elements(p_adjust) LOOP
    i := i + 1;
    IF jsonb_typeof(a) <> 'object' THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/adjustments/' || (i - 1), 'code', 'invalid', 'message', 'An object.')); CONTINUE; END IF;
    k := a ->> 'kind';
    allowed := CASE k WHEN 'supply_delay' THEN ARRAY['kind', 'days', 'region_id', 'site_id', 'from_milestone', 'note']
                      WHEN 'shift' THEN ARRAY['kind', 'site_id', 'milestone_code', 'days', 'note']
                      WHEN 'extra_crew' THEN ARRAY['kind', 'crews_pct', 'region_id', 'site_id', 'note'] ELSE NULL END;
    IF allowed IS NULL THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/adjustments/' || (i - 1) || '/kind', 'code', 'invalid', 'message', 'supply_delay, shift or extra_crew.')); CONTINUE; END IF;
    FOR kk IN SELECT jsonb_object_keys(a) LOOP
      IF NOT kk = ANY (allowed) THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/adjustments/' || (i - 1) || '/' || kk, 'code', 'unknown_key', 'message', 'Unknown key.')); END IF;
    END LOOP;
    IF a ? 'region_id' AND (jsonb_typeof(a -> 'region_id') <> 'number' OR (a ->> 'region_id') !~ '^[0-9]{1,6}$') THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/adjustments/' || (i - 1) || '/region_id', 'code', 'invalid', 'message', 'A region id.')); END IF;
    IF a ? 'site_id' AND (jsonb_typeof(a -> 'site_id') <> 'string' OR (a ->> 'site_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/adjustments/' || (i - 1) || '/site_id', 'code', 'invalid', 'message', 'A site id.')); END IF;
    IF a ? 'note' AND (jsonb_typeof(a -> 'note') <> 'string' OR char_length(a ->> 'note') > 200) THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/adjustments/' || (i - 1) || '/note', 'code', 'invalid', 'message', 'At most 200 characters.')); END IF;
    IF k IN ('supply_delay', 'shift') THEN
      IF NOT a ? 'days' OR jsonb_typeof(a -> 'days') <> 'number' OR (a ->> 'days') !~ '^-?[0-9]{1,3}$'
         OR (a ->> 'days')::int NOT BETWEEN (CASE k WHEN 'shift' THEN -365 ELSE 1 END) AND 365 OR (k = 'shift' AND (a ->> 'days')::int = 0) THEN
        errs := errs || jsonb_build_array(jsonb_build_object('path', '/adjustments/' || (i - 1) || '/days', 'code', 'out_of_range', 'message', CASE k WHEN 'shift' THEN 'A whole number of days, -365 to 365, not 0.' ELSE 'A whole number of days, 1 to 365.' END));
      END IF;
    END IF;
    IF k = 'shift' THEN
      IF NOT a ? 'site_id' THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/adjustments/' || (i - 1) || '/site_id', 'code', 'required', 'message', 'A shift names its site.')); END IF;
      IF NOT a ? 'milestone_code' OR jsonb_typeof(a -> 'milestone_code') <> 'string' OR char_length(btrim(a ->> 'milestone_code')) NOT BETWEEN 1 AND 60 THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/adjustments/' || (i - 1) || '/milestone_code', 'code', 'required', 'message', 'A shift names its milestone.')); END IF;
    END IF;
    IF k = 'supply_delay' AND a ? 'from_milestone' AND (jsonb_typeof(a -> 'from_milestone') <> 'string' OR char_length(btrim(a ->> 'from_milestone')) NOT BETWEEN 1 AND 60) THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/adjustments/' || (i - 1) || '/from_milestone', 'code', 'invalid', 'message', 'A milestone code.'));
    END IF;
    IF k = 'extra_crew' AND (NOT a ? 'crews_pct' OR jsonb_typeof(a -> 'crews_pct') <> 'number' OR (a ->> 'crews_pct') !~ '^[0-9]{1,3}$' OR (a ->> 'crews_pct')::int NOT BETWEEN 1 AND 100) THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/adjustments/' || (i - 1) || '/crews_pct', 'code', 'out_of_range', 'message', 'A whole percentage of extra crew capacity, 1 to 100.'));
    END IF;
  END LOOP;
  RETURN errs;
END $$;

-- The simulation. Read only. p_freeze NULL = the approved baseline in force. p_region limits the sites to one region (within the caller's regions).
CREATE OR REPLACE FUNCTION public.what_if_run(p_freeze uuid, p_adjust jsonb, p_region integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  regs int[]; today date := public.cal_today(); errs jsonb; rws jsonb; a jsonb; k text; d int; pct numeric; f public.plan_freezes%ROWTYPE;
  r_id int; s_id uuid; v_code text; res jsonb; src jsonb;
BEGIN
  regs := public.what_if_scope(false);
  errs := public.what_if_adjust_errors(p_adjust);
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  IF p_freeze IS NOT NULL THEN
    SELECT * INTO f FROM public.plan_freezes WHERE id = p_freeze AND removed_at IS NULL;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    src := jsonb_build_object('kind', 'freeze', 'freeze_id', f.id, 'label', f.label, 'frozen_at', f.frozen_at);
  ELSE
    src := jsonb_build_object('kind', 'baseline', 'freeze_id', NULL, 'label', NULL, 'frozen_at', NULL);
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('site', q.site_id, 'region', q.region_id, 'code', q.code, 'base', q.base, 'done', q.actual IS NOT NULL,
                                               'cur', coalesce(q.actual, greatest(q.base, today)), 'sim', coalesce(q.actual, greatest(q.base, today)))), '[]'::jsonb)
    INTO rws
    FROM (SELECT b.site_id, b.region_id, b.code, b.base, act.d AS actual
            FROM (SELECT r.site_id, r.region_id, r.milestone_code AS code, r.baseline_date AS base
                    FROM public.plan_freeze_rows r WHERE p_freeze IS NOT NULL AND r.freeze_id = p_freeze
                  UNION ALL
                  SELECT x.site_id, x.region_id, x.milestone_code, x.baseline_date
                    FROM (SELECT DISTINCT ON (be.site_id, be.milestone_code) be.site_id, be.region_id, be.milestone_code, be.baseline_date
                            FROM public.baseline_entries be JOIN public.baseline_versions bv ON bv.id = be.version_id AND bv.status = 'approved'
                           WHERE p_freeze IS NULL AND be.baseline_date IS NOT NULL
                           ORDER BY be.site_id, be.milestone_code, bv.version DESC) x) b
            JOIN public.sites s ON s.id = b.site_id AND s.is_active AND s.overall_status IS DISTINCT FROM 'cancelled'
            LEFT JOIN LATERAL (
              SELECT min(coalesce(t.actual_date, t.approved_date)) AS d
                FROM public.stage_definitions sd
                JOIN public.task_definitions td ON td.stage_id = sd.id AND td.is_milestone_task
                JOIN public.task_instances t ON t.site_id = s.id AND t.task_def_id = td.id AND t.state = 'approved'
               WHERE sd.workflow_id = s.workflow_version_id AND sd.code = b.code) act ON true
           WHERE (regs IS NULL OR b.region_id = ANY (regs)) AND (p_region IS NULL OR b.region_id = p_region)) q;

  FOR a IN SELECT value FROM jsonb_array_elements(coalesce(p_adjust, '[]'::jsonb)) LOOP
    k := a ->> 'kind';
    r_id := (a ->> 'region_id')::int;
    s_id := (a ->> 'site_id')::uuid;
    IF k = 'supply_delay' THEN
      d := (a ->> 'days')::int; v_code := a ->> 'from_milestone';
      WITH t AS (SELECT * FROM jsonb_to_recordset(rws) AS x(site uuid, region int, code text, base date, done boolean, cur date, sim date)),
           fb AS (SELECT site, min(base) AS fbase FROM t WHERE code = (a ->> 'from_milestone') GROUP BY site)
      SELECT coalesce(jsonb_agg(jsonb_build_object('site', t.site, 'region', t.region, 'code', t.code, 'base', t.base, 'done', t.done, 'cur', t.cur,
               'sim', CASE WHEN NOT t.done AND (r_id IS NULL OR t.region = r_id) AND (s_id IS NULL OR t.site = s_id)
                            AND (v_code IS NULL OR (fb.fbase IS NOT NULL AND t.base >= fb.fbase)) THEN t.sim + d ELSE t.sim END)), '[]'::jsonb)
        INTO rws FROM t LEFT JOIN fb ON fb.site = t.site;
    ELSIF k = 'shift' THEN
      d := (a ->> 'days')::int; v_code := btrim(a ->> 'milestone_code');
      WITH t AS (SELECT * FROM jsonb_to_recordset(rws) AS x(site uuid, region int, code text, base date, done boolean, cur date, sim date)),
           fb AS (SELECT site, min(base) AS fbase FROM t WHERE code = btrim(a ->> 'milestone_code') AND site = s_id GROUP BY site)
      SELECT coalesce(jsonb_agg(jsonb_build_object('site', t.site, 'region', t.region, 'code', t.code, 'base', t.base, 'done', t.done, 'cur', t.cur,
               'sim', CASE WHEN NOT t.done AND fb.fbase IS NOT NULL AND t.base >= fb.fbase THEN greatest(t.sim + d, today) ELSE t.sim END)), '[]'::jsonb)
        INTO rws FROM t LEFT JOIN fb ON fb.site = t.site;
    ELSE
      pct := (a ->> 'crews_pct')::numeric;
      WITH t AS (SELECT * FROM jsonb_to_recordset(rws) AS x(site uuid, region int, code text, base date, done boolean, cur date, sim date))
      SELECT coalesce(jsonb_agg(jsonb_build_object('site', t.site, 'region', t.region, 'code', t.code, 'base', t.base, 'done', t.done, 'cur', t.cur,
               'sim', CASE WHEN NOT t.done AND (r_id IS NULL OR t.region = r_id) AND (s_id IS NULL OR t.site = s_id) AND t.sim > today
                           THEN today + ceil((t.sim - today)::numeric / (1 + pct / 100.0))::int ELSE t.sim END)), '[]'::jsonb)
        INTO rws FROM t;
    END IF;
  END LOOP;

  WITH t AS (SELECT * FROM jsonb_to_recordset(rws) AS x(site uuid, region int, code text, base date, done boolean, cur date, sim date)),
       st AS (SELECT site, min(region) AS region, max(base) AS base_end, max(cur) AS cur_end, max(sim) AS sim_end, (max(sim) - max(cur)) AS delta, (max(sim) - max(base)) AS vs_base
                FROM t GROUP BY site)
  SELECT jsonb_build_object(
    'as_of', today, 'source', src, 'adjustments', jsonb_array_length(coalesce(p_adjust, '[]'::jsonb)),
    'totals', (SELECT jsonb_build_object('sites', count(*), 'affected', count(*) FILTER (WHERE delta <> 0), 'later', count(*) FILTER (WHERE delta > 0),
                 'earlier', count(*) FILTER (WHERE delta < 0), 'unchanged', count(*) FILTER (WHERE delta = 0),
                 'base_end', max(base_end), 'cur_end', max(cur_end), 'sim_end', max(sim_end),
                 'delta_days', max(sim_end) - max(cur_end), 'vs_base_days', max(sim_end) - max(base_end),
                 'avg_delta', round(avg(delta), 1), 'max_delta', max(delta), 'min_delta', min(delta)) FROM st),
    'regions', coalesce((SELECT jsonb_agg(jsonb_build_object('region_id', g.region, 'sites', g.n, 'affected', g.aff, 'cur_end', g.ce, 'sim_end', g.se,
                 'delta_days', g.se - g.ce, 'avg_delta', g.av) ORDER BY g.region)
               FROM (SELECT region, count(*) AS n, count(*) FILTER (WHERE delta <> 0) AS aff, max(cur_end) AS ce, max(sim_end) AS se, round(avg(delta), 1) AS av FROM st GROUP BY region) g), '[]'::jsonb),
    'sites', coalesce((SELECT jsonb_agg(jsonb_build_object('site_id', w.site, 'site_code', w.site_code, 'region_id', w.region, 'base_end', w.base_end, 'cur_end', w.cur_end,
                 'sim_end', w.sim_end, 'delta', w.delta, 'vs_base', w.vs_base) ORDER BY abs(w.delta) DESC, w.delta DESC, w.site_code)
               FROM (SELECT st.*, s.site_code FROM st JOIN public.sites s ON s.id = st.site WHERE st.delta <> 0 ORDER BY abs(st.delta) DESC, st.delta DESC, s.site_code LIMIT 50) w), '[]'::jsonb))
    INTO res;
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION public.what_if_scenarios_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[]; wr int[]; can boolean := true; items jsonb;
BEGIN
  regs := public.what_if_scope(false);
  BEGIN
    wr := public.what_if_scope(true);
  EXCEPTION WHEN OTHERS THEN can := false;
  END;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'note', s.note, 'freeze_id', s.freeze_id, 'freeze_label', f.label, 'region_id', s.region_id,
           'version', s.version, 'adjustments', (SELECT count(*) FROM public.what_if_adjustments x WHERE x.scenario_id = s.id), 'summary', s.last_summary,
           'created_by_name', u.display_name, 'created_at', s.created_at, 'updated_at', s.updated_at) ORDER BY s.updated_at DESC, s.id), '[]'::jsonb)
    INTO items FROM public.what_if_scenarios s LEFT JOIN public.plan_freezes f ON f.id = s.freeze_id LEFT JOIN public.users u ON u.id = s.created_by
   WHERE s.removed_at IS NULL AND (regs IS NULL OR s.region_id = ANY (regs));
  RETURN jsonb_build_object('items', items, 'can_write', can);
END $$;

CREATE OR REPLACE FUNCTION public.what_if_scenario_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[]; s public.what_if_scenarios%ROWTYPE;
BEGIN
  regs := public.what_if_scope(false);
  SELECT * INTO s FROM public.what_if_scenarios WHERE id = p_id AND removed_at IS NULL AND (regs IS NULL OR region_id = ANY (regs));
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('id', s.id, 'name', s.name, 'note', s.note, 'freeze_id', s.freeze_id, 'region_id', s.region_id, 'version', s.version, 'summary', s.last_summary,
    'created_at', s.created_at, 'updated_at', s.updated_at,
    'adjustment_list', coalesce((SELECT jsonb_agg(x.params ORDER BY x.pos) FROM public.what_if_adjustments x WHERE x.scenario_id = s.id), '[]'::jsonb));
END $$;

-- Create (p_id NULL) or update a scenario. p_version is the version the caller read (required on update; a mismatch is precondition_failed). The adjustments are replaced as a list.
CREATE OR REPLACE FUNCTION public.what_if_scenario_save(p_id uuid, p_name text, p_note text, p_freeze uuid, p_region integer, p_adjust jsonb, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  actor uuid := public.app_actor(); wr int[]; nm text := btrim(coalesce(p_name, '')); errs jsonb := '[]'::jsonb; sid uuid; ver int; adj jsonb := coalesce(p_adjust, '[]'::jsonb);
  cur public.what_if_scenarios%ROWTYPE; run jsonb; summ jsonb; i int := 0; a jsonb;
BEGIN
  wr := public.what_if_scope(true);
  IF char_length(nm) NOT BETWEEN 1 AND 120 THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/name', 'code', 'invalid', 'message', 'A name of 1 to 120 characters.')); END IF;
  IF p_note IS NOT NULL AND char_length(p_note) > 1000 THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/note', 'code', 'invalid', 'message', 'At most 1000 characters.')); END IF;
  errs := errs || public.what_if_adjust_errors(adj);
  IF jsonb_typeof(adj) = 'array' AND jsonb_array_length(adj) = 0 THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/adjustments', 'code', 'required', 'message', 'At least one adjustment.')); END IF;
  IF p_region IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.regions WHERE id = p_region) THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/region_id', 'code', 'invalid', 'message', 'Not a region.')); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  IF wr IS NOT NULL AND (p_region IS NULL OR NOT (p_region = ANY (wr))) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'A lead saves a scenario for one of the regions of the reassign grant.'));
  END IF;
  IF p_freeze IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.plan_freezes WHERE id = p_freeze AND removed_at IS NULL) THEN PERFORM public.wf_err('not_found'); END IF;
  run := public.what_if_run(p_freeze, adj, p_region);
  summ := jsonb_build_object('as_of', run -> 'as_of', 'sites', run #> '{totals,sites}', 'affected', run #> '{totals,affected}', 'cur_end', run #> '{totals,cur_end}',
                             'sim_end', run #> '{totals,sim_end}', 'delta_days', run #> '{totals,delta_days}');
  IF p_id IS NULL THEN
    INSERT INTO public.what_if_scenarios (name, note, freeze_id, region_id, last_summary, created_by, updated_by)
      VALUES (nm, nullif(btrim(coalesce(p_note, '')), ''), p_freeze, p_region, summ, actor, actor) RETURNING id, version INTO sid, ver;
  ELSE
    SELECT * INTO cur FROM public.what_if_scenarios WHERE id = p_id AND removed_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF wr IS NOT NULL AND (cur.region_id IS NULL OR NOT (cur.region_id = ANY (wr))) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This scenario belongs to another region.')); END IF;
    IF p_version IS NULL OR p_version <> cur.version THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The scenario changed since it was read.')); END IF;
    UPDATE public.what_if_scenarios SET name = nm, note = nullif(btrim(coalesce(p_note, '')), ''), freeze_id = p_freeze, region_id = p_region, last_summary = summ,
           version = version + 1, updated_by = actor, updated_at = now() WHERE id = p_id RETURNING id, version INTO sid, ver;
    DELETE FROM public.what_if_adjustments WHERE scenario_id = sid;
  END IF;
  FOR a IN SELECT value FROM jsonb_array_elements(adj) LOOP
    i := i + 1;
    INSERT INTO public.what_if_adjustments (scenario_id, pos, kind, params) VALUES (sid, i, a ->> 'kind', a);
  END LOOP;
  PERFORM public.log_audit_write(CASE WHEN p_id IS NULL THEN 'what_if_scenario_create' ELSE 'what_if_scenario_update' END, 'what_if_scenario', sid::text, NULL,
            jsonb_build_object('name', nm, 'adjustments', i, 'freeze_id', p_freeze, 'region_id', p_region), NULL, NULL, NULL);
  RETURN jsonb_build_object('id', sid, 'version', ver, 'summary', summ);
END $$;

-- grant-gate: signed-in actor plus lead/System-Admin scope. The first statement is what_if_scope(true), which raises
-- on app_actor() IS NULL and returns the caller's overrides.reassign/administer regions; the region check below refuses
-- scenarios outside them. pmis_app may call this door, but only as a signed-in lead or System Admin.
CREATE OR REPLACE FUNCTION public.what_if_scenario_hide(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE wr int[]; s public.what_if_scenarios%ROWTYPE;
BEGIN
  wr := public.what_if_scope(true);
  SELECT * INTO s FROM public.what_if_scenarios WHERE id = p_id AND removed_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF wr IS NOT NULL AND (s.region_id IS NULL OR NOT (s.region_id = ANY (wr))) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This scenario belongs to another region.')); END IF;
  UPDATE public.what_if_scenarios SET removed_at = now(), updated_at = now() WHERE id = p_id;
  PERFORM public.log_audit_write('what_if_scenario_hide', 'what_if_scenario', p_id::text, jsonb_build_object('name', s.name), NULL, NULL, NULL, NULL);
END $$;

-- Data reset coverage (0152): both tables go with the plan freezes (sites part); the adjustments before the scenarios, both before the freezes they may name.
-- data_reset_plan() and data_reset_core are patched in place, once, and raise when their anchor is gone (the 0621 and 1181 pattern).
DO $$
DECLARE def text; anchor text := '(''plan_freeze_rows'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''what_if_scenarios''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the plan_freeze_rows anchor was not found'; END IF;
    def := replace(def, anchor, anchor || ', (''what_if_adjustments'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''what_if_scenarios'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
    EXECUTE def;
  END IF;
END $$;
DO $$
DECLARE r record; def text; marker text := '''plan_freeze_rows'', ''plan_freezes'','; hit int := 0;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position(marker IN def) > 0 THEN
      hit := hit + 1;
      IF position('what_if_scenarios' IN def) = 0 THEN
        EXECUTE regexp_replace(def, marker, '''what_if_adjustments'', ''what_if_scenarios'', ' || marker);
      END IF;
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: the plan_freeze_rows entry was not found'; END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.what_if_scenarios, public.what_if_adjustments TO pmis_definer;
GRANT SELECT, DELETE ON public.what_if_scenarios, public.what_if_adjustments TO pmis_reset_owner;
GRANT SELECT ON public.plan_freezes, public.plan_freeze_rows, public.baseline_entries, public.baseline_versions, public.sites, public.stage_definitions, public.task_definitions,
  public.task_instances, public.users, public.regions, public.settings TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['what_if_enabled()', 'what_if_scope(boolean)', 'what_if_adjust_errors(jsonb)', 'what_if_run(uuid,jsonb,integer)', 'what_if_scenarios_json()', 'what_if_scenario_get(uuid)',
                           'what_if_scenario_save(uuid,text,text,uuid,integer,jsonb,integer)', 'what_if_scenario_hide(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.what_if_run(uuid, jsonb, integer), public.what_if_scenarios_json(), public.what_if_scenario_get(uuid),
      public.what_if_scenario_save(uuid, text, text, uuid, integer, jsonb, integer), public.what_if_scenario_hide(uuid) TO pmis_app;
    REVOKE ALL ON FUNCTION public.what_if_enabled(), public.what_if_scope(boolean), public.what_if_adjust_errors(jsonb) FROM sham_app, pmis_app;
    REVOKE ALL ON public.what_if_scenarios, public.what_if_adjustments FROM sham_app, pmis_app;
  END IF;
END $$;
