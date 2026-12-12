-- Milestone weight, display only (M5-2).
--
-- A milestone can carry an explicit weight (percent, 0-100, in a named group), set in a draft
-- version by a user with the weights/edit right. The weight is DISPLAY ONLY: it never enters
-- progress math. PMO progress and EVM keep using task weights until the computational version
-- lands (named follow-up, see pmis/docs/spec/milestone-weight-display-only.md).
-- The version JSON lists the milestone weight next to the sum of the milestone's counting
-- task weights, so the editor can warn when they disagree.
--
-- Spec migration 1962 renumbered to 10030: wave-0 migration block 10030-10039 (collision
-- guard, Dec 2026). Contract 0.15.10030 (openapi changelog). Mirror:
-- pmis/db/sql/10030_milestone_weight.sql (byte-identical; check-mirrors.sh enforces it).

ALTER TABLE public.stage_definitions
  ADD COLUMN counts_in_weight boolean NOT NULL DEFAULT false,
  ADD COLUMN weight_value numeric(7,3) NOT NULL DEFAULT 0 CHECK (weight_value >= 0 AND weight_value <= 100),
  ADD COLUMN weight_group text CHECK (weight_group IS NULL OR weight_group ~ '^[A-Z0-9_-]{1,20}$');

-- The weight of every milestone of a version, with the sum of the weights of the milestone's
-- counting tasks (the reference the editor warns against).
CREATE OR REPLACE FUNCTION public.wf_milestone_weight_items(p_version integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'code', s.code, 'seq', s.seq, 'name_en', s.name_en, 'name_ar', s.name_ar, 'is_active', s.is_active,
      'counts_in_weight', s.counts_in_weight, 'weight_value', s.weight_value, 'weight_group', s.weight_group,
      'task_weight_sum', s.task_weight_sum, 'task_weight_tasks', s.task_weight_tasks) ORDER BY s.seq), '[]'::jsonb)
  FROM (SELECT st.*,
          (SELECT coalesce(sum(t.weight_value), 0) FROM public.task_definitions t
            WHERE t.stage_id = st.id AND t.is_active AND t.counts_in_weight) AS task_weight_sum,
          (SELECT count(*) FROM public.task_definitions t
            WHERE t.stage_id = st.id AND t.is_active AND t.counts_in_weight) AS task_weight_tasks
        FROM public.stage_definitions st
        JOIN public.workflow_definitions w ON w.id = st.workflow_id AND w.version = p_version) s;
$$;

-- Set the weight of a milestone in a draft version. Mirrors admin_wf_task_weight
-- (migration 0109): same right, same reason, same ETag lock, same no-op rule, same audit.
-- stage_definitions has no reason/changed_by columns, so the reason lives in the audit row.
CREATE OR REPLACE FUNCTION public.admin_wf_milestone_weight(p_version integer, p_etag integer, p_milestone text, p_counts boolean, p_weight numeric, p_group text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE w public.workflow_definitions%ROWTYPE; s public.stage_definitions%ROWTYPE; before_ jsonb; grp text := nullif(btrim(coalesce(p_group, '')), '');
BEGIN
  PERFORM public.wfe_require('weights', 'edit');
  PERFORM public.calc_require_reason(p_reason);
  IF p_counts IS NULL THEN PERFORM public.wfe_err1('/counts_in_weight', 'required', 'counts_in_weight is true or false.'); END IF;
  w := public.wfe_lock(p_version, p_etag);
  IF w.status <> 'draft' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The weight is changed in a draft version: copy the published version to a draft first.')); END IF;
  SELECT * INTO s FROM public.stage_definitions WHERE workflow_id = w.id AND code = p_milestone;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The milestone does not exist in this version.')); END IF;
  IF NOT p_counts THEN p_weight := 0; grp := NULL; END IF;
  IF p_counts AND (p_weight IS NULL OR p_weight < 0 OR p_weight > 100) THEN PERFORM public.wfe_err1('/weight_value', 'invalid', 'The weight is 0 to 100 percent.'); END IF;
  IF p_counts AND grp IS NULL THEN PERFORM public.wfe_err1('/weight_group', 'required', 'A milestone that counts needs a weight group.'); END IF;
  IF grp IS NOT NULL AND grp !~ '^[A-Z0-9_-]{1,20}$' THEN PERFORM public.wfe_err1('/weight_group', 'invalid', 'The group is up to 20 capitals, digits, _ or -.'); END IF;
  before_ := jsonb_build_object('counts_in_weight', s.counts_in_weight, 'weight_value', s.weight_value, 'weight_group', s.weight_group);
  IF (p_counts, p_weight, grp) IS NOT DISTINCT FROM (s.counts_in_weight, s.weight_value, s.weight_group) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Nothing changes.'));
  END IF;
  UPDATE public.stage_definitions SET counts_in_weight = p_counts, weight_value = p_weight, weight_group = grp WHERE id = s.id;
  PERFORM public.wfe_bump(w.id);
  PERFORM public.wfe_audit('workflow_milestone_weight', 'stage_definition', p_milestone, before_,
    jsonb_build_object('counts_in_weight', p_counts, 'weight_value', p_weight, 'weight_group', grp), p_reason);
  RETURN jsonb_build_object('version', public.wfe_version_json(w.id), 'milestone_weight_items', public.wf_milestone_weight_items(w.version));
END $$;

-- The draft cloner (migration 0008) copies stages column by column: teach it the weight
-- columns. The migration fails loudly if a later migration changed that INSERT, so the copy
-- never silently drops the weights.
DO $$
DECLARE def text; anchor text := '  INSERT INTO public.stage_definitions (id, workflow_id, code, seq, name_en, name_ar, milestone_name, master_export_column, counts_in_project_status, approval_levels, is_active, custom)
    SELECT m.new, nid, s.code, s.seq, s.name_en, s.name_ar, s.milestone_name, s.master_export_column, s.counts_in_project_status, s.approval_levels, s.is_active, s.custom';
    replacement text := '  INSERT INTO public.stage_definitions (id, workflow_id, code, seq, name_en, name_ar, milestone_name, master_export_column, counts_in_project_status, approval_levels, is_active, custom, counts_in_weight, weight_value, weight_group)
    SELECT m.new, nid, s.code, s.seq, s.name_en, s.name_ar, s.milestone_name, s.master_export_column, s.counts_in_project_status, s.approval_levels, s.is_active, s.custom, s.counts_in_weight, s.weight_value, s.weight_group';
    hits int;
BEGIN
  def := public.pg_get_functiondef('public.admin_create_workflow_draft(uuid,integer,date,text)'::regprocedure);
  IF def IS NULL THEN RAISE EXCEPTION 'admin_create_workflow_draft not found'; END IF;
  hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
  IF hits <> 1 THEN RAISE EXCEPTION 'admin_create_workflow_draft: expected one stage INSERT to patch, found %', hits; END IF;
  def := replace(def, anchor, replacement);
  EXECUTE def;
END $$;

-- The version JSON (migration 0090) lists the milestone weight next to the sum of the
-- milestone's counting task weights. Same loud-failure rule as the cloner patch.
DO $$
DECLARE def text;
  anchor text := $a$'counts_in_project_status', s.counts_in_project_status, 'master_export_column', s.master_export_column, 'custom', s.custom$a$;
  replacement text := $a$'counts_in_project_status', s.counts_in_project_status, 'master_export_column', s.master_export_column, 'counts_in_weight', s.counts_in_weight, 'weight_value', s.weight_value, 'weight_group', s.weight_group, 'task_weight_sum', (SELECT coalesce(sum(td.weight_value), 0) FROM public.task_definitions td WHERE td.stage_id = s.id AND td.is_active AND td.counts_in_weight), 'task_weight_tasks', (SELECT count(*) FROM public.task_definitions td WHERE td.stage_id = s.id AND td.is_active AND td.counts_in_weight), 'custom', s.custom$a$;
  hits int;
BEGIN
  def := public.pg_get_functiondef('public.wfe_version_json(uuid)'::regprocedure);
  IF def IS NULL THEN RAISE EXCEPTION 'wfe_version_json not found'; END IF;
  hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
  IF hits <> 1 THEN RAISE EXCEPTION 'wfe_version_json: expected one milestone object to patch, found %', hits; END IF;
  def := replace(def, anchor, replacement);
  EXECUTE def;
END $$;

ALTER FUNCTION public.wf_milestone_weight_items(integer) OWNER TO pmis_definer;
ALTER FUNCTION public.admin_wf_milestone_weight(integer, integer, text, boolean, numeric, text, text) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.wf_milestone_weight_items(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_wf_milestone_weight(integer, integer, text, boolean, numeric, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.wf_milestone_weight_items(integer) TO pmis_definer, pmis_app;
GRANT EXECUTE ON FUNCTION public.admin_wf_milestone_weight(integer, integer, text, boolean, numeric, text, text) TO pmis_definer, pmis_app;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
VALUES ('milestone_weight_applied', 'migration', '10030_milestone_weight',
        jsonb_build_object('migration', '10030_milestone_weight', 'spec_migration', 1962,
          'adds', ARRAY['stage_definitions.counts_in_weight', 'stage_definitions.weight_value', 'stage_definitions.weight_group'],
          'functions', ARRAY['wf_milestone_weight_items', 'admin_wf_milestone_weight'],
          'display_only', true),
        'Migration 10030: milestone weight, display only (M5-2).');
