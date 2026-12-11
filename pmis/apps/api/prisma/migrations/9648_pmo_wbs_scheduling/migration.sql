-- 9648_pmo_wbs_scheduling: PMO-06, the hierarchical WBS with what-if and resource-levelled scheduling.
-- Mirror: db/sql/9648_pmo_wbs_scheduling.sql (kept byte-identical).
--
-- WHAT. A work breakdown structure per site: work packages in a tree (levels, dependencies, durations in working days on the default work calendar,
-- effort, skill, an optional milestone link), the critical path against the approved baseline version in force, a schedule simulation with the same
-- three adjustment kinds as the what-if engine (#1933) at WBS granularity, and a resource-levelled preview against the capacity plan (0666).
--   Nodes keep their finish derived from start plus duration in working days; a started node keeps its actual start and only its remaining duration
--   can shrink; a done node never moves. An FS successor starts on its predecessor's finish day (its planned_start does not floor the dependency-driven early start). The plan is read, never written, by a run: a simulation stores one journal row only.
-- WHO. Switch: ui.features pmo_wbs (this migration, default off); while off every function below answers not_found. A read needs view on the
-- dashboard module and is limited to the caller's regions. Saving and hiding need the existing overrides.reassign grant. No new permission key.
-- Hide, never delete. Every save and hide is one audit row. The PMO type is a setting owned by PMO-13; nothing here reads or gates on it.
-- NEW OBJECTS (listed for the PR body): tables pmo_wbs_nodes, pmo_wbs_dependencies, pmo_schedule_runs (RLS on, forced; SELECT only; no grant to the
-- application role; written only by the definer functions); functions pmo_wbs_enabled, pmo_wbs_settings, pmo_wbs_scope, pmo_wbs_baseline,
-- pmo_wbs_adjust_errors, pmo_wbs_nodes_json, pmo_wbs_node_save, pmo_wbs_node_hide, pmo_wbs_dependency_save, pmo_wbs_dependency_hide,
-- pmo_wbs_cpm_calc, pmo_wbs_cpm, pmo_wbs_simulate, pmo_wbs_level_preview. Data reset: all three tables go with the plan freezes (sites part).
-- MIGRATION NUMBER. Renumbered 9648 -> 9648 on 2026-12-11 (verified free live against main, highest 9611, and open PRs): 9648 is kept by PMO-07 (#3872, first in merge order) and 9612 by PMO-02 (#3863).

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE public.pmo_wbs_nodes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES public.sites(id),
  parent_id uuid REFERENCES public.pmo_wbs_nodes(id),
  code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$'),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  name_ar text CHECK (name_ar IS NULL OR char_length(name_ar) <= 120),
  milestone_code text CHECK (milestone_code IS NULL OR char_length(btrim(milestone_code)) BETWEEN 1 AND 60),
  planned_start date,
  planned_finish date,
  duration_days integer NOT NULL CHECK (duration_days BETWEEN 1 AND 3650),
  effort_days integer NOT NULL DEFAULT 0 CHECK (effort_days BETWEEN 0 AND 36500),
  skill_code text,
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'active', 'done', 'on_hold')),
  actual_start date,
  actual_finish date,
  version integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE UNIQUE INDEX pmo_wbs_nodes_code_live_idx ON public.pmo_wbs_nodes (site_id, code) WHERE removed_at IS NULL;
CREATE TABLE public.pmo_wbs_dependencies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  from_node_id uuid NOT NULL REFERENCES public.pmo_wbs_nodes(id),
  to_node_id uuid NOT NULL REFERENCES public.pmo_wbs_nodes(id),
  kind text NOT NULL CHECK (kind IN ('FS', 'SS', 'FF', 'SF')),
  lag_days integer NOT NULL DEFAULT 0 CHECK (lag_days BETWEEN -365 AND 365),
  version integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  CHECK (from_node_id <> to_node_id)
);
CREATE UNIQUE INDEX pmo_wbs_dependencies_live_idx ON public.pmo_wbs_dependencies (from_node_id, to_node_id, kind) WHERE removed_at IS NULL;
CREATE TABLE public.pmo_schedule_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES public.sites(id),
  baseline_version_id uuid REFERENCES public.baseline_versions(id),
  scenario_id uuid,
  kind text NOT NULL DEFAULT 'simulate' CHECK (kind = 'simulate'),
  adjustments jsonb NOT NULL DEFAULT '[]'::jsonb,
  result jsonb,
  created_by uuid NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.pmo_wbs_nodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_wbs_nodes FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_wbs_nodes FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.pmo_wbs_nodes FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
ALTER TABLE public.pmo_wbs_dependencies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_wbs_dependencies FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_wbs_dependencies FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.pmo_wbs_dependencies FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
ALTER TABLE public.pmo_schedule_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_schedule_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_schedule_runs FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.pmo_schedule_runs FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

-- The switch. Internal helper: not_found when the feature is off.
CREATE OR REPLACE FUNCTION public.pmo_wbs_enabled() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT (s.value #>> ARRAY['sections', 'pmo_wbs', 'enabled'])::boolean FROM public.settings s WHERE s.key = 'ui.features'), false)
$$;

-- The section of ui.features as stored, over the defaults (a damaged value reads as the defaults).
CREATE OR REPLACE FUNCTION public.pmo_wbs_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"enabled": false, "levelling_enabled": true, "near_days": 5, "max_moves": 20, "horizon_weeks": 12}'::jsonb;
BEGIN
  SELECT (s.value #> ARRAY['sections', 'pmo_wbs']) INTO v FROM public.settings s WHERE s.key = 'ui.features';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || v;
END $$;

-- Regions of the caller. p_write: the reassign grant (NULL = every region); a read: view on the dashboard module (NULL = every region).
CREATE OR REPLACE FUNCTION public.pmo_wbs_scope(p_write boolean) RETURNS int[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); regs int[];
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.pmo_wbs_enabled() THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_write THEN
    regs := public.wf_actor_regions('overrides.reassign', 'administer');
    IF regs IS NOT NULL AND cardinality(regs) = 0 THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a lead (the reassign grant) or a System Admin saves a WBS node.')); END IF;
    RETURN regs;
  END IF;
  regs := public.wf_actor_regions('dashboard', 'view');
  IF regs IS NOT NULL AND cardinality(regs) = 0 THEN PERFORM public.wf_err('action_forbidden'); END IF;
  RETURN regs;
END $$;

-- The baseline version in force: the named one, or the latest approved one. NULL when there is no approved version yet.
CREATE OR REPLACE FUNCTION public.pmo_wbs_baseline(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v public.baseline_versions%ROWTYPE;
BEGIN
  IF p_id IS NOT NULL THEN
    SELECT * INTO v FROM public.baseline_versions WHERE id = p_id;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  ELSE
    SELECT * INTO v FROM public.baseline_versions WHERE status = 'approved' ORDER BY version DESC LIMIT 1;
    IF NOT FOUND THEN RETURN NULL; END IF;
  END IF;
  RETURN jsonb_build_object('id', v.id, 'version', v.version, 'label', v.label, 'status', v.status);
END $$;

-- Validation of the adjustment list: an array of at most 20 objects of the three kinds with their own keys and ranges. Returns the error items (empty array = valid).
CREATE OR REPLACE FUNCTION public.pmo_wbs_adjust_errors(p_adjust jsonb) RETURNS jsonb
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
    allowed := CASE k WHEN 'supply_delay' THEN ARRAY['kind', 'days', 'from_node', 'note']
                      WHEN 'shift' THEN ARRAY['kind', 'node_id', 'days', 'note']
                      WHEN 'extra_crew' THEN ARRAY['kind', 'crews_pct', 'skill_code', 'note'] ELSE NULL END;
    IF allowed IS NULL THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/adjustments/' || (i - 1) || '/kind', 'code', 'invalid', 'message', 'supply_delay, shift or extra_crew.')); CONTINUE; END IF;
    FOR kk IN SELECT jsonb_object_keys(a) LOOP
      IF NOT kk = ANY (allowed) THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/adjustments/' || (i - 1) || '/' || kk, 'code', 'unknown_key', 'message', 'Unknown key.')); END IF;
    END LOOP;
    IF a ? 'note' AND (jsonb_typeof(a -> 'note') <> 'string' OR char_length(a ->> 'note') > 200) THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/adjustments/' || (i - 1) || '/note', 'code', 'invalid', 'message', 'At most 200 characters.')); END IF;
    IF k IN ('supply_delay', 'shift') THEN
      IF NOT a ? 'days' OR jsonb_typeof(a -> 'days') <> 'number' OR (a ->> 'days') !~ '^-?[0-9]{1,3}$'
         OR (a ->> 'days')::int NOT BETWEEN (CASE k WHEN 'shift' THEN -365 ELSE 1 END) AND 365 OR (k = 'shift' AND (a ->> 'days')::int = 0) THEN
        errs := errs || jsonb_build_array(jsonb_build_object('path', '/adjustments/' || (i - 1) || '/days', 'code', 'out_of_range', 'message', CASE k WHEN 'shift' THEN 'A whole number of days, -365 to 365, not 0.' ELSE 'A whole number of days, 1 to 365.' END));
      END IF;
    END IF;
    IF k = 'supply_delay' AND a ? 'from_node' AND (jsonb_typeof(a -> 'from_node') <> 'string' OR char_length(btrim(a ->> 'from_node')) NOT BETWEEN 1 AND 40) THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/adjustments/' || (i - 1) || '/from_node', 'code', 'invalid', 'message', 'A node code.'));
    END IF;
    IF k = 'shift' THEN
      IF NOT a ? 'node_id' OR jsonb_typeof(a -> 'node_id') <> 'string' OR (a ->> 'node_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        errs := errs || jsonb_build_array(jsonb_build_object('path', '/adjustments/' || (i - 1) || '/node_id', 'code', 'required', 'message', 'A shift names its node.'));
      END IF;
    END IF;
    IF k = 'extra_crew' AND (NOT a ? 'crews_pct' OR jsonb_typeof(a -> 'crews_pct') <> 'number' OR (a ->> 'crews_pct') !~ '^[0-9]{1,3}$' OR (a ->> 'crews_pct')::int NOT BETWEEN 1 AND 100) THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/adjustments/' || (i - 1) || '/crews_pct', 'code', 'out_of_range', 'message', 'A whole percentage of extra crew capacity, 1 to 100.'));
    END IF;
    IF k = 'extra_crew' AND a ? 'skill_code' AND (jsonb_typeof(a -> 'skill_code') <> 'string' OR char_length(btrim(a ->> 'skill_code')) NOT BETWEEN 1 AND 30) THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/adjustments/' || (i - 1) || '/skill_code', 'code', 'invalid', 'message', 'A skill code.'));
    END IF;
  END LOOP;
  RETURN errs;
END $$;

-- The WBS tree of one site: the live nodes with their level and the baseline date of the milestone they name, the live dependencies, the baseline in force.
CREATE OR REPLACE FUNCTION public.pmo_wbs_nodes_json(p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[]; s public.sites%ROWTYPE; base jsonb; wr int[]; can boolean := true; lv jsonb; dp jsonb;
BEGIN
  regs := public.pmo_wbs_scope(false);
  SELECT * INTO s FROM public.sites WHERE id = p_site AND is_active AND overall_status IS DISTINCT FROM 'cancelled';
  IF NOT FOUND OR (regs IS NOT NULL AND NOT (s.region_id = ANY (regs))) THEN PERFORM public.wf_err('not_found'); END IF;
  base := public.pmo_wbs_baseline(NULL);
  BEGIN
    wr := public.pmo_wbs_scope(true);
  EXCEPTION WHEN OTHERS THEN can := false;
  END;
  WITH RECURSIVE t AS (
    SELECT n.*, 1 AS lvl FROM public.pmo_wbs_nodes n WHERE n.site_id = p_site AND n.removed_at IS NULL AND n.parent_id IS NULL
    UNION ALL
    SELECT n.*, t.lvl + 1 FROM public.pmo_wbs_nodes n JOIN t ON n.parent_id = t.id WHERE n.site_id = p_site AND n.removed_at IS NULL
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'parent_id', t.parent_id, 'level', t.lvl, 'code', t.code, 'name', t.name, 'name_ar', t.name_ar,
           'milestone_code', t.milestone_code,
           'baseline_date', (SELECT be.baseline_date FROM public.baseline_entries be WHERE be.version_id = (base ->> 'id')::uuid AND be.site_id = p_site AND be.milestone_code = t.milestone_code),
           'planned_start', t.planned_start, 'planned_finish', t.planned_finish, 'duration_days', t.duration_days, 'effort_days', t.effort_days,
           'skill_code', t.skill_code, 'status', t.status, 'actual_start', t.actual_start, 'actual_finish', t.actual_finish, 'version', t.version)
           ORDER BY t.lvl, t.code), '[]'::jsonb)
    INTO lv FROM t;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'from_node_id', d.from_node_id, 'to_node_id', d.to_node_id, 'kind', d.kind, 'lag_days', d.lag_days, 'version', d.version)
           ORDER BY d.kind, d.from_node_id, d.to_node_id), '[]'::jsonb)
    INTO dp FROM public.pmo_wbs_dependencies d
   WHERE d.removed_at IS NULL AND d.from_node_id IN (SELECT id FROM public.pmo_wbs_nodes WHERE site_id = p_site AND removed_at IS NULL)
     AND d.to_node_id IN (SELECT id FROM public.pmo_wbs_nodes WHERE site_id = p_site AND removed_at IS NULL);
  RETURN jsonb_build_object('site_id', s.id, 'site_code', s.site_code, 'region_id', s.region_id, 'baseline_version', base, 'nodes', lv, 'dependencies', dp, 'can_write', can);
END $$;

-- Create (p_id NULL) or update a WBS node. p_version is the version the caller read (required on update; a mismatch is precondition_failed).
-- The finish is derived from the start plus the duration in working days on the default work calendar.
CREATE OR REPLACE FUNCTION public.pmo_wbs_node_save(p_site uuid, p_id uuid, p_parent uuid, p_code text, p_name text, p_name_ar text, p_milestone text,
  p_start date, p_duration integer, p_effort integer, p_skill text, p_status text, p_actual_start date, p_actual_finish date, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor uuid := public.app_actor(); regs int[]; s public.sites%ROWTYPE; errs jsonb := '[]'::jsonb;
  cur public.pmo_wbs_nodes%ROWTYPE; par public.pmo_wbs_nodes%ROWTYPE; lvl int := 1; fin date; nid uuid; ver int;
  cd text := btrim(coalesce(p_code, '')); nm text := btrim(coalesce(p_name, '')); ms text := nullif(btrim(coalesce(p_milestone, '')), '');
  sk text := nullif(btrim(coalesce(p_skill, '')), ''); nar text := nullif(btrim(coalesce(p_name_ar, '')), '');
  st text := coalesce(p_status, 'planned'); dur int := coalesce(p_duration, 0); eff int := coalesce(p_effort, 0);
  up uuid := p_parent; steps int := 0;
BEGIN
  regs := public.pmo_wbs_scope(true);
  SELECT * INTO s FROM public.sites WHERE id = p_site AND is_active AND overall_status IS DISTINCT FROM 'cancelled';
  IF NOT FOUND OR (regs IS NOT NULL AND NOT (s.region_id = ANY (regs))) THEN PERFORM public.wf_err('not_found'); END IF;
  IF cd !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$' THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/code', 'code', 'invalid', 'message', 'A code of 1 to 40 letters, digits, dots, dashes and underscores, starting with a letter or digit.')); END IF;
  IF char_length(nm) NOT BETWEEN 1 AND 120 THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/name', 'code', 'invalid', 'message', 'A name of 1 to 120 characters.')); END IF;
  IF nar IS NOT NULL AND char_length(nar) > 120 THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/name_ar', 'code', 'too_long', 'message', 'At most 120 characters.')); END IF;
  IF ms IS NOT NULL AND char_length(ms) > 60 THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/milestone_code', 'code', 'too_long', 'message', 'At most 60 characters.')); END IF;
  IF dur NOT BETWEEN 1 AND 3650 THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/duration_days', 'code', 'out_of_range', 'message', 'A duration of 1 to 3650 working days.')); END IF;
  IF eff NOT BETWEEN 0 AND 36500 THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/effort_days', 'code', 'out_of_range', 'message', 'An effort of 0 to 36500 person-days.')); END IF;
  IF sk IS NOT NULL AND char_length(sk) > 30 THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/skill_code', 'code', 'too_long', 'message', 'At most 30 characters.')); END IF;
  IF st NOT IN ('planned', 'active', 'done', 'on_hold') THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/status', 'code', 'invalid', 'message', 'planned, active, done or on_hold.')); END IF;
  IF st = 'done' AND p_actual_finish IS NULL THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/actual_finish', 'code', 'required', 'message', 'A done node has an actual finish.')); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  IF p_parent IS NOT NULL THEN
    SELECT * INTO par FROM public.pmo_wbs_nodes WHERE id = p_parent AND removed_at IS NULL;
    IF NOT FOUND OR par.site_id <> p_site THEN PERFORM public.wf_err('not_found'); END IF;
    -- Walk up from the parent: the new parent must not be the node itself or one of its descendants, and the depth must stay at 7.
    lvl := 2;
    WHILE up IS NOT NULL LOOP
      IF p_id IS NOT NULL AND up = p_id THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/parent_id', 'invalid', 'A node cannot sit under itself or one of its descendants.')));
      END IF;
      SELECT parent_id INTO up FROM public.pmo_wbs_nodes WHERE id = up AND removed_at IS NULL;
      steps := steps + 1; lvl := lvl + 1;
      IF steps > 7 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/parent_id', 'too_deep', 'A WBS tree is at most 7 levels.'))); END IF;
    END LOOP;
    lvl := lvl - 1;
    IF lvl > 7 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/parent_id', 'too_deep', 'A WBS tree is at most 7 levels.'))); END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.pmo_wbs_nodes WHERE site_id = p_site AND code = cd AND removed_at IS NULL AND (p_id IS NULL OR id <> p_id)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/code', 'duplicate', 'This site already has a node with this code.')));
  END IF;
  IF p_id IS NULL THEN
    IF (SELECT count(*) FROM public.pmo_wbs_nodes WHERE site_id = p_site AND removed_at IS NULL) >= 500 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/code', 'too_many', 'A site holds at most 500 live nodes.')));
    END IF;
  END IF;
  fin := CASE WHEN p_start IS NULL THEN NULL ELSE public.cal_add_workdays(p_start, dur - 1, public.cal_default()) END;
  IF p_id IS NULL THEN
    INSERT INTO public.pmo_wbs_nodes (site_id, parent_id, code, name, name_ar, milestone_code, planned_start, planned_finish, duration_days, effort_days,
             skill_code, status, actual_start, actual_finish, created_by, updated_by)
      VALUES (p_site, p_parent, cd, nm, nar, ms, p_start, fin, dur, eff, sk, st, p_actual_start, p_actual_finish, actor, actor)
      RETURNING id, version INTO nid, ver;
    PERFORM public.log_audit_write('pmo_wbs_node_create', 'pmo_wbs_node', nid::text, NULL,
      jsonb_build_object('site_id', p_site, 'code', cd, 'name', nm, 'duration_days', dur), NULL, NULL, NULL);
  ELSE
    SELECT * INTO cur FROM public.pmo_wbs_nodes WHERE id = p_id AND removed_at IS NULL FOR UPDATE;
    IF NOT FOUND OR cur.site_id <> p_site THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NULL OR p_version <> cur.version THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The node changed since it was read.')); END IF;
    UPDATE public.pmo_wbs_nodes SET parent_id = p_parent, code = cd, name = nm, name_ar = nar, milestone_code = ms, planned_start = p_start,
           planned_finish = fin, duration_days = dur, effort_days = eff, skill_code = sk, status = st, actual_start = p_actual_start,
           actual_finish = p_actual_finish, version = version + 1, updated_by = actor, updated_at = now() WHERE id = p_id RETURNING id, version INTO nid, ver;
    PERFORM public.log_audit_write('pmo_wbs_node_update', 'pmo_wbs_node', nid::text,
      jsonb_build_object('code', cur.code, 'name', cur.name, 'duration_days', cur.duration_days, 'version', cur.version),
      jsonb_build_object('code', cd, 'name', nm, 'duration_days', dur, 'version', ver), NULL, NULL, NULL);
  END IF;
  RETURN jsonb_build_object('id', nid, 'version', ver, 'level', lvl);
END $$;

-- Hide a node, never delete it. Refused while it has live children or live dependencies.
CREATE OR REPLACE FUNCTION public.pmo_wbs_node_hide(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[]; n public.pmo_wbs_nodes%ROWTYPE;
BEGIN
  regs := public.pmo_wbs_scope(true);
  SELECT * INTO n FROM public.pmo_wbs_nodes WHERE id = p_id AND removed_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF regs IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.sites WHERE id = n.site_id AND region_id = ANY (regs)) THEN PERFORM public.wf_err('not_found'); END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.pmo_wbs_nodes WHERE parent_id = p_id AND removed_at IS NULL) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A node with live children cannot be hidden.'));
  END IF;
  IF EXISTS (SELECT 1 FROM public.pmo_wbs_dependencies WHERE removed_at IS NULL AND (from_node_id = p_id OR to_node_id = p_id)) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A node with live dependencies cannot be hidden.'));
  END IF;
  UPDATE public.pmo_wbs_nodes SET removed_at = now(), updated_at = now() WHERE id = p_id;
  PERFORM public.log_audit_write('pmo_wbs_node_hide', 'pmo_wbs_node', p_id::text, jsonb_build_object('code', n.code, 'name', n.name), NULL, NULL, NULL, NULL);
END $$;

-- Save a dependency (the same from, to and kind updates the lag). A dependency that closes a cycle is refused.
CREATE OR REPLACE FUNCTION public.pmo_wbs_dependency_save(p_site uuid, p_from uuid, p_to uuid, p_kind text, p_lag integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  actor uuid := public.app_actor(); regs int[]; s public.sites%ROWTYPE; errs jsonb := '[]'::jsonb;
  fn public.pmo_wbs_nodes%ROWTYPE; tn public.pmo_wbs_nodes%ROWTYPE; cur public.pmo_wbs_dependencies%ROWTYPE;
  k text := coalesce(p_kind, 'FS'); lg int := coalesce(p_lag, 0); did uuid; ver int;
BEGIN
  regs := public.pmo_wbs_scope(true);
  SELECT * INTO s FROM public.sites WHERE id = p_site AND is_active AND overall_status IS DISTINCT FROM 'cancelled';
  IF NOT FOUND OR (regs IS NOT NULL AND NOT (s.region_id = ANY (regs))) THEN PERFORM public.wf_err('not_found'); END IF;
  IF k NOT IN ('FS', 'SS', 'FF', 'SF') THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/kind', 'code', 'invalid', 'message', 'FS, SS, FF or SF.')); END IF;
  IF lg NOT BETWEEN -365 AND 365 THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/lag_days', 'code', 'out_of_range', 'message', 'A lag of -365 to 365 working days.')); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  SELECT * INTO fn FROM public.pmo_wbs_nodes WHERE id = p_from AND removed_at IS NULL;
  SELECT * INTO tn FROM public.pmo_wbs_nodes WHERE id = p_to AND removed_at IS NULL;
  IF fn.id IS NULL OR tn.id IS NULL OR fn.site_id <> p_site OR tn.site_id <> p_site THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_from = p_to THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/to_node_id', 'invalid', 'A node cannot depend on itself.'))); END IF;
  IF EXISTS (WITH RECURSIVE reach(x) AS (SELECT p_to UNION ALL SELECT d.to_node_id FROM public.pmo_wbs_dependencies d JOIN reach r ON d.from_node_id = r.x WHERE d.removed_at IS NULL)
             SELECT 1 FROM reach WHERE x = p_from) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/to_node_id', 'cycle', 'This dependency would close a cycle.')));
  END IF;
  SELECT * INTO cur FROM public.pmo_wbs_dependencies WHERE from_node_id = p_from AND to_node_id = p_to AND kind = k AND removed_at IS NULL FOR UPDATE;
  IF FOUND THEN
    UPDATE public.pmo_wbs_dependencies SET lag_days = lg, version = version + 1, updated_by = actor, updated_at = now() WHERE id = cur.id RETURNING id, version INTO did, ver;
    PERFORM public.log_audit_write('pmo_wbs_dependency_update', 'pmo_wbs_dependency', did::text,
      jsonb_build_object('from', fn.code, 'to', tn.code, 'kind', k, 'lag_days', cur.lag_days),
      jsonb_build_object('from', fn.code, 'to', tn.code, 'kind', k, 'lag_days', lg), NULL, NULL, NULL);
  ELSE
    INSERT INTO public.pmo_wbs_dependencies (from_node_id, to_node_id, kind, lag_days, created_by, updated_by)
      VALUES (p_from, p_to, k, lg, actor, actor) RETURNING id, version INTO did, ver;
    PERFORM public.log_audit_write('pmo_wbs_dependency_create', 'pmo_wbs_dependency', did::text, NULL,
      jsonb_build_object('from', fn.code, 'to', tn.code, 'kind', k, 'lag_days', lg), NULL, NULL, NULL);
  END IF;
  RETURN jsonb_build_object('id', did, 'version', ver);
END $$;

-- Hide a dependency, never delete it.
CREATE OR REPLACE FUNCTION public.pmo_wbs_dependency_hide(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[]; d public.pmo_wbs_dependencies%ROWTYPE; fn public.pmo_wbs_nodes%ROWTYPE;
BEGIN
  regs := public.pmo_wbs_scope(true);
  SELECT * INTO d FROM public.pmo_wbs_dependencies WHERE id = p_id AND removed_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO fn FROM public.pmo_wbs_nodes WHERE id = d.from_node_id;
  IF regs IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.sites WHERE id = fn.site_id AND region_id = ANY (regs)) THEN PERFORM public.wf_err('not_found'); END IF;
  END IF;
  UPDATE public.pmo_wbs_dependencies SET removed_at = now(), updated_at = now() WHERE id = p_id;
  PERFORM public.log_audit_write('pmo_wbs_dependency_hide', 'pmo_wbs_dependency', p_id::text,
    jsonb_build_object('from_node_id', d.from_node_id, 'to_node_id', d.to_node_id, 'kind', d.kind), NULL, NULL, NULL, NULL);
END $$;

-- The critical path of one site's WBS: forward and backward pass over the live nodes and dependencies, in working days on the default work calendar,
-- against the named baseline version (or the approved one in force). p_adjust re-runs the forward pass with the adjustments applied; a shift on a node
-- whose start is dominated by a predecessor has no effect, a started node keeps its actual start, a done node never moves.
CREATE OR REPLACE FUNCTION public.pmo_wbs_cpm_calc(p_site uuid, p_baseline uuid, p_adjust jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  regs int[]; s public.sites%ROWTYPE; base jsonb; cal uuid; today date := public.cal_today();
  near int := 5; errs jsonb; fin date; base_fin date; var_days int; crit jsonb; nodes jsonb;
  changed boolean; it int; n int; a jsonb; k text; d int; pct numeric; fn_code text; f_es date;
BEGIN
  regs := public.pmo_wbs_scope(false);
  SELECT * INTO s FROM public.sites WHERE id = p_site AND is_active AND overall_status IS DISTINCT FROM 'cancelled';
  IF NOT FOUND OR (regs IS NOT NULL AND NOT (s.region_id = ANY (regs))) THEN PERFORM public.wf_err('not_found'); END IF;
  base := public.pmo_wbs_baseline(p_baseline);
  cal := public.cal_default();
  near := coalesce(((public.pmo_wbs_settings() ->> 'near_days')::int), 5);
  IF p_adjust IS NOT NULL THEN
    errs := public.pmo_wbs_adjust_errors(p_adjust);
    IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  END IF;

  DROP TABLE IF EXISTS _wbs;
  CREATE TEMP TABLE _wbs ON COMMIT DROP AS
    WITH RECURSIVE t AS (
      SELECT n.*, 1 AS lvl FROM public.pmo_wbs_nodes n WHERE n.site_id = p_site AND n.removed_at IS NULL AND n.parent_id IS NULL
      UNION ALL
      SELECT n.*, t.lvl + 1 FROM public.pmo_wbs_nodes n JOIN t ON n.parent_id = t.id WHERE n.site_id = p_site AND n.removed_at IS NULL
    )
    SELECT t.id, t.parent_id, t.lvl, t.code, t.name, t.milestone_code,
           (SELECT be.baseline_date FROM public.baseline_entries be WHERE be.version_id = (base ->> 'id')::uuid AND be.site_id = p_site AND be.milestone_code = t.milestone_code) AS baseline_date,
           CASE WHEN t.status = 'done' THEN coalesce(t.actual_start, t.planned_start, today)
                WHEN t.actual_start IS NOT NULL THEN t.actual_start
                ELSE coalesce(t.planned_start, today) END AS es,
           CASE WHEN t.status = 'done' THEN coalesce(t.actual_finish, public.cal_add_workdays(coalesce(t.actual_start, t.planned_start, today), t.duration_days - 1, cal))
                ELSE public.cal_add_workdays(CASE WHEN t.actual_start IS NOT NULL THEN t.actual_start ELSE coalesce(t.planned_start, today) END, t.duration_days - 1, cal) END AS ef,
           NULL::date AS ls, NULL::date AS lf, NULL::integer AS float_days, NULL::text AS state,
           t.duration_days, t.duration_days AS dur_eff, t.effort_days, t.skill_code, t.status,
           (t.status = 'done') AS done, (t.status <> 'done' AND t.actual_start IS NOT NULL) AS started,
           t.planned_start, t.actual_start, t.actual_finish,
           CASE WHEN t.status <> 'done' AND t.actual_start IS NOT NULL THEN t.actual_start ELSE NULL END AS floor_es
      FROM t;
  DROP TABLE IF EXISTS _wbe;
  CREATE TEMP TABLE _wbe ON COMMIT DROP AS
    SELECT d.from_node_id, d.to_node_id, d.kind, d.lag_days FROM public.pmo_wbs_dependencies d
     WHERE d.removed_at IS NULL AND d.from_node_id IN (SELECT id FROM _wbs) AND d.to_node_id IN (SELECT id FROM _wbs);
  -- Done nodes are fixed anchors for both passes.
  UPDATE _wbs SET ls = es, lf = ef WHERE done;

  -- Forward pass, twice: once plain, once with the adjustments as floors and effective durations.
  FOR pass_no IN 1..2 LOOP
    IF pass_no = 2 AND p_adjust IS NOT NULL AND jsonb_array_length(p_adjust) > 0 THEN
      FOR a IN SELECT value FROM jsonb_array_elements(p_adjust) LOOP
        k := a ->> 'kind';
        IF k = 'supply_delay' THEN
          d := (a ->> 'days')::int; fn_code := nullif(btrim(coalesce(a ->> 'from_node', '')), '');
          IF fn_code IS NULL THEN
            UPDATE _wbs SET floor_es = public.cal_add_workdays(es, d, cal) WHERE NOT done AND NOT started;
          ELSE
            SELECT es INTO f_es FROM _wbs WHERE code = fn_code;
            IF f_es IS NOT NULL THEN
              UPDATE _wbs SET floor_es = public.cal_add_workdays(es, d, cal) WHERE NOT done AND NOT started AND es >= f_es;
            END IF;
          END IF;
        ELSIF k = 'shift' THEN
          d := (a ->> 'days')::int;
          UPDATE _wbs SET floor_es = public.cal_add_workdays(es, d, cal) WHERE id = (a ->> 'node_id')::uuid AND NOT done AND NOT started;
        ELSE
          pct := (a ->> 'crews_pct')::numeric;
          UPDATE _wbs w SET dur_eff = CASE
              WHEN w.started THEN greatest(1, public.cal_networkdays(w.es, today, cal) + ceil(public.cal_workdays_between(today, w.ef, cal)::numeric / (1 + pct / 100.0))::int)
              ELSE greatest(1, public.cal_networkdays(w.es, public.cal_add_workdays(today, ceil(public.cal_workdays_between(today, w.ef, cal)::numeric / (1 + pct / 100.0))::int, cal), cal))
            END
           WHERE NOT w.done AND w.ef > today AND ((a ->> 'skill_code') IS NULL OR w.skill_code = (a ->> 'skill_code'));
        END IF;
      END LOOP;
    END IF;
    changed := true; it := 0;
    WHILE changed AND it < 500 LOOP
      it := it + 1; changed := false;
      WITH c AS (
        SELECT w.id,
          CASE WHEN w.done OR w.started THEN w.es
          -- A node with incoming dependencies starts on its dependency-driven day: an FS successor starts on the
          -- predecessor's finish day, so planned_start (the day after the predecessor finishes in the usual plan)
          -- must not floor the early start, or the finish lands one working day late. planned_start stays the
          -- floor only for nodes with no incoming dependency; the adjustment floor (floor_es) still applies.
          WHEN EXISTS (SELECT 1 FROM _wbe e WHERE e.to_node_id = w.id) THEN greatest(w.floor_es,
            (SELECT max(CASE e.kind
              WHEN 'FS' THEN public.cal_add_workdays(p.ef, e.lag_days, cal)
              WHEN 'SS' THEN public.cal_add_workdays(p.es, e.lag_days, cal)
              WHEN 'FF' THEN public.cal_add_workdays(public.cal_add_workdays(p.ef, e.lag_days, cal), -(w.dur_eff - 1), cal)
              WHEN 'SF' THEN public.cal_add_workdays(public.cal_add_workdays(p.es, e.lag_days, cal), -(w.dur_eff - 1), cal)
              END)
             FROM _wbe e JOIN _wbs p ON p.id = e.from_node_id WHERE e.to_node_id = w.id))
          ELSE greatest(coalesce(w.planned_start, today), w.floor_es)
          END AS nes
        FROM _wbs w
      )
      UPDATE _wbs w SET es = c.nes, ef = public.cal_add_workdays(c.nes, w.dur_eff - 1, cal)
        FROM c WHERE c.id = w.id AND c.nes IS DISTINCT FROM w.es;
      GET DIAGNOSTICS n = ROW_COUNT;
      changed := (n > 0);
    END LOOP;
  END LOOP;

  -- Backward pass: the finish is the latest early finish; done nodes stay fixed.
  SELECT max(ef) INTO fin FROM _wbs;
  UPDATE _wbs SET lf = fin, ls = public.cal_add_workdays(fin, -(dur_eff - 1), cal) WHERE NOT done;
  changed := true; it := 0;
  WHILE changed AND it < 500 LOOP
    it := it + 1; changed := false;
    WITH c AS (
      SELECT w.id,
        least(w.ls, public.cal_add_workdays(w.lf, -(w.dur_eff - 1), cal),
          (SELECT min(CASE e.kind
            WHEN 'SS' THEN public.cal_add_workdays(succ.ls, -e.lag_days, cal)
            WHEN 'SF' THEN public.cal_add_workdays(succ.lf, -e.lag_days, cal)
            END) FROM _wbe e JOIN _wbs succ ON succ.id = e.to_node_id WHERE e.from_node_id = w.id AND e.kind IN ('SS', 'SF'))) AS nls,
        least(w.lf,
          (SELECT min(CASE e.kind
            WHEN 'FS' THEN public.cal_add_workdays(succ.ls, -e.lag_days, cal)
            WHEN 'FF' THEN public.cal_add_workdays(succ.lf, -e.lag_days, cal)
            END) FROM _wbe e JOIN _wbs succ ON succ.id = e.to_node_id WHERE e.from_node_id = w.id AND e.kind IN ('FS', 'FF'))) AS nlf
      FROM _wbs w WHERE NOT w.done
    )
    UPDATE _wbs w SET ls = c.nls, lf = least(c.nlf, public.cal_add_workdays(c.nls, w.dur_eff - 1, cal))
      FROM c WHERE c.id = w.id AND (c.nls IS DISTINCT FROM w.ls OR least(c.nlf, public.cal_add_workdays(c.nls, w.dur_eff - 1, cal)) IS DISTINCT FROM w.lf);
    GET DIAGNOSTICS n = ROW_COUNT;
    changed := (n > 0);
  END LOOP;
  UPDATE _wbs SET float_days = public.cal_workdays_between(ef, lf),
    state = CASE WHEN public.cal_workdays_between(ef, lf) <= 0 THEN 'critical'
                 WHEN public.cal_workdays_between(ef, lf) <= near THEN 'near' ELSE 'ok' END
    WHERE NOT done;
  UPDATE _wbs SET float_days = NULL, state = 'done' WHERE done;

  SELECT max(be.baseline_date) INTO base_fin FROM public.baseline_entries be
   WHERE base IS NOT NULL AND be.version_id = (base ->> 'id')::uuid AND be.site_id = p_site;
  var_days := CASE WHEN fin IS NULL OR base_fin IS NULL THEN NULL ELSE fin - base_fin END;
  SELECT coalesce(jsonb_agg(code ORDER BY es, ef, code), '[]'::jsonb) INTO crit FROM _wbs WHERE state = 'critical';
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'code', code, 'level', lvl, 'status', status, 'done', done, 'es', es, 'ef', ef,
           'ls', ls, 'lf', lf, 'float_days', float_days, 'state', state, 'baseline_date', baseline_date, 'duration_days', dur_eff,
           'effort_days', effort_days, 'skill_code', skill_code) ORDER BY lvl, es, code), '[]'::jsonb)
    INTO nodes FROM _wbs;
  RETURN jsonb_build_object('as_of', today, 'finish', fin, 'baseline_finish', base_fin, 'variance_days', var_days,
    'baseline_version', base, 'nodes', nodes, 'critical_path', crit);
END $$;

-- The critical path of one site's WBS, without adjustments.
CREATE OR REPLACE FUNCTION public.pmo_wbs_cpm(p_site uuid, p_baseline uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN public.pmo_wbs_cpm_calc(p_site, p_baseline, NULL);
END $$;

-- Simulate the WBS schedule with adjustments (computes, never stores the plan). The run itself is one journal row.
-- p_scenario reads the adjustments of a saved what-if scenario instead; the scenario tables exist only once #1933 is merged.
CREATE OR REPLACE FUNCTION public.pmo_wbs_simulate(p_site uuid, p_baseline uuid, p_adjust jsonb, p_scenario uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor uuid := public.app_actor(); regs int[]; s public.sites%ROWTYPE; adj jsonb := coalesce(p_adjust, '[]'::jsonb);
  cur jsonb; sim jsonb; res jsonb; base jsonb; has_wi boolean;
BEGIN
  regs := public.pmo_wbs_scope(false);
  SELECT * INTO s FROM public.sites WHERE id = p_site AND is_active AND overall_status IS DISTINCT FROM 'cancelled';
  IF NOT FOUND OR (regs IS NOT NULL AND NOT (s.region_id = ANY (regs))) THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_scenario IS NOT NULL THEN
    SELECT EXISTS (SELECT 1 FROM pg_class WHERE relname = 'what_if_scenarios' AND relkind = 'r') INTO has_wi;
    IF NOT has_wi THEN PERFORM public.wf_err('not_found'); END IF;
    IF NOT EXISTS (SELECT 1 FROM public.what_if_scenarios sc
                   WHERE sc.id = p_scenario AND sc.removed_at IS NULL AND (regs IS NULL OR sc.region_id IS NULL OR sc.region_id = ANY (regs))) THEN
      PERFORM public.wf_err('not_found');
    END IF;
    SELECT coalesce(jsonb_agg(x.params ORDER BY x.pos), '[]'::jsonb) INTO adj
      FROM public.what_if_adjustments x WHERE x.scenario_id = p_scenario;
  END IF;
  cur := public.pmo_wbs_cpm_calc(p_site, p_baseline, NULL);
  sim := public.pmo_wbs_cpm_calc(p_site, p_baseline, adj);
  base := cur -> 'baseline_version';
  WITH a AS (SELECT * FROM jsonb_to_recordset(cur -> 'nodes') AS x(id uuid, code text, es date, ef date)),
       b AS (SELECT * FROM jsonb_to_recordset(sim -> 'nodes') AS x(id uuid, code text, es date, ef date)),
       m AS (SELECT coalesce(a.id, b.id) AS id, coalesce(a.code, b.code) AS code, a.es AS cur_start, a.ef AS cur_finish,
                    b.es AS sim_start, b.ef AS sim_finish,
                    CASE WHEN a.ef IS NULL OR b.ef IS NULL THEN NULL ELSE b.ef - a.ef END AS delta,
                    (b.code IN (SELECT jsonb_array_elements_text(sim -> 'critical_path'))) AS critical
               FROM a FULL JOIN b ON b.id = a.id)
  SELECT jsonb_build_object('as_of', cur ->> 'as_of',
    'source', jsonb_build_object('kind', 'baseline', 'baseline_version_id', base -> 'id', 'baseline_version', base -> 'version', 'label', base -> 'label', 'scenario_id', p_scenario),
    'adjustments', jsonb_array_length(adj),
    'totals', jsonb_build_object('nodes', (SELECT count(*) FROM m), 'affected', (SELECT count(*) FROM m WHERE delta <> 0),
      'later', (SELECT count(*) FROM m WHERE delta > 0), 'earlier', (SELECT count(*) FROM m WHERE delta < 0),
      'unchanged', (SELECT count(*) FROM m WHERE delta = 0 OR delta IS NULL),
      'cur_finish', cur -> 'finish', 'sim_finish', sim -> 'finish',
      'delta_days', CASE WHEN (cur ->> 'finish') IS NULL OR (sim ->> 'finish') IS NULL THEN NULL ELSE (sim ->> 'finish')::date - (cur ->> 'finish')::date END,
      'vs_base_days', CASE WHEN (sim ->> 'finish') IS NULL OR (sim ->> 'baseline_finish') IS NULL THEN NULL ELSE (sim ->> 'finish')::date - (sim ->> 'baseline_finish')::date END),
    'nodes', coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'code', code, 'cur_start', cur_start, 'cur_finish', cur_finish,
        'sim_start', sim_start, 'sim_finish', sim_finish, 'delta_days', delta, 'critical', critical) ORDER BY sim_start, sim_finish, code) FROM m), '[]'::jsonb),
    'critical_path', sim -> 'critical_path', 'critical_path_cur', cur -> 'critical_path')
    INTO res;
  INSERT INTO public.pmo_schedule_runs (site_id, baseline_version_id, scenario_id, kind, adjustments, result, created_by)
    VALUES (p_site, (base ->> 'id')::uuid, p_scenario, 'simulate', adj, res, actor);
  RETURN res;
END $$;

-- The resource-levelled schedule preview: weekly demand per skill from the critical-path dates against the capacity plan, with the weeks, the nodes in
-- the horizon and the nodes with no skill or no effort. The moves themselves are computed by the API (pure function); this door returns moves [] and
-- levelled from the setting, so a caller with the switch off still sees the preview, with no moves.
CREATE OR REPLACE FUNCTION public.pmo_wbs_level_preview(p_site uuid, p_baseline uuid, p_horizon integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  regs int[]; s public.sites%ROWTYPE; st jsonb; cfg jsonb; hor int; cpm jsonb; fin date; base jsonb;
  weeks jsonb; skills jsonb; nodes jsonb; unest jsonb; lev boolean; w0 date; per_day numeric;
BEGIN
  regs := public.pmo_wbs_scope(false);
  SELECT * INTO s FROM public.sites WHERE id = p_site AND is_active AND overall_status IS DISTINCT FROM 'cancelled';
  IF NOT FOUND OR (regs IS NOT NULL AND NOT (s.region_id = ANY (regs))) THEN PERFORM public.wf_err('not_found'); END IF;
  st := public.pmo_wbs_settings();
  hor := coalesce(p_horizon, (st ->> 'horizon_weeks')::int, 12);
  IF hor NOT BETWEEN 1 AND 26 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/horizon_weeks', 'out_of_range', 'A horizon of 1 to 26 weeks.'))); END IF;
  lev := coalesce((st ->> 'levelling_enabled')::boolean, true);
  cpm := public.pmo_wbs_cpm_calc(p_site, p_baseline, NULL);
  fin := (cpm ->> 'finish')::date; base := cpm -> 'baseline_version';
  w0 := date_trunc('week', public.cal_today())::date;
  cfg := public.capacity_plan_state();
  per_day := (coalesce((cfg ->> 'days_per_week')::numeric, 5) * coalesce((cfg ->> 'utilization_pct')::numeric, 80)) / 100.0;
  SELECT coalesce(jsonb_agg(to_char(w0 + (g * 7), 'YYYY-MM-DD') ORDER BY g), '[]'::jsonb) INTO weeks FROM generate_series(0, hor - 1) g;
  WITH cap AS (
    SELECT sk.code AS skill, sk.code AS name_en, -- sk is unnest(c.skills): a code only, there is no name_en to take the max of
           round(coalesce(sum(c.size * per_day / greatest(array_length(c.skills, 1), 1)), 0)::numeric, 1) AS cap_days
      FROM jsonb_to_recordset(cfg -> 'crews') AS c(id text, region_id int, name text, size numeric, skills text[])
      JOIN LATERAL unnest(c.skills) AS sk(code) ON true
     WHERE c.region_id = s.region_id
     GROUP BY sk.code
  ), dem AS (
    SELECT w.skill_code AS skill, ((w.es - w0) / 7) AS wi, sum(w.effort_days)::numeric AS days
      FROM _wbs w WHERE w.skill_code IS NOT NULL AND w.effort_days > 0 AND w.es >= w0 AND w.es < w0 + hor * 7
     GROUP BY w.skill_code, ((w.es - w0) / 7)
  ), all_sk AS (
    SELECT skill, name_en, cap_days FROM cap
    UNION
    SELECT d.skill, d.skill, 0 FROM dem d WHERE d.skill NOT IN (SELECT skill FROM cap)
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('skill', a.skill, 'name_en', a.name_en, 'capacity_days', a.cap_days,
      'cells', (SELECT coalesce(jsonb_agg(jsonb_build_object('week', (weeks ->> g)::text, 'demand_days',
          coalesce((SELECT d.days FROM dem d WHERE d.skill = a.skill AND d.wi = g), 0),
          'status', CASE WHEN coalesce((SELECT d.days FROM dem d WHERE d.skill = a.skill AND d.wi = g), 0) = 0 THEN 'none'
                         WHEN a.cap_days = 0 THEN 'over'
                         WHEN coalesce((SELECT d.days FROM dem d WHERE d.skill = a.skill AND d.wi = g), 0) > a.cap_days THEN 'over'
                         WHEN coalesce((SELECT d.days FROM dem d WHERE d.skill = a.skill AND d.wi = g), 0) > a.cap_days * 0.85 THEN 'tight'
                         ELSE 'ok' END) ORDER BY g), '[]'::jsonb) FROM generate_series(0, hor - 1) g))
      ORDER BY a.skill), '[]'::jsonb)
    INTO skills FROM all_sk a;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'code', w.code, 'skill', w.skill_code,
           'week', ((w.es - w0) / 7), 'days', w.effort_days, 'planned_finish', w.ef) ORDER BY w.es, w.code), '[]'::jsonb)
    INTO nodes FROM _wbs w WHERE w.skill_code IS NOT NULL AND w.effort_days > 0 AND w.es >= w0 AND w.es < w0 + hor * 7;
  SELECT coalesce(jsonb_agg(jsonb_build_object('week', (weeks ->> g)::text, 'count',
           (SELECT count(*) FROM _wbs w WHERE (w.skill_code IS NULL OR w.effort_days <= 0) AND w.es >= w0 AND w.es < w0 + hor * 7
              AND ((w.es - w0) / 7) = g)) ORDER BY g), '[]'::jsonb)
    INTO unest FROM generate_series(0, hor - 1) g;
  RETURN jsonb_build_object('site_id', s.id, 'site_code', s.site_code, 'region_id', s.region_id, 'as_of', public.cal_today(),
    'horizon_weeks', hor, 'weeks', weeks, 'skills', skills, 'nodes', nodes, 'unestimated', unest,
    'levelling_enabled', lev, 'max_moves', coalesce((st ->> 'max_moves')::int, 20),
    'baseline_version', base, 'finish', fin, 'moves', '[]'::jsonb, 'levelled', false);
END $$;

-- The switch in ui.features: the section pmo_wbs, off by default. ui_features_seed() and ui_features_validate(jsonb) are patched in place and
-- idempotently (the 1076, 1444, 2680 pattern); the setting is still written only through admin_set_ui_features (existing guard, reason, If-Match, audit).
DO $$
DECLARE
  def text;
  seed_marker text := '"field_pwa": {';
  seed_add text := '"pmo_wbs": {"enabled": false, "levelling_enabled": true, "near_days": 5, "max_moves": 20, "horizon_weeks": 12}, ';
  list_marker text := '''field_pwa'', ';
  list_add text := '''field_pwa'', ''pmo_wbs'', ';
  block_marker text := '  s := p_sections -> ''field_pwa'';';
  block_add text := $blk$  s := p_sections -> 'pmo_wbs';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/pmo_wbs', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('enabled', 'levelling_enabled') THEN errs := errs || public.reg_err_item('/sections/pmo_wbs/' || kk, 'unknown_key', 'Unknown key.');
        ELSIF jsonb_typeof(s -> kk) <> 'boolean' THEN errs := errs || public.reg_err_item('/sections/pmo_wbs/' || kk, 'invalid', 'true or false.');
        END IF;
      END LOOP;
      FOR kk IN SELECT unnest(ARRAY['near_days', 'max_moves', 'horizon_weeks']) LOOP
        IF s ? kk THEN
          IF jsonb_typeof(s -> kk) <> 'number' OR (s ->> kk) !~ '^[0-9]{1,3}$' OR (s ->> kk)::int NOT BETWEEN
             (CASE kk WHEN 'near_days' THEN 0 WHEN 'max_moves' THEN 1 ELSE 1 END) AND
             (CASE kk WHEN 'near_days' THEN 30 WHEN 'max_moves' THEN 100 ELSE 26 END) THEN
            errs := errs || public.reg_err_item('/sections/pmo_wbs/' || kk, 'out_of_range',
              CASE kk WHEN 'near_days' THEN 'A whole number of days, 0 to 30.' WHEN 'max_moves' THEN 'A whole number, 1 to 100.' ELSE 'A whole number of weeks, 1 to 26.' END);
          END IF;
        END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"pmo_wbs"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/pmo_wbs' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

-- Data reset coverage (0152): all three tables go with the plan freezes (sites part); the dependencies before the nodes, the runs last.
DO $$
DECLARE def text; anchor text := '(''plan_freeze_rows'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_wbs_nodes''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the plan_freeze_rows anchor was not found'; END IF;
    def := replace(def, anchor, anchor || ', (''pmo_wbs_dependencies'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_wbs_nodes'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_schedule_runs'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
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
      IF position('pmo_wbs_nodes' IN def) = 0 THEN
        EXECUTE regexp_replace(def, marker, '''pmo_wbs_dependencies'', ''pmo_wbs_nodes'', ''pmo_schedule_runs'', ' || marker);
      END IF;
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: the plan_freeze_rows entry was not found'; END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.pmo_wbs_nodes, public.pmo_wbs_dependencies, public.pmo_schedule_runs TO pmis_definer;
GRANT SELECT, DELETE ON public.pmo_wbs_nodes, public.pmo_wbs_dependencies, public.pmo_schedule_runs TO pmis_reset_owner;
GRANT SELECT ON public.sites, public.baseline_versions, public.baseline_entries, public.settings, public.users, public.regions TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_wbs_enabled()', 'pmo_wbs_settings()', 'pmo_wbs_scope(boolean)', 'pmo_wbs_baseline(uuid)',
                           'pmo_wbs_adjust_errors(jsonb)', 'pmo_wbs_nodes_json(uuid)',
                           'pmo_wbs_node_save(uuid,uuid,uuid,text,text,text,text,date,integer,integer,text,text,date,date,integer)',
                           'pmo_wbs_node_hide(uuid)', 'pmo_wbs_dependency_save(uuid,uuid,uuid,text,integer)', 'pmo_wbs_dependency_hide(uuid)',
                           'pmo_wbs_cpm_calc(uuid,uuid,jsonb)', 'pmo_wbs_cpm(uuid,uuid)', 'pmo_wbs_simulate(uuid,uuid,jsonb,uuid)',
                           'pmo_wbs_level_preview(uuid,uuid,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.pmo_wbs_nodes_json(uuid),
      public.pmo_wbs_node_save(uuid,uuid,uuid,text,text,text,text,date,integer,integer,text,text,date,date,integer),
      public.pmo_wbs_node_hide(uuid), public.pmo_wbs_dependency_save(uuid,uuid,uuid,text,integer), public.pmo_wbs_dependency_hide(uuid),
      public.pmo_wbs_cpm(uuid,uuid), public.pmo_wbs_simulate(uuid,uuid,jsonb,uuid), public.pmo_wbs_level_preview(uuid,uuid,integer) TO pmis_app;
    REVOKE ALL ON FUNCTION public.pmo_wbs_enabled(), public.pmo_wbs_settings(), public.pmo_wbs_scope(boolean), public.pmo_wbs_baseline(uuid),
      public.pmo_wbs_adjust_errors(jsonb), public.pmo_wbs_cpm_calc(uuid,uuid,jsonb) FROM pmis_app;
    REVOKE ALL ON public.pmo_wbs_nodes, public.pmo_wbs_dependencies, public.pmo_schedule_runs FROM pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_wbs_scheduling_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section pmo_wbs added to ui.features, off',
          'tables', jsonb_build_array('pmo_wbs_nodes', 'pmo_wbs_dependencies', 'pmo_schedule_runs')),
        'PMO-06 (migration 9648): the hierarchical WBS with what-if and resource-levelled scheduling.');
