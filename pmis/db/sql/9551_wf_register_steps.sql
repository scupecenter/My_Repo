-- 9551_wf_register_steps (batch 5 point 2, plan 2026-11-15-site-master-sla-weight-plan.md F16): registers in the workflow editor.
--
--   A register (Car Dispatcher, Financial Advances, or any active register) can be placed in a workflow version at a position
--   with predecessor and successor links to tasks and milestones. Placement only, no new engine (owner decision relayed
--   2026-12-09): the step keeps no approval state and gates nothing; the register's records keep their own matrix approvals,
--   and a read-only derived status (record counts by state, last approval) is shown on the step.
--   1. workflow_register_steps (one row per register and version, the position anchor after_code) and wf_register_step_links
--      (predecessor/successor task links). admin_create_workflow_draft copies both into a new draft.
--   2. wfe_register_step_plan validates a placement (shared by the preview and the insert); admin_wf_register_step_insert,
--      admin_wf_register_step_remove and admin_wf_register_steps are the editor doors. The editor's task_definitions
--      permission covers the steps; no permission key, no grant or role change beyond the new doors. Additive, SAFE TO REPEAT.
-- Mirror: db/sql/9551_wf_register_steps.sql (kept byte-identical to prisma/migrations/9551_wf_register_steps/migration.sql).

CREATE TABLE IF NOT EXISTS public.workflow_register_steps (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_id  uuid NOT NULL REFERENCES public.workflow_definitions (id) ON DELETE CASCADE ON UPDATE CASCADE,
  register_key text NOT NULL REFERENCES public.register_definitions (register_key) ON DELETE RESTRICT ON UPDATE CASCADE,
  after_code   text,                                        -- the task or milestone code the step is placed after; NULL = at the start
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workflow_id, register_key)
);
CREATE TABLE IF NOT EXISTS public.wf_register_step_links (
  step_id     uuid NOT NULL REFERENCES public.workflow_register_steps (id) ON DELETE CASCADE ON UPDATE CASCADE,
  task_def_id uuid NOT NULL REFERENCES public.task_definitions (id) ON DELETE CASCADE ON UPDATE CASCADE,
  direction   text NOT NULL CHECK (direction IN ('predecessor', 'successor')),
  PRIMARY KEY (step_id, task_def_id, direction)
);

GRANT SELECT, INSERT, DELETE ON public.workflow_register_steps, public.wf_register_step_links TO pmis_definer;
DO $$
BEGIN
  REVOKE ALL ON public.workflow_register_steps, public.wf_register_step_links FROM sham_app, pmis_app;
END $$;

-- The validation of a placement, shared by the preview and the insert. Read-only: the codes must be active tasks or
-- milestones of the version, the anchor the same, and no successor may already come before a chosen predecessor (a cycle).
CREATE OR REPLACE FUNCTION public.wfe_register_step_plan(p_wf uuid, p_after text, p_preds text[], p_succs text[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c text; errs jsonb := '[]'::jsonb; preds text[]; succs text[]; via text[];
BEGIN
  SELECT coalesce(array_agg(DISTINCT x ORDER BY x), ARRAY[]::text[]) INTO preds FROM unnest(coalesce(p_preds, ARRAY[]::text[])) x;
  SELECT coalesce(array_agg(DISTINCT x ORDER BY x), ARRAY[]::text[]) INTO succs FROM unnest(coalesce(p_succs, ARRAY[]::text[])) x;
  IF p_after IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.task_definitions WHERE workflow_id = p_wf AND code = p_after AND is_active) THEN
    errs := errs || jsonb_build_object('path', '/after_code', 'code', 'unknown', 'message', 'The position anchor ' || p_after || ' is not an active task of this version.');
  END IF;
  FOREACH c IN ARRAY preds LOOP
    IF NOT EXISTS (SELECT 1 FROM public.task_definitions WHERE workflow_id = p_wf AND code = c AND is_active) THEN
      errs := errs || jsonb_build_object('path', '/predecessors', 'code', 'unknown', 'message', 'The predecessor ' || c || ' is not an active task of this version.');
    END IF;
  END LOOP;
  FOREACH c IN ARRAY succs LOOP
    IF NOT EXISTS (SELECT 1 FROM public.task_definitions WHERE workflow_id = p_wf AND code = c AND is_active) THEN
      errs := errs || jsonb_build_object('path', '/successors', 'code', 'unknown', 'message', 'The successor ' || c || ' is not an active task of this version.');
    END IF;
  END LOOP;
  IF jsonb_array_length(errs) = 0 AND cardinality(preds) > 0 AND cardinality(succs) > 0 THEN
    WITH RECURSIVE anc(id) AS (
      SELECT id FROM public.task_definitions WHERE workflow_id = p_wf AND code = ANY (preds)
      UNION
      SELECT tp.predecessor_id FROM public.task_predecessors tp JOIN anc ON tp.task_def_id = anc.id)
    SELECT array_agg(td.code ORDER BY td.code) INTO via FROM anc JOIN public.task_definitions td ON td.id = anc.id WHERE td.code = ANY (succs);
    IF via IS NOT NULL THEN
      errs := errs || jsonb_build_object('path', '/successors', 'code', 'cycle',
        'message', 'A cycle: ' || array_to_string(via, ', ') || ' already comes before one of the chosen predecessors, so it cannot follow the register step.');
    END IF;
  END IF;
  RETURN jsonb_build_object('valid', jsonb_array_length(errs) = 0, 'errors', errs, 'after_code', p_after,
    'predecessors', to_jsonb(preds), 'successors', to_jsonb(succs));
END $$;

CREATE OR REPLACE FUNCTION public.admin_wf_register_step_preview(p_version integer, p_after text, p_preds text[], p_succs text[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE w public.workflow_definitions%ROWTYPE;
BEGIN
  PERFORM public.wfe_require('task_definitions', 'view');
  SELECT * INTO w FROM public.workflow_definitions WHERE version = p_version;
  IF NOT FOUND THEN PERFORM public.wfe_err1('/version', 'unknown', 'This workflow version does not exist.'); END IF;
  RETURN public.wfe_register_step_plan(w.id, p_after, p_preds, p_succs);
END $$;

CREATE OR REPLACE FUNCTION public.admin_wf_register_step_insert(p_version integer, p_etag integer, p_register text, p_after text, p_preds text[], p_succs text[], p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE w public.workflow_definitions%ROWTYPE; plan jsonb; first_err jsonb; nid uuid; c text; tid uuid;
BEGIN
  PERFORM public.wfe_require('task_definitions', 'create');
  PERFORM public.calc_require_reason(p_reason);
  w := public.wfe_lock(p_version, p_etag);
  IF NOT EXISTS (SELECT 1 FROM public.register_definitions WHERE register_key = p_register AND is_active) THEN
    PERFORM public.wfe_err1('/register', 'unknown', 'This register does not exist or is not active.');
  END IF;
  IF EXISTS (SELECT 1 FROM public.workflow_register_steps WHERE workflow_id = w.id AND register_key = p_register) THEN
    PERFORM public.wfe_err1('/register', 'exists', 'This register is already a step of this version; remove it first.');
  END IF;
  plan := public.wfe_register_step_plan(w.id, p_after, p_preds, p_succs);
  IF NOT (plan ->> 'valid')::boolean THEN
    first_err := plan -> 'errors' -> 0;
    PERFORM public.wfe_err1(first_err ->> 'path', first_err ->> 'code', first_err ->> 'message');
  END IF;
  INSERT INTO public.workflow_register_steps (workflow_id, register_key, after_code) VALUES (w.id, p_register, p_after) RETURNING id INTO nid;
  FOREACH c IN ARRAY ARRAY(SELECT jsonb_array_elements_text(plan -> 'predecessors')) LOOP
    SELECT id INTO tid FROM public.task_definitions WHERE workflow_id = w.id AND code = c;
    INSERT INTO public.wf_register_step_links (step_id, task_def_id, direction) VALUES (nid, tid, 'predecessor');
  END LOOP;
  FOREACH c IN ARRAY ARRAY(SELECT jsonb_array_elements_text(plan -> 'successors')) LOOP
    SELECT id INTO tid FROM public.task_definitions WHERE workflow_id = w.id AND code = c;
    INSERT INTO public.wf_register_step_links (step_id, task_def_id, direction) VALUES (nid, tid, 'successor');
  END LOOP;
  PERFORM public.wfe_bump(w.id);
  PERFORM public.wfe_audit('workflow_register_step_insert', 'register_definition', p_register, NULL,
    jsonb_build_object('version', w.version, 'status', w.status, 'after_code', p_after, 'predecessors', plan -> 'predecessors', 'successors', plan -> 'successors'), p_reason);
  RETURN jsonb_build_object('step_id', nid, 'register_key', p_register, 'version', public.wfe_version_json(w.id));
END $$;

CREATE OR REPLACE FUNCTION public.admin_wf_register_step_remove(p_version integer, p_etag integer, p_register text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE w public.workflow_definitions%ROWTYPE; before jsonb;
BEGIN
  PERFORM public.wfe_require('task_definitions', 'edit');
  PERFORM public.calc_require_reason(p_reason);
  w := public.wfe_lock(p_version, p_etag);
  SELECT jsonb_build_object('after_code', s.after_code, 'links', (SELECT coalesce(jsonb_agg(jsonb_build_object('direction', l.direction, 'task', td.code)), '[]'::jsonb)
    FROM public.wf_register_step_links l JOIN public.task_definitions td ON td.id = l.task_def_id WHERE l.step_id = s.id))
    INTO before FROM public.workflow_register_steps s WHERE s.workflow_id = w.id AND s.register_key = p_register;
  IF before IS NULL THEN PERFORM public.wfe_err1('/register', 'unknown', 'This register is not a step of this version.'); END IF;
  DELETE FROM public.workflow_register_steps WHERE workflow_id = w.id AND register_key = p_register;
  PERFORM public.wfe_bump(w.id);
  PERFORM public.wfe_audit('workflow_register_step_remove', 'register_definition', p_register, before, NULL, p_reason);
  RETURN jsonb_build_object('register_key', p_register, 'removed', true, 'version', public.wfe_version_json(w.id));
END $$;

-- The steps of a version with their links and the read-only derived status of the register: record counts by state and the
-- last approval, from the register's own matrix approvals (no state of its own, nothing gated).
CREATE OR REPLACE FUNCTION public.admin_wf_register_steps(p_version integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE w public.workflow_definitions%ROWTYPE;
BEGIN
  PERFORM public.wfe_require('task_definitions', 'view');
  SELECT * INTO w FROM public.workflow_definitions WHERE version = p_version;
  IF NOT FOUND THEN PERFORM public.wfe_err1('/version', 'unknown', 'This workflow version does not exist.'); END IF;
  RETURN jsonb_build_object('version', w.version, 'status', w.status, 'steps', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'register_key', s.register_key, 'name_en', d.name_en, 'name_ar', d.name_ar, 'kind', d.kind, 'after_code', s.after_code,
      'predecessors', (SELECT coalesce(jsonb_agg(td.code ORDER BY td.code), '[]'::jsonb) FROM public.wf_register_step_links l JOIN public.task_definitions td ON td.id = l.task_def_id WHERE l.step_id = s.id AND l.direction = 'predecessor'),
      'successors', (SELECT coalesce(jsonb_agg(td.code ORDER BY td.code), '[]'::jsonb) FROM public.wf_register_step_links l JOIN public.task_definitions td ON td.id = l.task_def_id WHERE l.step_id = s.id AND l.direction = 'successor'),
      'status', (SELECT jsonb_build_object(
          'entry', count(*) FILTER (WHERE r.state = 'entry'), 'in_review', count(*) FILTER (WHERE r.state = 'in_review'),
          'in_approval', count(*) FILTER (WHERE r.state = 'in_approval'), 'approved', count(*) FILTER (WHERE r.state = 'approved'),
          'voided', count(*) FILTER (WHERE r.state = 'voided'), 'last_approved_at', max(r.approved_at))
        FROM public.register_records r WHERE r.register_key = s.register_key))
      ORDER BY s.created_at, s.id)
    FROM public.workflow_register_steps s JOIN public.register_definitions d ON d.register_key = s.register_key
    WHERE s.workflow_id = w.id), '[]'::jsonb));
END $$;

-- The draft copy (0008) learns the register steps: placement and links follow the draft, the task links re-point by code map.
CREATE OR REPLACE FUNCTION admin_create_workflow_draft(p_from uuid, p_reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE nid uuid := gen_random_uuid(); nv integer; actor uuid := public.app_actor();
BEGIN
  IF NOT public.app_actor_is_admin('workflow_versions', 'create') THEN
    RAISE EXCEPTION 'admin path: System Admin or a delegation covering workflow_versions.create required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce(btrim(p_reason), '') = '' THEN RAISE EXCEPTION 'a reason is required'; END IF;
  IF public.app_actor_region_filter('workflow_versions', 'create') IS NOT NULL THEN
    RAISE EXCEPTION 'a new workflow version is global: it needs an all-regions delegation' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.workflow_definitions WHERE id = p_from) THEN RAISE EXCEPTION 'source version not found'; END IF;
  SELECT coalesce(max(version), 0) + 1 INTO nv FROM public.workflow_definitions;
  INSERT INTO public.workflow_definitions (id, version, status, effective_from, reason, changed_by) VALUES (nid, nv, 'draft', current_date, p_reason, actor);

  CREATE TEMP TABLE _st_map ON COMMIT DROP AS SELECT id AS old, gen_random_uuid() AS new FROM public.stage_definitions WHERE workflow_id = p_from;
  CREATE TEMP TABLE _td_map ON COMMIT DROP AS SELECT id AS old, gen_random_uuid() AS new FROM public.task_definitions WHERE workflow_id = p_from;
  CREATE TEMP TABLE _mc_map ON COMMIT DROP AS
    SELECT c.id AS old, gen_random_uuid() AS new FROM public.matrix_cells c JOIN _st_map m ON m.old = c.stage_id;

  INSERT INTO public.stage_definitions (id, workflow_id, code, seq, name_en, name_ar, milestone_name, master_export_column, counts_in_project_status, approval_levels, is_active, custom)
    SELECT m.new, nid, s.code, s.seq, s.name_en, s.name_ar, s.milestone_name, s.master_export_column, s.counts_in_project_status, s.approval_levels, s.is_active, s.custom
    FROM public.stage_definitions s JOIN _st_map m ON m.old = s.id;
  INSERT INTO public.phase_gate_rules (workflow_id, link_code, seq, name_en, name_ar, from_code, to_code, conditions, min_wd, max_wd, master_export_column, is_active, custom)
    SELECT nid, g.link_code, g.seq, g.name_en, g.name_ar, g.from_code, g.to_code, g.conditions, g.min_wd, g.max_wd, g.master_export_column, g.is_active, g.custom
    FROM public.phase_gate_rules g WHERE g.workflow_id = p_from;
  INSERT INTO public.task_definitions (id, workflow_id, code, stage_id, sort_order, name_en, name_ar, has_documents, is_milestone_task, counts_toward_milestone, approval_levels, condition_rule, default_external_party, is_active, reason, changed_by)
    SELECT t.new, nid, d.code, sm.new, d.sort_order, d.name_en, d.name_ar, d.has_documents, d.is_milestone_task, d.counts_toward_milestone, d.approval_levels, d.condition_rule, d.default_external_party, d.is_active, p_reason, actor
    FROM public.task_definitions d JOIN _td_map t ON t.old = d.id JOIN _st_map sm ON sm.old = d.stage_id;
  INSERT INTO public.task_predecessors (task_def_id, predecessor_id)
    SELECT a.new, b.new FROM public.task_predecessors p JOIN _td_map a ON a.old = p.task_def_id JOIN _td_map b ON b.old = p.predecessor_id;
  INSERT INTO public.matrix_cells (id, stage_id, task_def_id, level, rule, region_id, is_global, updated_by)
    SELECT mc.new, sm.new, td.new, c.level, c.rule, c.region_id, c.is_global, actor
    FROM public.matrix_cells c JOIN _mc_map mc ON mc.old = c.id JOIN _st_map sm ON sm.old = c.stage_id LEFT JOIN _td_map td ON td.old = c.task_def_id;
  INSERT INTO public.matrix_cell_assignees (cell_id, kind, ref_id)
    SELECT mc.new, a.kind, a.ref_id FROM public.matrix_cell_assignees a JOIN _mc_map mc ON mc.old = a.cell_id;
  INSERT INTO public.document_type_placements (doc_type_id, kind, task_def_id, snag_type_id, register_key)
    SELECT p.doc_type_id, p.kind, td.new, p.snag_type_id, p.register_key
    FROM public.document_type_placements p JOIN _td_map td ON td.old = p.task_def_id;
  INSERT INTO public.sla_rules (task_def_id, min_working_days, max_working_days, start_event, scenario, region_id, calendar_id, effective_from, effective_to, reason, changed_by)
    SELECT td.new, r.min_working_days, r.max_working_days, r.start_event, r.scenario, r.region_id, r.calendar_id, r.effective_from, r.effective_to, r.reason, r.changed_by
    FROM public.sla_rules r JOIN _td_map td ON td.old = r.task_def_id WHERE r.effective_to IS NULL OR r.effective_to > current_date;

  INSERT INTO public.workflow_register_steps (id, workflow_id, register_key, after_code, created_at)
    SELECT gen_random_uuid(), nid, s.register_key, s.after_code, s.created_at
    FROM public.workflow_register_steps s WHERE s.workflow_id = p_from;
  INSERT INTO public.wf_register_step_links (step_id, task_def_id, direction)
    SELECT ns.id, td.new, l.direction
    FROM public.wf_register_step_links l
    JOIN public.workflow_register_steps os ON os.id = l.step_id
    JOIN public.workflow_register_steps ns ON ns.workflow_id = nid AND ns.register_key = os.register_key
    JOIN _td_map td ON td.old = l.task_def_id;

  INSERT INTO public.audit_log (action, entity_type, entity_id, reason, after, is_admin_override, actor_id)
  VALUES ('workflow_draft_created', 'workflow_definition', nid::text, p_reason, jsonb_build_object('from', p_from, 'version', nv), true, actor);
  RETURN nid;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'wfe_register_step_plan(uuid,text,text[],text[])',
    'admin_wf_register_step_preview(integer,text,text[],text[])',
    'admin_wf_register_step_insert(integer,integer,text,text,text[],text[],text)',
    'admin_wf_register_step_remove(integer,integer,text,text)',
    'admin_wf_register_steps(integer)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_wf_register_step_preview(integer,text,text[],text[]),
      admin_wf_register_step_insert(integer,integer,text,text,text[],text[],text),
      admin_wf_register_step_remove(integer,integer,text,text), admin_wf_register_steps(integer) TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION admin_wf_register_step_preview(integer,text,text[],text[]),
      admin_wf_register_step_insert(integer,integer,text,text,text[],text[],text),
      admin_wf_register_step_remove(integer,integer,text,text), admin_wf_register_steps(integer) TO sham_app;
  END IF;
END $$;

-- data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''workflow_register_steps''' IN def) = 0 THEN
    IF position('''access_requests''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: access_requests anchor was not found'; END IF;
    def := replace(def, '''access_requests''', '''access_requests'', ''workflow_register_steps'', ''wf_register_step_links''');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, UPDATE ON public.workflow_register_steps TO pmis_reset_owner;
GRANT SELECT, UPDATE ON public.wf_register_step_links TO pmis_reset_owner;
