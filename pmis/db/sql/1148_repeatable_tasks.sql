-- Repeatable task types inside one site (E9).
-- A task type (task definition) can be flagged `repeatable` in the workflow editor. A site then holds one
-- task for the type by default (instance 1) and, only for a repeatable type, further instances 2, 3, ...
-- Rules:
--  * task_instances.instance_no (default 1); the key is (site_id, task_def_id, instance_no).
--  * task_definitions.repeatable (default OFF). With it OFF nothing changes: every existing row is instance 1.
--  * Every lookup that meant "the task of this definition at this site" now reads instance 1, so the
--    workflow engine, SLA, gates, kanban, reports and imports behave exactly as before.
--  * task_add_instance(site, task definition, reason) adds instance n+1; it refuses a type that is not repeatable.
--  * Instances above 1 are listed as rows of their own and are driven by their own state; they do not
--    satisfy or block the predecessors of other tasks (the instance 1 does).
--  * No permission change: the add action uses the existing task_definitions.edit admin check and region ceiling.
BEGIN;

ALTER TABLE public.task_definitions ADD COLUMN IF NOT EXISTS repeatable boolean NOT NULL DEFAULT false;
ALTER TABLE public.task_instances ADD COLUMN IF NOT EXISTS instance_no integer NOT NULL DEFAULT 1;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'task_instances_instance_no_check') THEN
    ALTER TABLE public.task_instances ADD CONSTRAINT task_instances_instance_no_check CHECK (instance_no >= 1);
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conname = 'task_instances_site_id_task_def_id_key' AND c.conrelid = 'public.task_instances'::regclass
             AND array_length(c.conkey, 1) = 2) THEN
    ALTER TABLE public.task_instances DROP CONSTRAINT task_instances_site_id_task_def_id_key;
    ALTER TABLE public.task_instances ADD CONSTRAINT task_instances_site_id_task_def_id_key UNIQUE (site_id, task_def_id, instance_no) DEFERRABLE INITIALLY IMMEDIATE;
  END IF;
END $$;

-- an instance above 1 only exists for a repeatable type
CREATE OR REPLACE FUNCTION public.task_instances_repeat_guard() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  IF NEW.instance_no > 1 AND (TG_OP = 'INSERT' OR NEW.instance_no IS DISTINCT FROM OLD.instance_no)
     AND NOT EXISTS (SELECT 1 FROM public.task_definitions d WHERE d.id = NEW.task_def_id AND d.repeatable) THEN
    RAISE EXCEPTION 'this task type is not repeatable' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS task_instances_repeat_guard ON public.task_instances;
CREATE TRIGGER task_instances_repeat_guard BEFORE INSERT OR UPDATE OF instance_no ON public.task_instances
  FOR EACH ROW EXECUTE FUNCTION public.task_instances_repeat_guard();

-- the editor flag (draft versions only, like the closing task)
CREATE OR REPLACE FUNCTION public.admin_wf_task_repeatable(p_version integer, p_etag integer, p_task text, p_repeatable boolean, p_reason text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $f$
DECLARE w public.workflow_definitions%ROWTYPE; t public.task_definitions%ROWTYPE;
BEGIN
  PERFORM public.wfe_require('task_definitions', 'edit');
  PERFORM public.calc_require_reason(p_reason);
  IF p_repeatable IS NULL THEN PERFORM public.wfe_err1('/repeatable', 'required', 'repeatable is true or false.'); END IF;
  w := public.wfe_lock(p_version, p_etag);
  IF w.status <> 'draft' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Repeatable is set in a draft version: copy the published version to a draft first.')); END IF;
  PERFORM public.wfe_freeze_guard();
  SELECT * INTO t FROM public.task_definitions WHERE workflow_id = w.id AND code = p_task;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The task does not exist in this version.')); END IF;
  IF t.repeatable = p_repeatable THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Nothing changes.')); END IF;
  UPDATE public.task_definitions SET repeatable = p_repeatable, reason = btrim(p_reason), changed_by = public.app_actor() WHERE id = t.id;
  PERFORM public.wfe_bump(w.id);
  PERFORM public.wfe_audit('workflow_task_repeatable', 'task_definition', p_task, jsonb_build_object('version', w.version, 'repeatable', t.repeatable),
    jsonb_build_object('version', w.version, 'repeatable', p_repeatable), p_reason);
  RETURN public.wfe_version_json(w.id);
END $f$;

-- add instance n+1 of a repeatable task type on a site
CREATE OR REPLACE FUNCTION public.task_add_instance(p_site uuid, p_task uuid, p_reason text)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $f$
DECLARE td public.task_definitions%ROWTYPE; s public.sites%ROWTYPE; lv integer; rf int[]; n integer; nid uuid; hold record;
BEGIN
  IF NOT public.app_actor_is_admin('task_definitions', 'edit') THEN
    RAISE EXCEPTION 'admin path: System Admin or a delegation covering task_definitions.edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce(btrim(p_reason), '') = '' THEN RAISE EXCEPTION 'a reason is required'; END IF;
  SELECT * INTO td FROM public.task_definitions WHERE id = p_task AND is_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'task definition not found or inactive'; END IF;
  IF NOT td.repeatable THEN RAISE EXCEPTION 'this task type is not repeatable' USING ERRCODE = 'check_violation'; END IF;
  SELECT * INTO s FROM public.sites WHERE id = p_site FOR UPDATE;
  IF NOT FOUND OR NOT s.is_active THEN RAISE EXCEPTION 'site not found or inactive'; END IF;
  IF s.workflow_version_id IS DISTINCT FROM td.workflow_id THEN RAISE EXCEPTION 'the site does not use this workflow version'; END IF;
  rf := public.app_actor_region_filter('task_definitions', 'edit');
  IF rf IS NOT NULL AND NOT (s.region_id = ANY (rf)) THEN
    RAISE EXCEPTION 'the site is outside your delegated regions' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.task_instances t WHERE t.site_id = p_site AND t.task_def_id = td.id AND t.instance_no = 1) THEN
    RAISE EXCEPTION 'the site has no task of this type yet';
  END IF;
  SELECT coalesce(td.approval_levels, st.approval_levels) INTO lv FROM public.stage_definitions st WHERE st.id = td.stage_id;
  SELECT coalesce(max(t.instance_no), 0) + 1 INTO n FROM public.task_instances t WHERE t.site_id = p_site AND t.task_def_id = td.id;
  INSERT INTO public.task_instances (site_id, region_id, task_def_id, instance_no, state, levels_required, sla_rule_id, updated_at)
  VALUES (s.id, s.region_id, td.id, n, 'locked', lv, public.sla_rule_for(td.id, s.delivery_scenario, s.region_id, current_date), now())
  RETURNING id INTO nid;
  -- released at once when everything before it is done and no gate holds it
  IF NOT EXISTS (SELECT 1 FROM public.task_predecessors p2 JOIN public.task_instances pi ON pi.site_id = p_site AND pi.task_def_id = p2.predecessor_id AND pi.instance_no = 1
                  WHERE p2.task_def_id = td.id AND pi.state NOT IN ('approved', 'na', 'skipped')) THEN
    SELECT * INTO hold FROM public.wf_gate_hold(nid);
    IF hold.gate_code IS NULL THEN PERFORM public.wf_open_locked(nid, 'repeat instance added'); END IF;
  END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, reason, after, is_admin_override, actor_id, site_id, region_id)
  VALUES ('task_add_instance', 'task_instance', nid::text, p_reason, jsonb_build_object('task', td.code, 'instance_no', n, 'site_id', p_site), true, public.app_ctx_user(), p_site, s.region_id);
  RETURN nid;
END $f$;
REVOKE ALL ON FUNCTION public.task_add_instance(uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_wf_task_repeatable(integer, integer, text, boolean, text) FROM PUBLIC;

-- lookups of a task type at a site read instance 1
CREATE OR REPLACE FUNCTION public.admin_add_task_to_open_sites(p_task uuid, p_sites uuid[], p_reason text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE td public.task_definitions%ROWTYPE; lv integer; n integer; rf int[];
BEGIN
  IF NOT public.app_actor_is_admin('task_definitions', 'edit') THEN
    RAISE EXCEPTION 'admin path: System Admin or a delegation covering task_definitions.edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce(btrim(p_reason), '') = '' THEN RAISE EXCEPTION 'a reason is required'; END IF;
  SELECT * INTO td FROM public.task_definitions WHERE id = p_task AND is_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'task definition not found or inactive'; END IF;
  SELECT coalesce(td.approval_levels, s.approval_levels) INTO lv FROM public.stage_definitions s WHERE s.id = td.stage_id;
  -- ceiling: only sites in the actor's delegated regions (NULL filter = unrestricted); an explicit list outside them is refused
  rf := public.app_actor_region_filter('task_definitions', 'edit');
  IF rf IS NOT NULL AND p_sites IS NOT NULL AND EXISTS (SELECT 1 FROM public.sites x WHERE x.id = ANY (p_sites) AND NOT (x.region_id = ANY (rf))) THEN
    RAISE EXCEPTION 'some of these sites are outside your delegated regions' USING ERRCODE = 'insufficient_privilege';
  END IF;

  WITH ins AS (
    INSERT INTO public.task_instances (site_id, region_id, task_def_id, state, levels_required, sla_rule_id, updated_at)
    SELECT s.id, s.region_id, td.id, 'locked', lv,
           public.sla_rule_for(td.id, s.delivery_scenario, s.region_id, current_date), now()
    FROM public.sites s
    WHERE s.is_active AND s.overall_status IN ('not_started', 'in_progress', 'on_hold')
      AND s.workflow_version_id = td.workflow_id
      AND (rf IS NULL OR s.region_id = ANY (rf))
      AND (p_sites IS NULL OR s.id = ANY (p_sites))
      AND NOT EXISTS (SELECT 1 FROM public.task_instances t WHERE t.site_id = s.id AND t.task_def_id = td.id AND t.instance_no = 1)
    RETURNING 1)
  SELECT count(*) INTO n FROM ins;

  INSERT INTO public.audit_log (action, entity_type, entity_id, reason, after, is_admin_override, actor_id)
  VALUES ('add_task_to_open_sites', 'task_definition', td.code, p_reason,
          jsonb_build_object('sites_added', n, 'restricted_to', to_jsonb(p_sites)), true,
          public.app_ctx_user());
  RETURN n;
END $function$;

CREATE OR REPLACE FUNCTION public.admin_migrate_sites_to_workflow(p_sites uuid[], p_target uuid, p_reason text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE ids uuid[]; rf int[]; n_remap int; n_na int; n_add int; n_sites int;
BEGIN
  IF NOT public.app_actor_is_admin('workflow_versions', 'administer') THEN
    RAISE EXCEPTION 'admin path: System Admin or a delegation covering workflow_versions.administer required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce(btrim(p_reason), '') = '' THEN RAISE EXCEPTION 'a reason is required'; END IF;
  IF NOT public.wf_is_published(p_target) THEN RAISE EXCEPTION 'target version must be published'; END IF;
  rf := public.app_actor_region_filter('workflow_versions', 'administer');
  IF rf IS NOT NULL AND p_sites IS NOT NULL AND EXISTS (SELECT 1 FROM public.sites x WHERE x.id = ANY (p_sites) AND NOT (x.region_id = ANY (rf))) THEN
    RAISE EXCEPTION 'some of these sites are outside your delegated regions' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT array_agg(s.id) INTO ids FROM public.sites s
   WHERE s.workflow_version_id <> p_target AND (rf IS NULL OR s.region_id = ANY (rf))
     AND ((p_sites IS NULL AND s.is_active AND s.overall_status IN ('not_started', 'in_progress', 'on_hold')) OR s.id = ANY (p_sites));
  IF ids IS NULL THEN RETURN 0; END IF;

  -- 1. remap by code (before removals, so codes in the target are never marked N/A)
  WITH u AS (
    UPDATE public.task_instances ti SET task_def_id = nt.id, updated_at = now()
    FROM public.task_definitions od, public.task_definitions nt
    WHERE ti.site_id = ANY (ids) AND od.id = ti.task_def_id AND nt.workflow_id = p_target AND nt.code = od.code AND nt.is_active AND nt.id <> od.id
    RETURNING 1)
  SELECT count(*) INTO n_remap FROM u;
  -- 2. tasks whose code is not in the target: approved stay; others become N/A
  WITH u AS (
    UPDATE public.task_instances ti SET state = 'na', is_na = true, na_reason = 'removed in workflow version ' || (SELECT version FROM public.workflow_definitions WHERE id = p_target), updated_at = now()
    FROM public.task_definitions od
    WHERE ti.site_id = ANY (ids) AND od.id = ti.task_def_id AND od.workflow_id <> p_target
      AND ti.state NOT IN ('approved', 'na', 'skipped')
    RETURNING 1)
  SELECT count(*) INTO n_na FROM u;
  -- 3. missing target tasks, locked
  WITH i AS (
    INSERT INTO public.task_instances (site_id, region_id, task_def_id, state, levels_required, sla_rule_id, updated_at)
    SELECT s.id, s.region_id, td.id, 'locked', coalesce(td.approval_levels, st.approval_levels),
           public.sla_rule_for(td.id, s.delivery_scenario, s.region_id, current_date), now()
    FROM public.sites s JOIN public.task_definitions td ON td.workflow_id = p_target AND td.is_active
    JOIN public.stage_definitions st ON st.id = td.stage_id
    WHERE s.id = ANY (ids) AND NOT EXISTS (SELECT 1 FROM public.task_instances t WHERE t.site_id = s.id AND t.task_def_id = td.id AND t.instance_no = 1)
    RETURNING 1)
  SELECT count(*) INTO n_add FROM i;
  -- 0547 (0.15.269, B11 split): carry the split over a migration to a version that has B12/B16:
  -- an approved B11 approves B12 and B16 with the B11 dates; a B11 still open leaves B12/B16 open.
  IF EXISTS (SELECT 1 FROM public.task_definitions td WHERE td.workflow_id = p_target AND td.code = 'B12' AND td.is_active) THEN
    WITH b11 AS (
      SELECT ti.site_id, ti.state, ti.actual_date, ti.approved_date
      FROM public.task_instances ti JOIN public.task_definitions od ON od.id = ti.task_def_id
      WHERE ti.site_id = ANY (ids) AND od.workflow_id = p_target AND od.code = 'B11'
    ), u AS (
      UPDATE public.task_instances ti
      SET state = 'approved', current_level = ti.levels_required, actual_date = b.actual_date,
          submitted_date = coalesce(ti.submitted_date, b.actual_date), approved_date = coalesce(b.approved_date, b.actual_date),
          admin_override = true, updated_at = now()
      FROM b11 b JOIN public.task_definitions td ON td.workflow_id = p_target AND td.code IN ('B12', 'B16') AND td.is_active
      WHERE ti.task_def_id = td.id AND ti.site_id = b.site_id AND ti.instance_no = 1 AND b.state = 'approved' AND ti.state NOT IN ('approved', 'na', 'skipped')
      RETURNING ti.site_id, ti.id
    )
    INSERT INTO public.audit_log (action, entity_type, entity_id, reason, after, is_admin_override, actor_id)
    SELECT 'workflow_migration_b11_split', 'site', site_id::text, p_reason,
           jsonb_build_object('task_instance', id, 'note', 'B11 approved: B12/B16 approved with the B11 date'), true, public.app_actor()
    FROM u;
    WITH b11 AS (
      SELECT ti.site_id, ti.state FROM public.task_instances ti JOIN public.task_definitions od ON od.id = ti.task_def_id
      WHERE ti.site_id = ANY (ids) AND od.workflow_id = p_target AND od.code = 'B11'
    )
    UPDATE public.task_instances ti SET state = 'open', updated_at = now()
    FROM b11 b JOIN public.task_definitions td ON td.workflow_id = p_target AND td.code IN ('B12', 'B16') AND td.is_active
    WHERE ti.task_def_id = td.id AND ti.site_id = b.site_id AND ti.instance_no = 1 AND ti.state = 'locked' AND b.state NOT IN ('approved', 'na', 'skipped');
  END IF;
  -- 4. the site moves
  UPDATE public.sites SET workflow_version_id = p_target, updated_at = now() WHERE id = ANY (ids);
  GET DIAGNOSTICS n_sites = ROW_COUNT;

  INSERT INTO public.audit_log (action, entity_type, entity_id, reason, after, is_admin_override, actor_id)
  VALUES ('workflow_migration', 'workflow_definition', p_target::text, p_reason,
          jsonb_build_object('sites', n_sites, 'remapped', n_remap, 'marked_na', n_na, 'added', n_add), true, public.app_actor());
  RETURN n_sites;
END $function$;

CREATE OR REPLACE FUNCTION public.admin_wf_task_insert(p_version integer, p_etag integer, p_stage text, p_code text, p_name_en text, p_name_ar text, p_counts boolean, p_has_documents boolean, p_after text, p_preds text[], p_succs text[], p_remove boolean, p_open_sites boolean, p_reason text, p_confirm text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE w public.workflow_definitions%ROWTYPE; plan jsonb; res jsonb; nid uuid; r jsonb; sid uuid; pid uuid; rc text; n integer := 0; i record; hold record; first_err jsonb;
BEGIN
  PERFORM public.wfe_require('task_definitions', 'create');
  PERFORM public.calc_require_reason(p_reason);
  w := public.wfe_lock(p_version, p_etag);
  plan := public.wfe_insert_plan(w.id, p_preds, p_succs, coalesce(p_remove, false));
  IF NOT (plan ->> 'valid')::boolean THEN
    first_err := plan -> 'errors' -> 0;
    PERFORM public.wfe_err1(first_err ->> 'path', first_err ->> 'code', first_err ->> 'message');
  END IF;
  res := public.admin_wf_task_create(p_version, p_etag, p_stage, p_code, p_name_en, p_name_ar, p_counts, p_has_documents, p_after, p_preds, p_reason, p_confirm);
  nid := (res ->> 'task_id')::uuid;
  FOR r IN SELECT * FROM jsonb_array_elements(plan -> 'rewiring') LOOP
    SELECT id INTO sid FROM public.task_definitions WHERE workflow_id = w.id AND code = r ->> 'successor';
    BEGIN
      FOR rc IN SELECT * FROM jsonb_array_elements_text(r -> 'removed_links') LOOP
        SELECT id INTO pid FROM public.task_definitions WHERE workflow_id = w.id AND code = rc;
        DELETE FROM public.task_predecessors WHERE task_def_id = sid AND predecessor_id = pid;
      END LOOP;
      INSERT INTO public.task_predecessors (task_def_id, predecessor_id) VALUES (sid, nid) ON CONFLICT DO NOTHING;
    EXCEPTION WHEN check_violation THEN
      IF SQLERRM LIKE '%cycle%' THEN PERFORM public.wfe_err1('/successors', 'cycle', 'These successors would create a cycle.'); END IF;
      RAISE;
    END;
  END LOOP;
  IF coalesce(p_open_sites, false) AND w.status = 'published' THEN
    PERFORM public.wfe_require('task_definitions', 'edit');
    n := public.admin_add_task_to_open_sites(nid, NULL, p_reason);
    -- the new task starts locked on each site; release it where everything before it is done (and no gate holds it)
    FOR i IN SELECT ti.id FROM public.task_instances ti
              WHERE ti.task_def_id = nid AND ti.state = 'locked'
                AND NOT EXISTS (SELECT 1 FROM public.task_predecessors p2 JOIN public.task_instances pi ON pi.site_id = ti.site_id AND pi.task_def_id = p2.predecessor_id AND pi.instance_no = 1
                                 WHERE p2.task_def_id = nid AND pi.state NOT IN ('approved', 'na', 'skipped')) ORDER BY ti.id LOOP
      SELECT * INTO hold FROM public.wf_gate_hold(i.id);
      IF hold.gate_code IS NULL THEN PERFORM public.wf_open_locked(i.id, 'task added to the open site'); END IF;
    END LOOP;
  END IF;
  PERFORM public.wfe_bump(w.id);
  PERFORM public.wfe_audit('workflow_task_insert', 'task_definition', p_code, NULL,
    jsonb_build_object('version', w.version, 'status', w.status, 'stage', p_stage, 'after_task', p_after, 'predecessors', plan -> 'predecessors', 'successors', plan -> 'successors',
                       'rewiring', plan -> 'rewiring', 'removed_direct_links', coalesce(p_remove, false), 'open_sites_added', n, 'counts_toward_milestone', coalesce(p_counts, true)), p_reason);
  RETURN jsonb_build_object('task_id', nid, 'task_code', p_code, 'warnings', res -> 'warnings', 'rewiring', plan -> 'rewiring', 'open_sites_added', n,
    'version', public.wfe_version_json(w.id));
END $function$;

CREATE OR REPLACE FUNCTION public.calc_release_gated(p_site uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE r record; n integer := 0; hold record; g text;
BEGIN
  FOR r IN
    SELECT ti.id, ti.lock_reason FROM public.task_instances ti
    WHERE ti.site_id = p_site AND ti.state = 'locked' AND starts_with(coalesce(ti.lock_reason, ''), 'gate_closed:')
      AND NOT EXISTS (SELECT 1 FROM public.task_predecessors p2
                      JOIN public.task_instances pi ON pi.site_id = ti.site_id AND pi.task_def_id = p2.predecessor_id AND pi.instance_no = 1
                      WHERE p2.task_def_id = ti.task_def_id AND pi.state NOT IN ('approved', 'na', 'skipped'))
    ORDER BY ti.id
  LOOP
    SELECT * INTO hold FROM public.wf_gate_hold(r.id);
    IF hold.gate_code IS NULL THEN
      g := substr(r.lock_reason, length('gate_closed:') + 1);
      IF public.wf_open_locked(r.id, 'gate ' || g || ' is open') THEN n := n + 1; END IF;
    END IF;
  END LOOP;
  RETURN n;
END $function$;

CREATE OR REPLACE FUNCTION public.dash_build_facts(p_ref date, p_scope integer[], p_region integer, p_cluster text, p_scenario text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE live boolean := (p_ref = public.cal_today());
BEGIN
  DROP TABLE IF EXISTS _dsite; DROP TABLE IF EXISTS _dbase; DROP TABLE IF EXISTS _dms;
  CREATE TEMP TABLE _dsite ON COMMIT DROP AS
    SELECT s.id, s.site_code, s.region_id, c.cluster_code, s.delivery_scenario::text AS scenario, s.workflow_version_id AS wf,
           (s.overall_status = 'cancelled') AS cancelled,
           NULL::text AS status, NULL::integer AS cur_seq, NULL::text AS cur_code
    FROM public.sites s LEFT JOIN public.clusters c ON c.id = s.cluster_id
    WHERE s.is_active AND (p_scope IS NULL OR s.region_id = ANY (p_scope)) AND (p_region IS NULL OR s.region_id = p_region)
      AND (p_cluster IS NULL OR c.cluster_code = p_cluster) AND (p_scenario IS NULL OR s.delivery_scenario::text = p_scenario);
  CREATE UNIQUE INDEX ON _dsite (id);

  CREATE TEMP TABLE _dbase ON COMMIT DROP AS
    SELECT DISTINCT ON (be.site_id, be.milestone_code) be.site_id, be.milestone_code AS code, be.baseline_date AS base
    FROM public.baseline_entries be JOIN public.baseline_versions bv ON bv.id = be.version_id AND bv.status = 'approved'
    WHERE be.site_id IN (SELECT id FROM _dsite)
    ORDER BY be.site_id, be.milestone_code, bv.version DESC;
  CREATE UNIQUE INDEX ON _dbase (site_id, code);

  CREATE TEMP TABLE _dms ON COMMIT DROP AS
    WITH raw AS (
      SELECT s.id AS site_id, s.wf, sd.code, sd.seq, sd.stream_code,
        CASE WHEN t.id IS NULL OR t.state IN ('na', 'skipped') OR t.is_na THEN 'na'
             WHEN t.state = 'approved' AND coalesce(t.actual_date, t.approved_date) <= p_ref THEN 'done'
             ELSE 'open' END AS state,
        CASE WHEN t.state = 'approved' AND coalesce(t.actual_date, t.approved_date) <= p_ref THEN coalesce(t.actual_date, t.approved_date) END AS d,
        b.base
      FROM _dsite s
      JOIN public.stage_definitions sd ON sd.workflow_id = s.wf AND sd.is_active
      LEFT JOIN public.task_definitions td ON td.stage_id = sd.id AND td.is_milestone_task
      LEFT JOIN public.task_instances t ON t.site_id = s.id AND t.task_def_id = td.id AND t.instance_no = 1
      LEFT JOIN _dbase b ON b.site_id = s.id AND b.code = sd.code
    ), prev AS (
      SELECT r.*,
        max(r.seq) FILTER (WHERE r.state <> 'na') OVER w AS prev_app, max(r.seq) FILTER (WHERE r.state = 'done') OVER w AS prev_done
      FROM raw r WINDOW w AS (PARTITION BY r.site_id ORDER BY r.seq ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING)
    )
    SELECT p.site_id, p.code, p.seq, p.stream_code, p.state, p.d, p.base,
      CASE WHEN p.state = 'done' AND p.base IS NOT NULL THEN (SELECT cb.wd FROM _dcal cb WHERE cb.d = p.d) - (SELECT ca.wd FROM _dcal ca WHERE ca.d = p.base) END AS var_wd,
      (p.prev_app IS NOT DISTINCT FROM p.prev_done) AS gate_open,
      (live AND p.state = 'open' AND (p.prev_app IS NOT DISTINCT FROM p.prev_done) AND bl.site_id IS NOT NULL) AS blocked
    FROM prev p LEFT JOIN (
      SELECT DISTINCT gs.site_id, g.to_code, g.workflow_id FROM public.site_gate_state gs JOIN public.phase_gate_rules g ON g.link_code = gs.gate_code AND g.is_active
      WHERE NOT gs.is_open AND gs.site_id IN (SELECT id FROM _dsite)) bl ON bl.site_id = p.site_id AND bl.to_code = p.code AND bl.workflow_id = p.wf;
  CREATE INDEX ON _dms (site_id, seq);
  ANALYZE _dsite;
  ANALYZE _dms;

  UPDATE _dsite s SET status = x.status, cur_seq = x.cur_seq, cur_code = x.cur_code
  FROM (
    SELECT s2.id,
      CASE WHEN s2.cancelled THEN 'cancelled'
           WHEN coalesce(f.final_done, false) THEN 'completed'
           WHEN h.sdate IS NOT NULL AND (h.rdate IS NULL OR h.sdate > h.rdate) THEN 'on_hold'
           WHEN coalesce(f.any_done, false) OR coalesce(ta.any_approved, false) THEN 'in_progress'   -- 0122: or any task approved by the reference date
           ELSE 'not_started' END AS status,
      f.cur_seq, f.cur_code
    FROM _dsite s2
    LEFT JOIN (SELECT m.site_id, bool_or(m.state = 'done') AS any_done, max(m.seq) FILTER (WHERE m.state = 'done') AS cur_seq,
                      (array_agg(m.code ORDER BY m.seq DESC) FILTER (WHERE m.state = 'done'))[1] AS cur_code,
                      coalesce(bool_or(m.state = 'done') FILTER (WHERE m.seq = mx.seq), false) AS final_done
               FROM _dms m JOIN (SELECT site_id, max(seq) AS seq FROM _dms GROUP BY site_id) mx ON mx.site_id = m.site_id GROUP BY m.site_id) f ON f.site_id = s2.id
    LEFT JOIN (SELECT c.site_id, max(c.approval_date) FILTER (WHERE c.kind = 'suspension') AS sdate, max(c.approval_date) FILTER (WHERE c.kind = 'resumption') AS rdate
               FROM public.change_requests c WHERE c.status IN ('approved', 'applied') AND c.approval_date IS NOT NULL AND c.approval_date <= p_ref
                 AND c.site_id IN (SELECT id FROM _dsite) GROUP BY c.site_id) h ON h.site_id = s2.id
    LEFT JOIN (SELECT t.site_id, true AS any_approved FROM public.task_instances t   -- 0122
               WHERE t.site_id IN (SELECT id FROM _dsite) AND t.state = 'approved' AND NOT t.is_na AND coalesce(t.actual_date, t.approved_date) <= p_ref
               GROUP BY t.site_id) ta ON ta.site_id = s2.id
  ) x WHERE x.id = s.id;
END $function$;

CREATE OR REPLACE FUNCTION public.dash_build_items(p_ref date, p_ws uuid, p_excl boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE v_on boolean;
BEGIN
  v_on := coalesce((public.calc_setting('dashboard.site_complexity_weighting', 'true'::jsonb) #>> '{}')::boolean, true);
  PERFORM public.dash_build_wi(p_ws);
  DROP TABLE IF EXISTS _dic;
  CREATE TEMP TABLE _dic ON COMMIT DROP AS
    SELECT s.id AS site_id, w.act, w.item,
      count(*) FILTER (WHERE t.state NOT IN ('na', 'skipped') AND NOT t.is_na) AS applic,
      count(*) FILTER (WHERE t.state = 'approved' AND NOT t.is_na AND coalesce(t.actual_date, t.approved_date, t.updated_at::date) <= p_ref) AS done,
      count(*) FILTER (WHERE t.state NOT IN ('na', 'skipped') AND NOT t.is_na AND b.base IS NOT NULL AND b.base <= p_ref) AS planned,
      count(*) FILTER (WHERE t.state NOT IN ('na', 'skipped') AND NOT t.is_na AND b.base IS NOT NULL) AS plan_known,
      coalesce(sum(CASE WHEN public.progress_partial_credit() AND t.state NOT IN ('approved', 'na', 'skipped') AND NOT t.is_na AND t.levels_required > 0
        THEN least(t.current_level, t.levels_required)::numeric / t.levels_required END), 0) AS part
    FROM _dsite s
    JOIN _dwi w ON w.method = 'tasks' AND w.item IS NOT NULL AND w.iw > 0
    JOIN _dwt k ON k.item = w.item
    JOIN public.task_definitions td ON td.workflow_id = s.wf AND td.code = k.task_code
    JOIN public.task_instances t ON t.site_id = s.id AND t.task_def_id = td.id AND t.instance_no = 1 AND NOT (p_excl AND t.admin_override)
    LEFT JOIN _dbase b ON b.site_id = s.id AND b.code = w.plan
    WHERE NOT s.cancelled
    GROUP BY s.id, w.act, w.item;
  CREATE INDEX ON _dic (site_id);
  -- 0540: register-method items (LOE / apportioned effort). A schedule in its current period expects one approved record.
  DROP TABLE IF EXISTS _dcr;
  CREATE TEMP TABLE _dcr ON COMMIT DROP AS
    SELECT s.id AS site_id, w.act, w.item,
           count(*) FILTER (WHERE ev.in_period) AS applic,
           count(*) FILTER (WHERE ev.in_period AND ev.covered) AS done
    FROM _dsite s
    JOIN _dwi w ON w.method = 'register' AND w.item IS NOT NULL AND w.iw > 0 AND NOT w.central AND w.rkey IS NOT NULL
    JOIN LATERAL (
      SELECT e, (e ->> 'next_due')::date AS nd,
             CASE e ->> 'unit' WHEN 'week' THEN make_interval(weeks => (e ->> 'every')::int) ELSE make_interval(months => (e ->> 'every')::int) END AS step
      FROM jsonb_array_elements(coalesce((SELECT v.value -> 'schedules' FROM public.settings v WHERE v.key = 'pm.schedules'), '[]'::jsonb)) e
      WHERE coalesce((e ->> 'active')::boolean, true) AND e ->> 'register_key' = w.rkey AND e ->> 'site_id' = s.id::text
    ) sch ON TRUE
    CROSS JOIN LATERAL (SELECT (sch.nd <= p_ref OR sch.nd - sch.step <= p_ref) AS in_period,
        (sch.nd > p_ref AND EXISTS (SELECT 1 FROM public.register_records r
            WHERE r.register_key = w.rkey AND r.site_id = s.id AND r.is_current AND r.state = 'approved' AND r.approved_at IS NOT NULL
              AND r.approved_at::date >= (sch.nd - sch.step)::date AND r.approved_at::date <= p_ref
              AND (sch.e ->> 'record_type' IS NULL OR r.record_type = sch.e ->> 'record_type'))) AS covered) ev
    WHERE NOT s.cancelled
    GROUP BY s.id, w.act, w.item;
  INSERT INTO _dic (site_id, act, item, applic, done, planned, plan_known, part)
    SELECT site_id, act, item, applic, done, 0, 0, 0 FROM _dcr WHERE applic > 0 OR done > 0;
  DROP TABLE IF EXISTS _dcrc;
  CREATE TEMP TABLE _dcrc ON COMMIT DROP AS
    SELECT w.item,
           CASE WHEN count(*) FILTER (WHERE ev.in_period) > 0
                THEN least(1, count(*) FILTER (WHERE ev.in_period AND ev.covered)::numeric / count(*) FILTER (WHERE ev.in_period)) END AS pct
    FROM _dwi w
    JOIN LATERAL (
      SELECT e, (e ->> 'next_due')::date AS nd,
             CASE e ->> 'unit' WHEN 'week' THEN make_interval(weeks => (e ->> 'every')::int) ELSE make_interval(months => (e ->> 'every')::int) END AS step
      FROM jsonb_array_elements(coalesce((SELECT v.value -> 'schedules' FROM public.settings v WHERE v.key = 'pm.schedules'), '[]'::jsonb)) e
      WHERE coalesce((e ->> 'active')::boolean, true) AND e ->> 'register_key' = w.rkey AND e ->> 'site_id' IS NULL
    ) sch ON TRUE
    CROSS JOIN LATERAL (SELECT (sch.nd <= p_ref OR sch.nd - sch.step <= p_ref) AS in_period,
        (sch.nd > p_ref AND EXISTS (SELECT 1 FROM public.register_records r
            WHERE r.register_key = w.rkey AND r.site_id IS NULL AND r.is_current AND r.state = 'approved' AND r.approved_at IS NOT NULL
              AND r.approved_at::date >= (sch.nd - sch.step)::date AND r.approved_at::date <= p_ref
              AND (sch.e ->> 'record_type' IS NULL OR r.record_type = sch.e ->> 'record_type'))) AS covered) ev
    WHERE w.method = 'register' AND w.central AND w.iw > 0 AND w.rkey IS NOT NULL
    GROUP BY w.item;
  CREATE UNIQUE INDEX ON _dcrc (item);

  -- 0544: central items linked to warehouse source records: posted receipts over contracted quantity.
  DROP TABLE IF EXISTS _dcwh;
  CREATE TEMP TABLE _dcwh ON COMMIT DROP AS
    SELECT w.item,
           CASE WHEN c.contract > 0 THEN least(1, coalesce(r.received, 0) / c.contract) END AS pct
    FROM _dwi w
    CROSS JOIN LATERAL (SELECT sum(wi.contract_qty) AS contract FROM public.warehouse_items wi WHERE wi.progress_item_code = w.whcode AND wi.is_active) c
    LEFT JOIN LATERAL (SELECT sum(l.qty) AS received FROM public.warehouse_items wi
        JOIN public.wh_movement_lines l ON l.item_id = wi.id
        JOIN public.wh_movements m ON m.id = l.movement_id AND m.kind = 'receipt' AND m.status = 'posted'
        WHERE wi.progress_item_code = w.whcode AND wi.is_active) r ON true
    WHERE w.method = 'warehouse' AND w.central AND w.iw > 0 AND w.whcode IS NOT NULL;
  CREATE UNIQUE INDEX ON _dcwh (item);
  -- 0871: the coefficient map is project-wide and independent of the request's site set, so it is built once per
  -- transaction and key (weight set + setting) and shared by every dash_core call in the same transaction (0593 rebuilt
  -- it per call: ~60 ms, and dash_snapshot_take loops dash_core over the regions). The setting is read once per call
  -- into v_on (0593 called calc_setting per site row). Applicability is one pass over task_instances instead of one
  -- index probe per task definition. The coefficients are exactly the 0593 ones.
  CREATE TEMP TABLE IF NOT EXISTS _dscf_meta (k text PRIMARY KEY) ON COMMIT DROP;
  IF NOT EXISTS (SELECT 1 FROM _dscf_meta WHERE k = 'live|' || p_ws::text || '|' || v_on::text) THEN
    DROP TABLE IF EXISTS _dscf;
    CREATE TEMP TABLE _dscf ON COMMIT DROP AS
      WITH si AS (
        SELECT DISTINCT t.site_id, w.act, w.item, w.iw
        FROM public.task_instances t
        JOIN public.task_definitions td ON td.id = t.task_def_id
        JOIN public.sites s ON s.id = t.site_id AND td.workflow_id = s.workflow_version_id AND s.is_active AND s.overall_status IS DISTINCT FROM 'cancelled'
        JOIN _dwt k ON k.task_code = td.code
        JOIN _dwi w ON w.item = k.item AND w.method = 'tasks' AND w.item IS NOT NULL AND w.iw > 0
        WHERE t.state NOT IN ('na', 'skipped') AND NOT t.is_na
      ), sw AS (SELECT site_id, sum(iw) AS w FROM si GROUP BY site_id),
      av AS (SELECT avg(w) AS a FROM sw)
      SELECT sw.site_id,
             CASE WHEN NOT v_on OR av.a IS NULL OR av.a = 0 THEN 1::numeric
                  ELSE greatest(0.25, least(4::numeric, sw.w / av.a)) END AS coeff
      FROM sw CROSS JOIN av;
    CREATE UNIQUE INDEX ON _dscf (site_id);
    DELETE FROM _dscf_meta;
    INSERT INTO _dscf_meta (k) VALUES ('live|' || p_ws::text || '|' || v_on::text);
  END IF;
  PERFORM public.dash_build_manual(p_ref, NULL);
END $function$;

CREATE OR REPLACE FUNCTION public.dash_sec_closure(p_ref date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE out_ jsonb;
BEGIN
  WITH ms AS (
    SELECT m.site_id, bool_or(m.state = 'done') FILTER (WHERE m.code = 'MS9') AS hoto, bool_or(m.state = 'done') FILTER (WHERE m.code = 'MS10') AS closed
    FROM _dms m JOIN _dsite s ON s.id = m.site_id WHERE NOT s.cancelled GROUP BY m.site_id
  ), f AS (
    SELECT s.id AS site_id, s.site_code,
      coalesce(bool_or(td.code = 'B13' AND t.state = 'approved' AND coalesce(t.actual_date, t.approved_date) <= p_ref), false) AS cw_pac,
      coalesce(bool_or(td.code = 'B15' AND t.state = 'approved' AND coalesce(t.actual_date, t.approved_date) <= p_ref), false) AS cw_fac,
      coalesce(bool_or(td.code = 'B15' AND (t.state IN ('na', 'skipped') OR t.is_na)), false) AS cw_fac_na,
      max(t.sla_start_date) FILTER (WHERE td.code = 'B15') AS cw_dlp_end,
      coalesce(bool_or(td.code = 'D16' AND t.state = 'approved' AND coalesce(t.actual_date, t.approved_date) <= p_ref), false) AS te_pac,
      coalesce(bool_or(td.code = 'D18' AND t.state = 'approved' AND coalesce(t.actual_date, t.approved_date) <= p_ref), false) AS te_fac,
      coalesce(bool_or(td.code = 'D18' AND (t.state IN ('na', 'skipped') OR t.is_na)), false) AS te_fac_na,
      max(t.sla_start_date) FILTER (WHERE td.code = 'D18') AS te_dlp_end
    FROM _dsite s JOIN public.task_definitions td ON td.workflow_id = s.wf AND td.code IN ('B13', 'B15', 'D16', 'D18')
    JOIN public.task_instances t ON t.site_id = s.id AND t.task_def_id = td.id AND t.instance_no = 1
    WHERE NOT s.cancelled GROUP BY s.id, s.site_code
  ), cw AS (
    SELECT site_id, site_code, cw_dlp_end AS dlp_end, (cw_dlp_end IS NOT NULL AND cw_dlp_end <= p_ref) AS due, public.dash_wd(cw_dlp_end, p_ref) AS age FROM f WHERE cw_pac AND NOT cw_fac AND NOT cw_fac_na
  ), te AS (
    SELECT site_id, site_code, te_dlp_end AS dlp_end, (te_dlp_end IS NOT NULL AND te_dlp_end <= p_ref) AS due, public.dash_wd(te_dlp_end, p_ref) AS age FROM f WHERE te_pac AND NOT te_fac AND NOT te_fac_na
  ), c AS (
    SELECT count(*) FILTER (WHERE coalesce(hoto, false)) AS base, count(*) FILTER (WHERE coalesce(closed, false)) AS closed, count(*) AS active FROM ms
  )
  SELECT jsonb_build_object(
    'sites_total', c.base, 'sites_closed', c.closed, 'closed_pct', CASE WHEN c.base > 0 THEN round(c.closed * 100.0 / c.base, 2) ELSE 0 END,
    'active_sites', c.active, 'closed_pct_of_active', CASE WHEN c.active > 0 THEN round(c.closed * 100.0 / c.active, 2) ELSE 0 END,
    'pending_cw_fac', jsonb_build_object('count', (SELECT count(*) FROM cw WHERE due), 'not_due', (SELECT count(*) FROM cw WHERE NOT due),
        'avg_age_days', (SELECT round(avg(age), 1) FROM cw WHERE due), 'oldest_age_days', (SELECT max(age) FROM cw WHERE due),
        'sites', coalesce((SELECT jsonb_agg(jsonb_build_object('site_id', x.site_id, 'site_code', x.site_code, 'age_days', x.age) ORDER BY x.age DESC, x.site_code) FROM (SELECT * FROM cw WHERE due ORDER BY age DESC, site_code LIMIT 10) x), '[]'::jsonb)),
    'pending_te_fac', jsonb_build_object('count', (SELECT count(*) FROM te WHERE due), 'not_due', (SELECT count(*) FROM te WHERE NOT due),
        'avg_age_days', (SELECT round(avg(age), 1) FROM te WHERE due), 'oldest_age_days', (SELECT max(age) FROM te WHERE due),
        'sites', coalesce((SELECT jsonb_agg(jsonb_build_object('site_id', x.site_id, 'site_code', x.site_code, 'age_days', x.age) ORDER BY x.age DESC, x.site_code) FROM (SELECT * FROM te WHERE due ORDER BY age DESC, site_code LIMIT 10) x), '[]'::jsonb))
  ) INTO out_ FROM c;
  RETURN out_;
END $function$;

CREATE OR REPLACE FUNCTION public.hgd_evidence(p_site uuid, p_workflow uuid, p_start uuid[], OUT code text, OUT actual_date date)
 RETURNS record
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT ud.code, u.actual_date
  FROM public.hgd_after_defs(p_workflow, p_start) a
  JOIN public.task_instances u ON u.site_id = p_site AND u.task_def_id = a AND u.instance_no = 1
  JOIN public.task_definitions ud ON ud.id = u.task_def_id
  WHERE u.state = 'approved' AND u.actual_date IS NOT NULL
  ORDER BY u.actual_date, ud.code COLLATE "C" LIMIT 1
$function$;

CREATE OR REPLACE FUNCTION public.hms_apply_type_rules(p_site uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  s public.sites%ROWTYPE; t record; x record; cur_state text; cur_reason text; before jsonb; hold record; opened boolean;
  changed jsonb := '[]'::jsonb; kept jsonb := '[]'::jsonb; unknown jsonb := '[]'::jsonb; was_busy text := coalesce(current_setting('pmis.calc_busy', true), '');
BEGIN
  SELECT * INTO s FROM public.sites WHERE id = p_site;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM set_config('pmis.calc_busy', '1', true);
  FOR t IN
    SELECT ti.id, td.code, td.id AS def_id FROM public.task_instances ti
    JOIN public.task_definitions td ON td.id = ti.task_def_id AND td.workflow_id = s.workflow_version_id
    JOIN public.stage_definitions sd ON sd.id = td.stage_id
    WHERE ti.site_id = p_site
      AND EXISTS (SELECT 1 FROM public.scenario_task_rules r WHERE r.workflow_id = s.workflow_version_id AND r.task_code = td.code AND r.is_active
                    AND r.rule = 'flag' AND r.flag_expr = 'hub_terminal')
    ORDER BY sd.seq, td.sort_order, td.code COLLATE "C"
  LOOP
    SELECT ti.state::text, ti.na_reason INTO cur_state, cur_reason FROM public.task_instances ti WHERE ti.id = t.id;
    SELECT * INTO x FROM public.site_task_rule(p_site, t.code);
    IF x.applies IS NULL THEN
      unknown := unknown || jsonb_build_array(jsonb_build_object('task_code', t.code, 'state', cur_state, 'reason', 'site_type_unknown'));
    ELSIF x.applies IS FALSE AND cur_state NOT IN ('na', 'skipped') THEN
      IF cur_state IN ('locked', 'open', 'entry') THEN
        before := public.wf_snap(t.id);
        UPDATE public.task_instances SET state = 'na', is_na = true, na_reason = left('applicability: ' || coalesce(x.rule_reason, x.source), 500),
          ball_in_court_user_id = NULL, lock_reason = NULL, version = version + 1, updated_at = now()
        WHERE id = t.id;
        INSERT INTO public.audit_log (action, entity_type, entity_id, site_id, region_id, before, after, reason, actor_id)
        VALUES ('task_applicability_na', 'task', t.id::text, s.id, s.region_id, before,
                public.wf_snap(t.id) || jsonb_build_object('source', x.source, 'rule', x.rule_reason, 'site_type', s.site_type), p_reason, public.app_actor());
        PERFORM public.wf_unlock_successors(t.id);
        changed := changed || jsonb_build_array(jsonb_build_object('task_code', t.code, 'from', cur_state, 'to', 'na', 'source', x.source));
      ELSE
        kept := kept || jsonb_build_array(jsonb_build_object('task_code', t.code, 'state', cur_state, 'reason', 'in_progress_or_approved'));
      END IF;
    ELSIF x.applies IS TRUE AND cur_state = 'na' AND starts_with(coalesce(cur_reason, ''), 'applicability:') THEN
      before := public.wf_snap(t.id);
      UPDATE public.task_instances SET state = 'locked', is_na = false, na_reason = NULL, current_level = 0, version = version + 1, updated_at = now() WHERE id = t.id;
      opened := false;
      IF NOT EXISTS (SELECT 1 FROM public.task_predecessors p2 JOIN public.task_instances pi ON pi.site_id = p_site AND pi.task_def_id = p2.predecessor_id AND pi.instance_no = 1
                     WHERE p2.task_def_id = t.def_id AND pi.state NOT IN ('approved', 'na', 'skipped')) THEN
        SELECT * INTO hold FROM public.wf_gate_hold(t.id);
        IF hold.gate_code IS NOT NULL THEN
          UPDATE public.task_instances SET lock_reason = 'gate_closed:' || hold.gate_code WHERE id = t.id;
        ELSE
          opened := public.wf_open_locked(t.id, 'applies again: ' || coalesce(x.source, ''));
        END IF;
      END IF;
      INSERT INTO public.audit_log (action, entity_type, entity_id, site_id, region_id, before, after, reason, actor_id)
      VALUES ('task_applicability_restore', 'task', t.id::text, s.id, s.region_id, before,
              public.wf_snap(t.id) || jsonb_build_object('source', x.source, 'exception_id', x.exception_id, 'site_type', s.site_type), p_reason, public.app_actor());
      changed := changed || jsonb_build_array(jsonb_build_object('task_code', t.code, 'from', 'na', 'to', CASE WHEN opened THEN 'open' ELSE 'locked' END, 'source', x.source));
    END IF;
  END LOOP;
  PERFORM set_config('pmis.calc_busy', was_busy, true);
  IF was_busy <> '1' AND jsonb_array_length(changed) > 0 THEN PERFORM public.calc_refresh_site(p_site); END IF;
  RETURN jsonb_build_object('site_id', p_site, 'changed', changed, 'kept', kept, 'unknown', unknown);
EXCEPTION WHEN OTHERS THEN
  PERFORM set_config('pmis.calc_busy', was_busy, true);
  RAISE;
END $function$;

CREATE OR REPLACE FUNCTION public.hns_mark_site(p_site uuid, p_actor uuid, p_reason text, p_catchup boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  s public.sites%ROWTYPE; t record; cur public.task_instances%ROWTYPE; before jsonb; oid uuid; ids uuid[]; i uuid; n int; rounds int := 0;
  marked jsonb := '[]'::jsonb; nodate jsonb; was_busy text := coalesce(current_setting('pmis.calc_busy', true), '');
  why constant text := 'historical load: no source';
BEGIN
  SELECT * INTO s FROM public.sites WHERE id = p_site;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF p_actor IS NULL OR NOT public.app_user_is_system_admin(p_actor) THEN
    RAISE EXCEPTION 'historical no source: only the System Admin of the historical load marks a task' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT public.hns_site_in_scope(p_site) THEN
    RETURN jsonb_build_object('site_id', p_site, 'in_scope', false, 'marked', '[]'::jsonb, 'milestones_without_date', '[]'::jsonb);
  END IF;
  LOOP
    rounds := rounds + 1;
    EXIT WHEN rounds > 5;
    n := 0; ids := ARRAY[]::uuid[];
    PERFORM set_config('pmis.calc_busy', '1', true);
    FOR t IN
      WITH RECURSIVE succ(anc, des) AS (
        SELECT tp.predecessor_id, tp.task_def_id FROM public.task_predecessors tp
        JOIN public.task_definitions d ON d.id = tp.task_def_id AND d.workflow_id = s.workflow_version_id
        UNION
        SELECT c.anc, tp.task_def_id FROM succ c JOIN public.task_predecessors tp ON tp.predecessor_id = c.des
      )
      SELECT ti.id, td.code, ev.code AS ev_code, ev.actual_date AS ev_date
      FROM public.task_instances ti
      JOIN public.task_definitions td ON td.id = ti.task_def_id AND td.workflow_id = s.workflow_version_id AND NOT td.is_milestone_task
      JOIN public.stage_definitions sd ON sd.id = td.stage_id
      CROSS JOIN LATERAL (
        SELECT ud.code, u.actual_date FROM succ c
        JOIN public.task_instances u ON u.site_id = ti.site_id AND u.task_def_id = c.des AND u.instance_no = 1
        JOIN public.task_definitions ud ON ud.id = u.task_def_id
        WHERE c.anc = ti.task_def_id AND u.state = 'approved' AND u.actual_date IS NOT NULL
        ORDER BY u.actual_date, ud.code COLLATE "C" LIMIT 1) ev
      WHERE ti.site_id = p_site AND ti.state IN ('locked', 'open', 'entry') AND NOT ti.is_na AND NOT ti.historical_no_source
        AND NOT EXISTS (SELECT 1 FROM public.register_records o WHERE o.task_id = ti.id AND o.state IN ('in_review', 'in_approval'))
        AND NOT EXISTS (SELECT 1 FROM public.admin_overrides o WHERE o.task_id = ti.id AND o.kind = 'historical_no_source_na' AND o.reverted_at IS NOT NULL)
      ORDER BY sd.seq, td.sort_order, td.code COLLATE "C"
    LOOP
      SELECT * INTO cur FROM public.task_instances WHERE id = t.id FOR UPDATE;
      CONTINUE WHEN cur.state NOT IN ('locked', 'open', 'entry') OR cur.is_na OR cur.historical_no_source;
      before := public.wf_snap(t.id);
      PERFORM public.hgd_mark('hns_task', t.id::text);
      UPDATE public.task_instances SET state = 'na', is_na = true, na_reason = why, historical_no_source = true, historical_no_source_at = now(), admin_override = true,
        ball_in_court_user_id = NULL, ball_in_court_group_id = NULL, ball_in_court_role_id = NULL, level_opened_at = NULL, lock_reason = NULL,
        version = version + 1, updated_at = now()
      WHERE id = t.id;
      PERFORM public.hgd_unmark('hns_task');
      INSERT INTO public.admin_overrides (entity, site_id, task_id, kind, reason, before, after, acted_by)
      VALUES ('task', p_site, t.id, 'historical_no_source_na', left(btrim(p_reason), 2000), jsonb_build_object('state', cur.state::text),
              jsonb_build_object('state', 'na', 'na_reason', why, 'evidence_task', t.ev_code, 'evidence_date', t.ev_date), p_actor)
      RETURNING id INTO oid;
      INSERT INTO public.workflow_steps (task_id, level, action, acted_by, note, admin_override, override_reason, stepup_verified, before_state, after_state, created_at)
      VALUES (t.id, greatest(cur.current_level, 1), 'admin_override', p_actor,
              left(why || ': no date in the historical Master file and ' || t.ev_code || ' is approved on ' || t.ev_date::text || ' (admin override)'
                   || CASE WHEN p_catchup THEN ', migration 0126' ELSE '' END, 2000),
              true, left(btrim(p_reason), 2000), NOT coalesce(p_catchup, false), cur.state, 'na', clock_timestamp());
      INSERT INTO public.audit_log (action, entity_type, entity_id, site_id, region_id, before, after, reason, actor_id, is_admin_override)
      VALUES ('task_historical_no_source_na', 'task', t.id::text, p_site, cur.region_id, before || jsonb_build_object('historical_no_source', false),
              public.wf_snap(t.id) || jsonb_build_object('historical_no_source', true, 'reason_code', 'historical_no_source', 'na_reason', why, 'task_code', t.code,
                'override_id', oid, 'evidence_task', t.ev_code, 'evidence_date', t.ev_date, 'catch_up', coalesce(p_catchup, false),
                'rule', 'no date in the historical Master file, and a later task of the workflow (a transitive successor) is approved with an actual date'),
              left(btrim(p_reason), 2000), p_actor, true);
      ids := ids || t.id;
      marked := marked || jsonb_build_array(jsonb_build_object('task_code', t.code, 'task_id', t.id, 'from', cur.state::text, 'evidence_code', t.ev_code, 'evidence_date', t.ev_date));
      n := n + 1;
    END LOOP;
    FOREACH i IN ARRAY ids LOOP PERFORM public.wf_unlock_successors(i); END LOOP;
    PERFORM set_config('pmis.calc_busy', was_busy, true);
    IF was_busy <> '1' THEN PERFORM public.calc_refresh_site(p_site); END IF;
    EXIT WHEN n = 0;
  END LOOP;
  -- the milestones that stay open with every predecessor done and no date among them (never invented: reported)
  SELECT coalesce(jsonb_agg(td.code ORDER BY sd.seq), '[]'::jsonb) INTO nodate
  FROM public.task_instances ti JOIN public.task_definitions td ON td.id = ti.task_def_id AND td.is_milestone_task
  JOIN public.stage_definitions sd ON sd.id = td.stage_id
  WHERE ti.site_id = p_site AND ti.state IN ('open', 'entry') AND sd.code NOT IN (SELECT jsonb_array_elements_text(public.calc_setting('calc.milestone_manual', '["MS4"]'::jsonb)))
    AND EXISTS (SELECT 1 FROM public.ms_evaluate(ti.id) e WHERE NOT e.ready AND jsonb_array_length(e.reasons) = 0);   -- nothing waits, and no date
  RETURN jsonb_build_object('site_id', p_site, 'in_scope', true, 'marked', marked, 'milestones_without_date', nodate);
END $function$;

CREATE OR REPLACE FUNCTION public.hns_restore_dated(p_rows jsonb, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE c record; n int := 0; by_code jsonb := '{}'::jsonb;
BEGIN
  FOR c IN
    SELECT DISTINCT ti.id, td.code
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_rows) = 'array' THEN p_rows ELSE '[]'::jsonb END) e
    JOIN public.sites s ON upper(s.site_code) = upper(btrim(e ->> 'site_code'))
    CROSS JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(e -> 'cells') = 'object' THEN e -> 'cells' ELSE '{}'::jsonb END) kv
    JOIN public.task_definitions td ON td.workflow_id = s.workflow_version_id AND td.code = split_part(kv.key, ':', 1)
    JOIN public.task_instances ti ON ti.site_id = s.id AND ti.task_def_id = td.id AND ti.instance_no = 1
    WHERE kv.key ~ '^[^:]+:actual_date$' AND (kv.value #>> '{}') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' AND ti.historical_no_source AND ti.state = 'na'
    ORDER BY td.code, ti.id
  LOOP
    IF public.hns_restore_task(c.id, p_reason, 'historical re-apply: the file now carries an actual date for this task', true) ->> 'outcome' = 'restored' THEN
      n := n + 1;
      by_code := jsonb_set(by_code, ARRAY[c.code], to_jsonb(coalesce((by_code ->> c.code)::int, 0) + 1));
    END IF;
  END LOOP;
  RETURN jsonb_build_object('restored', n, 'by_task', by_code);
END $function$;

CREATE OR REPLACE FUNCTION public.hns_restore_task(p_task uuid, p_reason text, p_why text, p_stepup boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  actor uuid := public.app_actor(); t public.task_instances%ROWTYPE; before jsonb; oid uuid; hold record; opened boolean := false;
BEGIN
  IF actor IS NULL OR NOT public.app_user_is_system_admin(actor) THEN
    RAISE EXCEPTION 'historical no source: only a System Admin restores the task' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO t FROM public.task_instances WHERE id = p_task FOR UPDATE;
  IF NOT FOUND OR NOT (t.state = 'na' AND t.historical_no_source) THEN
    RETURN jsonb_build_object('task_id', p_task, 'outcome', 'not_marked');
  END IF;
  UPDATE public.admin_overrides SET reverted_at = clock_timestamp(), reverted_by = actor, revert_reason = left(btrim(p_reason), 2000)
  WHERE task_id = p_task AND kind = 'historical_no_source_na' AND reverted_at IS NULL RETURNING id INTO oid;
  before := public.wf_snap(p_task);
  PERFORM public.hgd_mark('hns_restore', p_task::text);
  UPDATE public.task_instances SET state = 'locked', is_na = false, na_reason = NULL, current_level = 0, historical_no_source = false,
    version = version + 1, updated_at = now()
  WHERE id = p_task;
  PERFORM public.hgd_unmark('hns_restore');
  IF NOT EXISTS (SELECT 1 FROM public.task_predecessors p2 JOIN public.task_instances pi ON pi.site_id = t.site_id AND pi.task_def_id = p2.predecessor_id AND pi.instance_no = 1
                 WHERE p2.task_def_id = t.task_def_id AND pi.state NOT IN ('approved', 'na', 'skipped')) THEN
    SELECT * INTO hold FROM public.wf_gate_hold(p_task);
    IF hold.gate_code IS NOT NULL THEN
      UPDATE public.task_instances SET lock_reason = 'gate_closed:' || hold.gate_code WHERE id = p_task;
    ELSE
      opened := public.wf_open_locked(p_task, 'restored from N/A (historical load: no source)');
    END IF;
  END IF;
  INSERT INTO public.workflow_steps (task_id, level, action, acted_by, note, admin_override, override_reason, stepup_verified, before_state, after_state, created_at)
  VALUES (p_task, 1, 'override_revert', actor, left(p_why, 2000), true, left(btrim(p_reason), 2000), coalesce(p_stepup, false), 'na',
          (SELECT state FROM public.task_instances WHERE id = p_task), clock_timestamp());
  INSERT INTO public.audit_log (action, entity_type, entity_id, site_id, region_id, before, after, reason, actor_id, is_admin_override)
  VALUES ('task_historical_no_source_restore', 'task', p_task::text, t.site_id, t.region_id, before || jsonb_build_object('historical_no_source', true),
          public.wf_snap(p_task) || jsonb_build_object('historical_no_source', false, 'override_id', oid, 'opened', opened, 'why', p_why),
          left(btrim(p_reason), 2000), actor, true);
  PERFORM public.calc_refresh_site(t.site_id);
  RETURN jsonb_build_object('task_id', p_task, 'outcome', 'restored', 'override_id', oid, 'opened', opened);
END $function$;

CREATE OR REPLACE FUNCTION public.imp_stage_task_row(p_cols jsonb, p_row jsonb, p_task_site uuid, p_view integer[], p_imp integer[], p_edit integer[], p_mode text, p_hw_cutoff date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  actor uuid := public.app_actor(); rowerrs jsonb := '[]'::jsonb; pre jsonb := coalesce(p_row -> 'pre_errors', '[]'::jsonb); cells jsonb := coalesce(p_row -> 'cells', '{}'::jsonb);
  scode text := nullif(btrim(p_row ->> 'site_code'), ''); s public.sites%ROWTYPE; col record; v jsonb; cl jsonb; tc text; plain text; pe jsonb;
  order_codes text[] := ARRAY[]::text[]; pay jsonb := '{}'::jsonb; terr jsonb := '{}'::jsonb; twarn jsonb := '{}'::jsonb; items jsonb := '[]'::jsonb;
  p jsonb; e jsonb; w jsonb; diff jsonb; ti public.task_instances%ROWTYPE; tname text; action text; decision text; hold text; k text; nv jsonb; pend text; missing text[];
  eff_actual date; eff_start date; patch jsonb; j jsonb; item jsonb; cur date; have boolean; draft boolean := (p_mode = 'draft'); gate_msg text;
  hist boolean := (p_hw_cutoff IS NOT NULL);   -- 0085: the historical load: a missing value is a warning, never an error
  save_only boolean; pmiss text;
  hdo boolean := (p_hw_cutoff IS NOT NULL) AND public.hrf_staging();   -- 0125: the historical load approved directly (staged inside mi_apply_run)
  resend boolean; ovr boolean;                                          -- 0125
BEGIN
  IF scode IS NULL THEN
    rowerrs := rowerrs || jsonb_build_array(jsonb_build_object('column', 'Site ID', 'field', 'site_code', 'code', 'required', 'message', 'The Site ID is required.'));
  ELSE
    SELECT * INTO s FROM public.sites x WHERE upper(x.site_code) = upper(scode) AND public.app_region_check(x.region_id) AND public.imp_region_ok(p_view, x.region_id);
    IF NOT FOUND THEN
      rowerrs := rowerrs || jsonb_build_array(jsonb_build_object('column', 'Site ID', 'field', 'site_code', 'code', 'site_not_in_scope', 'message', 'Unknown site, or a site outside your regions.'));
    ELSIF p_task_site IS NOT NULL AND s.id <> p_task_site THEN
      rowerrs := rowerrs || jsonb_build_array(jsonb_build_object('column', 'Site ID', 'field', 'site_code', 'code', 'not_task_site',
        'message', 'This file was uploaded from a task: only the rows of the task''s site are accepted.'));
    END IF;
  END IF;
  IF jsonb_array_length(rowerrs) > 0 THEN
    RETURN jsonb_build_object('site_id', NULL, 'site_code', scode, 'region_id', NULL, 'row_errors', rowerrs || pre, 'items', '[]'::jsonb);
  END IF;

  FOR pe IN SELECT * FROM jsonb_array_elements(pre) LOOP
    SELECT c ->> 'task' INTO tc FROM jsonb_array_elements(p_cols) c WHERE c ->> 'code' = pe ->> 'field' LIMIT 1;
    IF tc IS NULL THEN rowerrs := rowerrs || jsonb_build_array(pe); CONTINUE; END IF;
    IF NOT (tc = ANY (order_codes)) THEN order_codes := order_codes || tc; END IF;
    terr := terr || jsonb_build_object(tc, coalesce(terr -> tc, '[]'::jsonb) || jsonb_build_array(pe));
  END LOOP;

  FOR col IN SELECT c ->> 'code' AS code, c ->> 'task' AS task, c ->> 'field' AS field, c ->> 'type' AS type, c -> 'options' AS options, c ->> 'header' AS header
             FROM jsonb_array_elements(p_cols) c
             WHERE c ->> 'kind' = 'task' AND NOT coalesce((c ->> 'derived')::boolean, false) LOOP
    v := cells -> col.code;
    IF v IS NULL THEN CONTINUE; END IF;
    cl := public.imp_clean_cell(col.type, col.options, v);
    IF cl IS NULL THEN CONTINUE; END IF;
    IF NOT (col.task = ANY (order_codes)) THEN order_codes := order_codes || col.task; END IF;
    IF cl ? 'error' THEN
      terr := terr || jsonb_build_object(col.task, coalesce(terr -> col.task, '[]'::jsonb)
                || jsonb_build_array(jsonb_build_object('column', col.header, 'field', col.code, 'code', cl ->> 'error', 'message', cl ->> 'message')));
    ELSE
      plain := regexp_replace(col.field, '^v:', '');
      pay := pay || jsonb_build_object(col.task, coalesce(pay -> col.task, '{}'::jsonb) || jsonb_build_object(plain, cl -> 'value'));
    END IF;
  END LOOP;

  FOR col IN SELECT c ->> 'code' AS code, c ->> 'task' AS task, c ->> 'field' AS field, c ->> 'header' AS header
             FROM jsonb_array_elements(p_cols) c
             WHERE c ->> 'kind' = 'task' AND coalesce((c ->> 'derived')::boolean, false)
               AND c ->> 'field' IN ('planned_date', 'planned_start', 'actual_start', 'actual_date', 'submitted_date', 'approved_date') LOOP
    v := cells -> col.code;
    IF v IS NULL THEN CONTINUE; END IF;
    cl := public.imp_clean_cell('date', NULL, v);
    IF cl IS NULL OR cl ? 'error' THEN CONTINUE; END IF;
    SELECT CASE col.field WHEN 'planned_date' THEN x.planned_date WHEN 'planned_start' THEN x.planned_start WHEN 'actual_start' THEN x.actual_start
                          WHEN 'actual_date' THEN x.actual_date WHEN 'submitted_date' THEN x.submitted_date ELSE x.approved_date END INTO cur
      FROM public.task_instances x JOIN public.task_definitions td ON td.id = x.task_def_id
      WHERE x.site_id = s.id AND td.code = col.task AND td.workflow_id = s.workflow_version_id;
    CONTINUE WHEN NOT FOUND;
    IF cur IS DISTINCT FROM (cl ->> 'value')::date THEN
      IF NOT (col.task = ANY (order_codes)) THEN order_codes := order_codes || col.task; END IF;
      twarn := twarn || jsonb_build_object(col.task, coalesce(twarn -> col.task, '[]'::jsonb)
                || jsonb_build_array(jsonb_build_object('column', col.header, 'field', col.code, 'code', 'calculated_column', 'message', 'Calculated or register-owned column: the value is not read.')));
    END IF;
  END LOOP;

  FOREACH tc IN ARRAY order_codes LOOP
    p := coalesce(pay -> tc, '{}'::jsonb); e := coalesce(terr -> tc, '[]'::jsonb); w := coalesce(twarn -> tc, '[]'::jsonb);
    diff := '{}'::jsonb; action := 'update'; decision := 'pending'; hold := NULL; save_only := false; resend := false; ovr := false;   -- 0125
    SELECT x.* INTO ti FROM public.task_instances x JOIN public.task_definitions td ON td.id = x.task_def_id
      WHERE x.site_id = s.id AND td.code = tc AND td.workflow_id = s.workflow_version_id;
    have := FOUND;
    tname := CASE WHEN have THEN (SELECT d2.name_en FROM public.task_definitions d2 WHERE d2.id = ti.task_def_id) END;
    IF NOT have AND hist THEN
      -- 0085: the historical load keeps the rest of the row; this cell is not read
      w := w || jsonb_build_array(public.imp_task_note(p_cols, tc, 'actual_date', 'task_not_on_site', 'This task does not exist on this site (its scope or delivery scenario does not use it): the value is not read.'));
      action := 'unchanged';
    ELSIF NOT have THEN
      e := e || jsonb_build_array(public.imp_task_note(p_cols, tc, 'actual_date', 'task_not_on_site', 'This task does not exist on this site (its scope or delivery scenario does not use it).'));
      action := 'error';
    ELSE
      IF p ? 'planned_date' AND (p ->> 'planned_date')::date IS DISTINCT FROM ti.planned_date THEN
        diff := diff || jsonb_build_object('planned_date', jsonb_build_object('old', to_jsonb(ti.planned_date), 'new', p -> 'planned_date')); END IF;
      IF p ? 'actual_start' AND (p ->> 'actual_start')::date IS DISTINCT FROM ti.actual_start THEN
        diff := diff || jsonb_build_object('actual_start', jsonb_build_object('old', to_jsonb(ti.actual_start), 'new', p -> 'actual_start')); END IF;
      IF p ? 'actual_date' AND (p ->> 'actual_date')::date IS DISTINCT FROM ti.actual_date THEN
        diff := diff || jsonb_build_object('actual_date', jsonb_build_object('old', to_jsonb(ti.actual_date), 'new', p -> 'actual_date')); END IF;
      FOR k, nv IN SELECT * FROM jsonb_each(p) LOOP
        CONTINUE WHEN k IN ('planned_date', 'actual_start', 'actual_date');
        IF (ti.values -> k) IS DISTINCT FROM nv THEN diff := diff || jsonb_build_object(k, jsonb_build_object('old', ti.values -> k, 'new', nv)); END IF;
      END LOOP;

      -- 0125: in the historical load approved directly, a task that is not approved and already holds the values of the row (an earlier load or entry saved
      -- them) is still sent and approved when the row carries its actual date; and the Matrix entry holder (L1) does not stop the row (admin override)
      IF hdo AND NOT ti.is_na AND ti.state IN ('open', 'entry', 'locked') THEN
        resend := diff = '{}'::jsonb AND nullif(p ->> 'actual_date', '') IS NOT NULL;
        ovr := NOT (public.wf_is_eligible(ti.id, 'entry', actor) OR (public.app_user_is_system_admin(actor) AND NOT public.wf_has_holder(ti.id, 'entry')));
      END IF;
      IF jsonb_array_length(e) = 0 THEN
        IF diff = '{}'::jsonb AND NOT resend THEN   -- 0125
          action := 'unchanged';
        ELSIF hist AND (ti.is_na OR ti.state IN ('na', 'skipped', 'suspended', 'rejected', 'approved')) THEN
          -- 0085: the historical load keeps what GSDN Workspace holds; the value of the file is not read for this task
          w := w || jsonb_build_array(public.imp_task_note(p_cols, tc, 'actual_date', CASE WHEN ti.state = 'approved' THEN 'task_approved' ELSE 'task_not_open' END,
            'The task is ' || ti.state::text || ': the value of the file is not read (the task keeps its current value).'));
          action := 'unchanged'; diff := '{}'::jsonb;
        ELSIF ti.is_na OR ti.state IN ('na', 'skipped', 'suspended', 'rejected') THEN
          e := e || jsonb_build_array(public.imp_task_note(p_cols, tc, 'actual_date', 'task_not_open', 'The task is ' || ti.state::text || ': it takes no entry.'));
        ELSIF ti.state = 'approved' THEN
          e := e || jsonb_build_array(public.imp_task_note(p_cols, tc, 'actual_date', 'task_approved', 'The task is approved. An approved task is changed only by an admin reopening it.'));
        ELSIF NOT public.imp_region_ok(p_imp, ti.region_id) THEN
          e := e || jsonb_build_array(public.imp_task_note(p_cols, tc, 'actual_date', 'region_forbidden', 'You may not import in this region.'));
        ELSIF NOT public.imp_region_ok(p_edit, ti.region_id) THEN
          e := e || jsonb_build_array(public.imp_task_note(p_cols, tc, 'actual_date', 'action_forbidden', 'You may not edit tasks in this region.'));
        ELSIF NOT (public.wf_is_eligible(ti.id, 'entry', actor) OR (public.app_user_is_system_admin(actor) AND NOT public.wf_has_holder(ti.id, 'entry'))) AND NOT ovr THEN   -- 0125
          e := e || jsonb_build_array(public.imp_task_note(p_cols, tc, 'actual_date', 'not_entry_holder', 'You are not an entry holder (L1) of this task in the Matrix.'));
        ELSIF ti.state IN ('in_review', 'in_approval') THEN
          decision := 'pending_previous_approval'; hold := 'open_submission';
          w := w || jsonb_build_array(public.imp_task_note(p_cols, tc, 'actual_date', 'held_open_submission', 'The task is in ' || ti.state::text || ': the row waits until that submission is decided.'));
        ELSIF ti.state = 'locked' AND s.workflow_locks THEN   -- 0085: only a site whose workflow locks are on holds the row
          SELECT string_agg(pd.code, ', ' ORDER BY pd.code) INTO pend FROM public.task_predecessors tp
            JOIN public.task_definitions pd ON pd.id = tp.predecessor_id
            JOIN public.task_instances pi ON pi.site_id = ti.site_id AND pi.task_def_id = tp.predecessor_id AND pi.instance_no = 1
            WHERE tp.task_def_id = ti.task_def_id AND pi.state NOT IN ('approved', 'na', 'skipped');
          IF pend IS NOT NULL THEN
            decision := 'pending_previous_approval'; hold := 'predecessor_open';
            w := w || jsonb_build_array(public.imp_task_note(p_cols, tc, 'actual_date', 'held_predecessor', 'The row waits until ' || pend || ' is approved.'));
          ELSE
            -- Q208: held, never refused; the row is applied only when the uploader sends the batch again after the gate opens (every check runs again)
            gate_msg := CASE WHEN starts_with(coalesce(ti.lock_reason, ''), 'gate_closed:') THEN 'the gate ' || substr(ti.lock_reason, 13) || ' is not open yet'
                             ELSE coalesce(ti.lock_reason, 'the gate of its stage is not open yet') END;
            decision := 'pending_previous_approval'; hold := 'gate_locked';
            w := w || jsonb_build_array(public.imp_task_note(p_cols, tc, 'actual_date', 'held_gate_locked',
              'The task is locked: ' || gate_msg || ' (Q81). The row is kept; send the batch again once the gate opens (Q208).'));
          END IF;
        ELSE
          -- open or ongoing: the manual rules, by running the save on the real task inside a savepoint that is rolled back
          patch := public.imp_task_patch(p, diff);
          BEGIN
            PERFORM public.wf_save_entry(ti.id, NULL, patch);
            RAISE EXCEPTION 'imp:probe_done';
          EXCEPTION WHEN others THEN
            IF SQLERRM <> 'imp:probe_done' THEN
              j := public.imp_wf_json(SQLERRM);
              IF j ->> 'code' = 'validation_failed' THEN
                FOR item IN SELECT * FROM jsonb_array_elements(coalesce(j -> 'extra' -> 'errors', '[]'::jsonb)) LOOP
                  e := e || jsonb_build_array(public.imp_task_note(p_cols, tc, regexp_replace(item ->> 'path', '^/', ''), coalesce(item ->> 'code', 'invalid'), coalesce(item ->> 'message', 'Not valid.')));
                END LOOP;
              ELSIF j IS NOT NULL THEN
                e := e || jsonb_build_array(public.imp_task_note(p_cols, tc, 'actual_date', coalesce(j ->> 'code', 'row_failed'), public.imp_wf_message(j)));
              ELSE
                e := e || jsonb_build_array(public.imp_task_note(p_cols, tc, 'actual_date', 'row_failed', left(SQLERRM, 200)));
              END IF;
            END IF;
          END;
          IF jsonb_array_length(e) = 0 AND NOT draft THEN
            -- what the submit asks for (the same checks as the task screen): the actual date and the mandatory documents
            eff_actual := coalesce((p ->> 'actual_date')::date, ti.actual_date);
            IF eff_actual IS NULL AND hist THEN
              -- 0085: the historical load saves the values of the row without submitting the task (a warning, never an error)
              save_only := true;
              w := w || jsonb_build_array(public.imp_task_note(p_cols, tc, 'actual_date', 'missing_actual_date',
                'No actual date: the values of the row are saved and the task is not submitted (historical load).'));
            ELSIF eff_actual IS NULL THEN
              e := e || jsonb_build_array(public.imp_task_note(p_cols, tc, 'actual_date', 'actual_date_required',
                'The actual date is required: the task is submitted with its row, as on the task screen. Use Save Draft / Planning to save a plan only (Q206).'));
            END IF;
            missing := CASE WHEN save_only THEN ARRAY[]::text[] ELSE public.wf_missing_slots(ti.id) END;
            IF cardinality(missing) > 0 THEN
              IF p_hw_cutoff IS NOT NULL AND eff_actual IS NOT NULL AND eff_actual <= p_hw_cutoff THEN
                -- 0073 (Q462): a marked batch under the open waiver; the actual date is on or before the cutoff, so the documents are not asked for (every other check ran)
                w := w || jsonb_build_array(public.imp_task_note(p_cols, tc, 'actual_date', 'historical_no_documents', 'Missing document(s): ' || array_to_string(missing, ', ') ||
                  '. Accepted without documents under the historical-load waiver (the actual date is on or before ' || p_hw_cutoff::text || '); the task will be flagged.'));
              ELSE
                e := e || jsonb_build_array(public.imp_task_note(p_cols, tc, 'actual_date', 'mandatory_slots_missing', 'Missing document(s): ' || array_to_string(missing, ', ') || '. Upload them on the task first.'));
              END IF;
            END IF;
          END IF;
          -- Q209: a pending task is started with its actual start, never with today; a planning row (draft, no actual date) does not start it
          IF jsonb_array_length(e) = 0 AND ti.state IN ('open', 'locked') AND (NOT (draft OR save_only) OR p ? 'actual_start' OR p ? 'actual_date')
             AND public.imp_start_date(tc, p, ti) IS NULL AND hist AND coalesce((p ->> 'actual_date')::date, ti.actual_date) IS NOT NULL THEN
            -- 0085: the historical load starts the task on its actual date when the file has no actual start (a warning)
            w := w || jsonb_build_array(public.imp_task_note(p_cols, tc, 'actual_start', 'missing_actual_start',
              'No actual start: the actual date is used as the start of the task (historical load).'));
          ELSIF jsonb_array_length(e) = 0 AND ti.state IN ('open', 'locked') AND (NOT (draft OR save_only) OR p ? 'actual_start' OR p ? 'actual_date')
             AND public.imp_start_date(tc, p, ti) IS NULL THEN
            e := e || jsonb_build_array(public.imp_task_note(p_cols, tc, 'actual_start', 'actual_start_required',
              'The task is pending: type its Actual Start. GSDN Workspace never uses today as the start of an earlier piece of work (Q209).'));
          END IF;
        END IF;

        IF jsonb_array_length(e) = 0 AND action = 'update' AND (hist OR NOT s.workflow_locks) THEN
          -- 0085: a predecessor without an actual date while this task has one (a data gap: a warning)
          SELECT string_agg(pd.code, ', ' ORDER BY pd.code) INTO pmiss FROM public.task_predecessors tp
            JOIN public.task_definitions pd ON pd.id = tp.predecessor_id AND NOT pd.is_milestone_task
            JOIN public.task_instances pi ON pi.site_id = ti.site_id AND pi.task_def_id = tp.predecessor_id AND pi.instance_no = 1
            WHERE tp.task_def_id = ti.task_def_id AND pi.actual_date IS NULL AND NOT pi.is_na AND pi.state NOT IN ('approved', 'na', 'skipped')
              AND NOT coalesce((pay -> pd.code) ? 'actual_date', false);
          IF pmiss IS NOT NULL AND coalesce((p ->> 'actual_date')::date, ti.actual_date) IS NOT NULL THEN
            w := w || jsonb_build_array(public.imp_task_note(p_cols, tc, 'actual_date', 'missing_predecessor_date',
              'The predecessor ' || pmiss || ' has no actual date (missing data).'));
          END IF;
        END IF;
        IF jsonb_array_length(e) = 0 AND action = 'update' THEN
          eff_actual := coalesce((p ->> 'actual_date')::date, ti.actual_date);
          eff_start := coalesce((p ->> 'actual_start')::date, ti.actual_start);
          IF eff_start IS NOT NULL AND eff_actual IS NOT NULL AND eff_start > eff_actual THEN
            w := w || jsonb_build_array(public.imp_task_note(p_cols, tc, 'actual_date', 'date_order', 'The actual start is after the actual date.'));
          END IF;
          IF eff_actual IS NOT NULL AND ti.sla_start_date IS NOT NULL AND eff_actual < ti.sla_start_date THEN
            w := w || jsonb_build_array(public.imp_task_note(p_cols, tc, 'actual_date', 'sla_negative',
              'The actual date is before the SLA start (' || ti.sla_start_date::text || '): the duration is negative and raises a data-quality alert.'));
          ELSIF eff_actual IS NOT NULL AND ti.due_date IS NOT NULL AND eff_actual > ti.due_date THEN
            w := w || jsonb_build_array(public.imp_task_note(p_cols, tc, 'actual_date', 'sla_late', 'The actual date is after the SLA limit (' || ti.due_date::text || '): the task is late.'));
          END IF;
        END IF;
      END IF;
    END IF;
    IF jsonb_array_length(e) = 0 AND action = 'update' AND resend THEN   -- 0125
      w := w || jsonb_build_array(public.imp_task_note(p_cols, tc, 'actual_date', 'historical_resend',
        'The task already holds these values but is not approved: the row is sent and approved directly (historical load).'));
    END IF;
    IF jsonb_array_length(e) = 0 AND action = 'update' AND ovr THEN   -- 0125
      w := w || jsonb_build_array(public.imp_task_note(p_cols, tc, 'actual_date', 'historical_entry_override',
        'You are not an entry holder (L1) of this task in the Matrix: entered as the admin override of the historical direct approval (audited).'));
    END IF;
    IF jsonb_array_length(e) > 0 THEN action := 'error'; diff := '{}'::jsonb; decision := 'pending'; hold := NULL; END IF;
    items := items || jsonb_build_array(jsonb_build_object('task_code', tc, 'task_id', ti.id, 'name', tname, 'action', action, 'decision', decision, 'hold_reason', hold,
      'errors', e, 'warnings', w, 'diff', diff, 'payload', jsonb_build_object('fields', p) || CASE WHEN save_only THEN jsonb_build_object('save_only', true) ELSE '{}'::jsonb END, 'key', s.site_code || ' / ' || tc,
      'sig', CASE WHEN ti.id IS NOT NULL THEN 't:' || ti.id::text END));
  END LOOP;
  RETURN jsonb_build_object('site_id', s.id, 'site_code', s.site_code, 'region_id', s.region_id, 'row_errors', rowerrs, 'items', items);
END $function$;

CREATE OR REPLACE FUNCTION public.imp_submit_stream_rows(p_batch uuid, p_rows uuid[], p_stepup boolean, p_async boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  actor uuid := public.app_actor(); b public.import_batches%ROWTYPE; r public.import_batch_rows%ROWTYPE; t public.task_instances%ROWTYPE; submitted int := 0; saved int := 0;
  processed int := 0; held jsonb := '[]'::jsonb; failed jsonb := '[]'::jsonb; j jsonb; patch jsonb; st text; msg text; pend text; start_d date; draft boolean; flds jsonb;
  row_draft boolean;   -- 0085: a row of the historical load without an actual date is saved, not submitted
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO b FROM public.import_batches WHERE id = p_batch;
  draft := (b.mode = 'draft');
  FOR r IN SELECT * FROM public.import_batch_rows x WHERE x.batch_id = p_batch AND x.task_instance_id IS NOT NULL AND x.action = 'update'
             AND x.decision IN ('pending', 'pending_previous_approval') AND x.task_submitted_at IS NULL AND (p_rows IS NULL OR x.id = ANY (p_rows)) ORDER BY x.ord LOOP
    processed := processed + 1;
    BEGIN
      SELECT * INTO t FROM public.task_instances x WHERE x.id = r.task_instance_id FOR UPDATE;
      IF NOT FOUND OR NOT public.app_region_check(t.region_id) THEN
        RAISE EXCEPTION 'wf:not_found:{"detail": "The task does not exist or is not visible to you."}';
      END IF;
      IF t.state IN ('in_review', 'in_approval') THEN
        UPDATE public.import_batch_rows SET decision = 'pending_previous_approval', hold_reason = 'open_submission' WHERE id = r.id;
        held := held || jsonb_build_array(jsonb_build_object('row_id', r.id, 'row_no', r.row_no, 'key', r.row_key, 'reason', 'open_submission', 'record_id', NULL));
        CONTINUE;
      ELSIF t.state = 'locked' AND public.swl_site_locked(t.site_id) THEN   -- 0085: an open site never holds the row
        SELECT string_agg(pd.code, ', ' ORDER BY pd.code) INTO pend FROM public.task_predecessors tp
          JOIN public.task_definitions pd ON pd.id = tp.predecessor_id
          JOIN public.task_instances pi ON pi.site_id = t.site_id AND pi.task_def_id = tp.predecessor_id AND pi.instance_no = 1
          WHERE tp.task_def_id = t.task_def_id AND pi.state NOT IN ('approved', 'na', 'skipped');
        UPDATE public.import_batch_rows SET decision = 'pending_previous_approval', hold_reason = CASE WHEN pend IS NOT NULL THEN 'predecessor_open' ELSE 'gate_locked' END WHERE id = r.id;
        held := held || jsonb_build_array(jsonb_build_object('row_id', r.id, 'row_no', r.row_no, 'key', r.row_key,
          'reason', CASE WHEN pend IS NOT NULL THEN 'predecessor_open' ELSE 'gate_locked' END, 'record_id', NULL));
        CONTINUE;
      ELSIF t.state NOT IN ('open', 'entry', 'locked') THEN
        RAISE EXCEPTION 'wf:task_not_open:{"detail": "The task is no longer open for entry."}';
      END IF;

      flds := coalesce(r.payload -> 'fields', '{}'::jsonb);
      patch := public.imp_task_patch(flds, r.diff);
      PERFORM set_config('app.batch_row', r.id::text, true);
      row_draft := draft OR (b.historical_load AND coalesce((r.payload ->> 'save_only')::boolean, false));
      IF t.state IN ('open', 'locked') AND (NOT row_draft OR flds ? 'actual_start' OR flds ? 'actual_date') THEN
        start_d := public.imp_start_date(r.task_code, flds, t);
        IF start_d IS NULL AND b.historical_load THEN start_d := coalesce(nullif(flds ->> 'actual_date', '')::date, t.actual_date); END IF;   -- 0085 (warning missing_actual_start)
        IF start_d IS NULL THEN
          RAISE EXCEPTION 'wf:actual_start_required:{"detail": "The task is pending: type its Actual Start. GSDN Workspace never uses today as the start of an earlier piece of work (Q209)."}';
        END IF;
        PERFORM public.wf_start(t.id, NULL, start_d);
      END IF;
      PERFORM public.wf_save_entry(t.id, NULL, patch);
      IF row_draft THEN
        PERFORM set_config('app.batch_row', '', true);
        UPDATE public.import_batch_rows SET hold_reason = NULL, decision = 'saved', decided_by = actor, decided_at = now() WHERE id = r.id;
        saved := saved + 1;
        CONTINUE;
      END IF;
      -- 0092: the submit of a row approved directly right after sends no notice (no "task assigned" to L2, no "no holder" to the System Admins): see wf_notify
      -- 0129: the markers are rows of hgd_marks written here (definer code), never a session setting; hist_quiet also skips the notices of the successors that
      -- the direct approval opens on this site (task opened, no holder ...)
      IF b.historical_direct_approve THEN PERFORM public.hgd_mark('hda_quiet', t.id::text); PERFORM public.hgd_mark('hist_quiet', t.site_id::text); END IF;
      IF b.historical_load THEN   -- 0073 (Q462): the mandatory-document check can be waived for this row (see hw_row_waiver)
        PERFORM public.wf_complete_hw(t.id, NULL, 'submit', NULL, p_stepup, r.id);
      ELSE
        PERFORM public.wf_submit(t.id, NULL, NULL, p_stepup);
      END IF;
      IF b.historical_direct_approve THEN   -- 0092: a historical Master import batch marked for direct approval (read from the stored batch, never from the caller)
        PERFORM public.hda_approve_task(t.id, b.id, r.id, p_stepup);
        PERFORM public.hgd_unmark('hda_quiet'); PERFORM public.hgd_unmark('hist_quiet');   -- 0129
      END IF;
      PERFORM set_config('app.batch_row', '', true);
      SELECT x.state::text INTO st FROM public.task_instances x WHERE x.id = t.id;
      UPDATE public.import_batch_rows SET hold_reason = NULL, task_submitted_at = now(),
        decision = CASE WHEN st = 'approved' THEN 'approved' ELSE 'pending' END,
        decided_by = CASE WHEN st = 'approved' THEN actor END, decided_at = CASE WHEN st = 'approved' THEN now() END WHERE id = r.id;
      submitted := submitted + 1;
    EXCEPTION WHEN others THEN
      PERFORM set_config('app.batch_row', '', true);
      PERFORM public.hgd_unmark('hda_quiet'); PERFORM public.hgd_unmark('hist_quiet');   -- 0092, 0129
      IF SQLERRM LIKE 'wf:step_up_required%' THEN
        IF NOT coalesce(p_async, false) THEN RAISE; END IF;
        failed := failed || jsonb_build_array(jsonb_build_object('row_id', r.id, 'row_no', r.row_no, 'key', r.row_key, 'code', 'step_up_required',
          'message', 'This row is a final approval and needs a step-up: send the batch again after confirming your password.'));
        CONTINUE;
      END IF;
      j := public.imp_wf_json(SQLERRM);
      IF j IS NULL THEN
        INSERT INTO public.system_log (level, source, message, context, user_id)
        VALUES ('warn', 'template-check', 'import row could not be sent', jsonb_build_object('batch_id', p_batch, 'row_no', r.row_no, 'sqlstate', SQLSTATE, 'error', left(SQLERRM, 300)), actor);
      END IF;
      msg := CASE WHEN j IS NOT NULL THEN public.imp_wf_message(j, j ->> 'code') ELSE 'The task refused this row. See the System Log (template-check) for the technical reason.' END;
      UPDATE public.import_batch_rows SET action = 'error', decision = 'pending', task_submitted_at = NULL, hold_reason = NULL, diff = '{}'::jsonb,
        errors = jsonb_build_array(jsonb_build_object('column', coalesce(r.task_code, 'Task'), 'field', coalesce(r.task_code, 'task'), 'code', coalesce(j ->> 'code', 'row_failed'), 'message', left(msg, 300))) WHERE id = r.id;
      failed := failed || jsonb_build_array(jsonb_build_object('row_id', r.id, 'row_no', r.row_no, 'key', r.row_key, 'code', coalesce(j ->> 'code', 'row_failed'), 'message', left(msg, 300)));
    END;
  END LOOP;
  PERFORM set_config('app.batch_row', '', true);
  RETURN jsonb_build_object('submitted', submitted, 'saved', saved, 'processed', processed, 'held', held, 'failed', failed);
END $function$;

CREATE OR REPLACE FUNCTION public.mina_restore_task(p_task uuid, p_actor uuid, p_reason text, p_why text, p_stepup boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE t public.task_instances%ROWTYPE; before jsonb; oid uuid; hold record; opened boolean := false;
BEGIN
  IF p_actor IS NULL OR NOT public.app_user_is_system_admin(p_actor) THEN
    RAISE EXCEPTION 'Master import: only a System Admin restores the task' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO t FROM public.task_instances WHERE id = p_task FOR UPDATE;
  IF NOT FOUND OR NOT (t.state = 'na' AND t.master_na) THEN
    RETURN jsonb_build_object('task_id', p_task, 'outcome', 'not_marked');
  END IF;
  UPDATE public.admin_overrides SET reverted_at = clock_timestamp(), reverted_by = p_actor, revert_reason = left(btrim(p_reason), 2000)
  WHERE task_id = p_task AND kind = 'master_na' AND reverted_at IS NULL RETURNING id INTO oid;
  before := public.wf_snap(p_task);
  PERFORM public.hgd_mark('mina_restore', p_task::text);
  UPDATE public.task_instances SET state = 'locked', is_na = false, na_reason = NULL, current_level = 0, master_na = false,
    version = version + 1, updated_at = now()
  WHERE id = p_task;
  PERFORM public.hgd_unmark('mina_restore');
  IF NOT EXISTS (SELECT 1 FROM public.task_predecessors p2 JOIN public.task_instances pi ON pi.site_id = t.site_id AND pi.task_def_id = p2.predecessor_id AND pi.instance_no = 1
                 WHERE p2.task_def_id = t.task_def_id AND pi.state NOT IN ('approved', 'na', 'skipped')) THEN
    SELECT * INTO hold FROM public.wf_gate_hold(p_task);
    IF hold.gate_code IS NOT NULL THEN
      UPDATE public.task_instances SET lock_reason = 'gate_closed:' || hold.gate_code WHERE id = p_task;
    ELSE
      opened := public.wf_open_locked(p_task, 'restored from N/A (Master file)');
    END IF;
  END IF;
  INSERT INTO public.workflow_steps (task_id, level, action, acted_by, note, admin_override, override_reason, stepup_verified, before_state, after_state, created_at)
  VALUES (p_task, 1, 'override_revert', p_actor, left(p_why, 2000), true, left(btrim(p_reason), 2000), coalesce(p_stepup, false), 'na',
          (SELECT state FROM public.task_instances WHERE id = p_task), clock_timestamp());
  INSERT INTO public.audit_log (action, entity_type, entity_id, site_id, region_id, before, after, reason, actor_id, is_admin_override)
  VALUES ('task_master_na_restore', 'task', p_task::text, t.site_id, t.region_id, before || jsonb_build_object('master_na', true),
          public.wf_snap(p_task) || jsonb_build_object('master_na', false, 'override_id', oid, 'opened', opened, 'why', p_why),
          left(btrim(p_reason), 2000), p_actor, true);
  PERFORM public.calc_refresh_site(t.site_id);
  RETURN jsonb_build_object('task_id', p_task, 'outcome', 'restored', 'override_id', oid, 'opened', opened);
END $function$;

CREATE OR REPLACE FUNCTION public.ms_evaluate(p_task uuid, OUT ready boolean, OUT ms_date date, OUT reasons jsonb)
 RETURNS record
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  t public.task_instances%ROWTYPE; st record; g record; gate_rule public.phase_gate_rules%ROWTYPE; s public.sites%ROWTYPE; pr record; cand date; gd date;
BEGIN
  ready := false; reasons := '[]'::jsonb;
  SELECT * INTO t FROM public.task_instances WHERE id = p_task;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO s FROM public.sites WHERE id = t.site_id;
  SELECT sd.id, sd.code INTO st FROM public.task_definitions td JOIN public.stage_definitions sd ON sd.id = td.stage_id WHERE td.id = t.task_def_id;
  FOR pr IN
    SELECT pd.code, pi.state AS pstate, pi.actual_date AS pdate, pd.counts_toward_milestone AS counts
    FROM public.task_predecessors tp
    JOIN public.task_definitions pd ON pd.id = tp.predecessor_id
    JOIN public.task_instances pi ON pi.site_id = t.site_id AND pi.task_def_id = tp.predecessor_id AND pi.instance_no = 1
    WHERE tp.task_def_id = t.task_def_id
  LOOP
    IF pr.pstate NOT IN ('approved', 'na', 'skipped') THEN
      reasons := reasons || jsonb_build_array(jsonb_build_object('kind', 'predecessor_not_approved', 'ref_code', pr.code, 'message', 'Task ' || pr.code || ' is not approved yet.', 'count', NULL));
    ELSIF pr.pstate = 'approved' AND pr.counts AND pr.pdate IS NOT NULL THEN
      cand := greatest(cand, pr.pdate);
    END IF;
  END LOOP;
  IF jsonb_array_length(reasons) > 0 THEN RETURN; END IF;
  SELECT * INTO gate_rule FROM public.phase_gate_rules WHERE workflow_id = s.workflow_version_id AND to_code = st.code AND is_active LIMIT 1;
  IF FOUND THEN
    SELECT * INTO g FROM public.gate_eval(t.site_id, gate_rule.link_code);
    IF g.status = 'open' THEN gd := g.gate_date;
    ELSIF g.status = 'na' THEN gd := NULL;
    ELSE
      reasons := g.reasons;
      IF jsonb_array_length(reasons) = 0 THEN
        reasons := jsonb_build_array(jsonb_build_object('kind', 'gate_closed', 'ref_code', gate_rule.link_code, 'message', 'The gate ' || gate_rule.link_code || ' is not open.', 'count', NULL));
      END IF;
      RETURN;
    END IF;
  END IF;
  IF gd IS NOT NULL AND cand IS NOT NULL AND cand < gd
     AND st.code IN (SELECT jsonb_array_elements_text(public.calc_setting('calc.milestone_ge_gate', '[]'::jsonb))) THEN
    reasons := jsonb_build_array(jsonb_build_object('kind', 'condition_not_met', 'ref_code', gate_rule.link_code,
      'message', 'The latest condition date ' || cand::text || ' is before the gate date ' || gd::text || '.', 'count', NULL));
    RETURN;
  END IF;
  ms_date := greatest(gd, cand);
  ready := ms_date IS NOT NULL;
END $function$;

CREATE OR REPLACE FUNCTION public.nmw_mark_site(p_site uuid, p_backfill boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  t record; cur public.task_instances%ROWTYPE; before jsonb; oid uuid; marked jsonb := '[]'::jsonb;
  why constant text := 'no microwave on site (D6 MW antenna empty)';
  rs constant text := 'owner decision 2026-11-22: MW alignment (D8) does not apply to a site without microwave (the approved TE installation D6 has no MW antenna)';
BEGIN
  FOR t IN
    SELECT ti.id, td.code, d6.values -> 'mw_antenna' AS mw
    FROM public.task_instances ti
    JOIN public.task_definitions td ON td.id = ti.task_def_id AND td.code = 'D8' AND NOT td.is_milestone_task
    JOIN public.sites s ON s.id = ti.site_id AND s.workflow_version_id = td.workflow_id
    JOIN public.task_definitions d6d ON d6d.workflow_id = td.workflow_id AND d6d.code = 'D6'
    JOIN public.task_instances d6 ON d6.site_id = ti.site_id AND d6.task_def_id = d6d.id AND d6.instance_no = 1 AND d6.state = 'approved'
    WHERE ti.site_id = p_site AND ti.state IN ('locked', 'open') AND NOT ti.is_na AND NOT ti.no_microwave_na
      AND ti.actual_date IS NULL AND ti.actual_start IS NULL AND ti.submitted_date IS NULL AND ti.approved_date IS NULL
      AND public.nmw_blank(ti.values -> 'measured_rsl') AND public.nmw_blank(ti.values -> 'mw_rsl_dbm')
      AND public.nmw_mw_absent(d6.values -> 'mw_antenna')
      -- a gate holding D8 (its conditions, a stop work or a suspension) keeps it: the rule never steps past a gate
      AND coalesce(ti.lock_reason, '') NOT LIKE 'gate_closed:%'
      AND (SELECT h.gate_code FROM public.wf_gate_hold(ti.id) h) IS NULL
      -- D8 would open: every predecessor is done (the order D7 -> D8 -> D9 is kept)
      AND NOT EXISTS (SELECT 1 FROM public.task_predecessors p2 JOIN public.task_instances pi ON pi.site_id = ti.site_id AND pi.task_def_id = p2.predecessor_id AND pi.instance_no = 1
                      WHERE p2.task_def_id = ti.task_def_id AND pi.state NOT IN ('approved', 'na', 'skipped'))
      AND NOT EXISTS (SELECT 1 FROM public.register_records o WHERE o.task_id = ti.id AND o.state IN ('in_review', 'in_approval'))
      -- a task a person ever submitted, approved, rejected, reopened or reassigned keeps its human path
      AND NOT EXISTS (SELECT 1 FROM public.workflow_steps w WHERE w.task_id = ti.id AND w.action::text IN ('submit', 'approve', 'reject', 'reopen', 'reassign'))
      -- reverted by a System Admin: never marked again
      AND NOT EXISTS (SELECT 1 FROM public.admin_overrides o WHERE o.task_id = ti.id AND o.kind = 'no_microwave_na' AND o.reverted_at IS NOT NULL)
  LOOP
    SELECT * INTO cur FROM public.task_instances WHERE id = t.id FOR UPDATE;
    CONTINUE WHEN cur.state NOT IN ('locked', 'open') OR cur.is_na OR cur.no_microwave_na OR cur.actual_date IS NOT NULL;
    before := public.wf_snap(t.id);
    PERFORM public.hgd_mark('nmw_task', t.id::text);
    UPDATE public.task_instances SET state = 'na', is_na = true, na_reason = why, no_microwave_na = true, no_microwave_na_at = now(), admin_override = true,
      ball_in_court_user_id = NULL, ball_in_court_group_id = NULL, ball_in_court_role_id = NULL, level_opened_at = NULL, lock_reason = NULL,
      version = version + 1, updated_at = now()
    WHERE id = t.id;
    PERFORM public.hgd_unmark('nmw_task');
    INSERT INTO public.admin_overrides (entity, site_id, task_id, kind, reason, before, after, acted_by)
    VALUES ('task', p_site, t.id, 'no_microwave_na', rs, jsonb_build_object('state', cur.state::text),
            jsonb_build_object('state', 'na', 'na_reason', why, 'd6_mw_antenna', t.mw), NULL)
    RETURNING id INTO oid;
    INSERT INTO public.workflow_steps (task_id, level, action, acted_by, note, admin_override, override_reason, stepup_verified, before_state, after_state, created_at)
    VALUES (t.id, greatest(cur.current_level, 1), 'admin_override', NULL,
            left(why || ': the TE installation D6 is approved without an MW antenna (admin override by the rule of 2026-11-22)'
                 || CASE WHEN p_backfill THEN ', migration 0134' ELSE '' END, 2000),
            true, rs, false, cur.state, 'na', clock_timestamp());
    INSERT INTO public.audit_log (action, entity_type, entity_id, site_id, region_id, before, after, reason, actor_id, is_admin_override)
    VALUES ('task_no_microwave_na', 'task', t.id::text, p_site, cur.region_id, before || jsonb_build_object('no_microwave_na', false),
            public.wf_snap(t.id) || jsonb_build_object('no_microwave_na', true, 'reason_code', 'no_microwave_na', 'na_reason', why, 'task_code', t.code,
              'override_id', oid, 'd6_mw_antenna', t.mw, 'backfill', coalesce(p_backfill, false),
              'rule', 'MW alignment (D8) is N/A when the approved TE installation (D6) has no MW antenna (missing, blank, 0, No, N/A or None)'),
            rs, NULL, true);
    PERFORM public.wf_unlock_successors(t.id);
    marked := marked || jsonb_build_array(jsonb_build_object('task_code', t.code, 'task_id', t.id, 'from', cur.state::text, 'override_id', oid));
  END LOOP;
  RETURN marked;
END $function$;

CREATE OR REPLACE FUNCTION public.nmw_restore_task(p_task uuid, p_actor uuid, p_reason text, p_why text, p_stepup boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE t public.task_instances%ROWTYPE; before jsonb; oid uuid; hold record; opened boolean := false;
BEGIN
  IF p_actor IS NULL OR NOT public.app_user_is_system_admin(p_actor) THEN
    RAISE EXCEPTION 'no microwave: only a System Admin restores the task' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO t FROM public.task_instances WHERE id = p_task FOR UPDATE;
  IF NOT FOUND OR NOT (t.state = 'na' AND t.no_microwave_na) THEN
    RETURN jsonb_build_object('task_id', p_task, 'outcome', 'not_marked');
  END IF;
  UPDATE public.admin_overrides SET reverted_at = clock_timestamp(), reverted_by = p_actor, revert_reason = left(btrim(p_reason), 2000)
  WHERE task_id = p_task AND kind = 'no_microwave_na' AND reverted_at IS NULL RETURNING id INTO oid;
  before := public.wf_snap(p_task);
  PERFORM public.hgd_mark('nmw_restore', p_task::text);
  UPDATE public.task_instances SET state = 'locked', is_na = false, na_reason = NULL, current_level = 0, no_microwave_na = false,
    version = version + 1, updated_at = now()
  WHERE id = p_task;
  PERFORM public.hgd_unmark('nmw_restore');
  IF NOT EXISTS (SELECT 1 FROM public.task_predecessors p2 JOIN public.task_instances pi ON pi.site_id = t.site_id AND pi.task_def_id = p2.predecessor_id AND pi.instance_no = 1
                 WHERE p2.task_def_id = t.task_def_id AND pi.state NOT IN ('approved', 'na', 'skipped')) THEN
    SELECT * INTO hold FROM public.wf_gate_hold(p_task);
    IF hold.gate_code IS NOT NULL THEN
      UPDATE public.task_instances SET lock_reason = 'gate_closed:' || hold.gate_code WHERE id = p_task;
    ELSE
      opened := public.wf_open_locked(p_task, 'restored from N/A (no microwave on site)');
    END IF;
  END IF;
  INSERT INTO public.workflow_steps (task_id, level, action, acted_by, note, admin_override, override_reason, stepup_verified, before_state, after_state, created_at)
  VALUES (p_task, 1, 'override_revert', p_actor, left(p_why, 2000), true, left(btrim(p_reason), 2000), coalesce(p_stepup, false), 'na',
          (SELECT state FROM public.task_instances WHERE id = p_task), clock_timestamp());
  INSERT INTO public.audit_log (action, entity_type, entity_id, site_id, region_id, before, after, reason, actor_id, is_admin_override)
  VALUES ('task_no_microwave_na_restore', 'task', p_task::text, t.site_id, t.region_id, before || jsonb_build_object('no_microwave_na', true),
          public.wf_snap(p_task) || jsonb_build_object('no_microwave_na', false, 'override_id', oid, 'opened', opened, 'why', p_why),
          left(btrim(p_reason), 2000), p_actor, true);
  PERFORM public.calc_refresh_site(t.site_id);
  RETURN jsonb_build_object('task_id', p_task, 'outcome', 'restored', 'override_id', oid, 'opened', opened);
END $function$;

CREATE OR REPLACE FUNCTION public.site_data_gaps(p_site uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  WITH s AS (SELECT x.* FROM public.sites x WHERE x.id = p_site AND public.app_region_check(x.region_id)),
  t AS (
    SELECT jsonb_build_object('kind', 'missing_actual_date', 'task_code', td.code, 'successor_code', min(sd.code)) AS item, td.sort_order AS ord
    FROM s JOIN public.task_instances ti ON ti.site_id = s.id
    JOIN public.task_definitions td ON td.id = ti.task_def_id AND NOT td.is_milestone_task
    JOIN public.task_predecessors tp ON tp.predecessor_id = ti.task_def_id
    JOIN public.task_instances si ON si.site_id = s.id AND si.task_def_id = tp.task_def_id AND si.instance_no = 1 AND si.actual_date IS NOT NULL
    JOIN public.task_definitions sd ON sd.id = si.task_def_id
    WHERE ti.actual_date IS NULL AND NOT ti.is_na AND ti.state NOT IN ('approved', 'na', 'skipped')
    GROUP BY td.code, td.sort_order
  ), f AS (
    SELECT jsonb_build_object('kind', 'missing_field', 'field', 'delivery_scenario') AS item, -1 AS ord FROM s WHERE s.delivery_scenario IS NULL
  ), a AS (   -- 0087: approved as is by a System Admin while something was missing
    SELECT jsonb_build_object('kind', 'approved_incomplete', 'task_code', td.code, 'reasons', to_jsonb(ti.incomplete_reasons)) AS item, td.sort_order AS ord
    FROM s JOIN public.task_instances ti ON ti.site_id = s.id AND ti.incomplete AND ti.state = 'approved'
    JOIN public.task_definitions td ON td.id = ti.task_def_id
  )
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM s) THEN jsonb_build_object('count', 0, 'items', '[]'::jsonb)
         ELSE jsonb_build_object('count', (SELECT count(*) FROM (SELECT item FROM t UNION ALL SELECT item FROM f UNION ALL SELECT item FROM a) q),
                                 'items', coalesce((SELECT jsonb_agg(item ORDER BY ord) FROM (SELECT item, ord FROM t UNION ALL SELECT item, ord FROM f UNION ALL SELECT item, ord FROM a) q), '[]'::jsonb)) END
$function$;

CREATE OR REPLACE FUNCTION public.site_master_col_values(p_ord integer)
 RETURNS TABLE(site_id uuid, site_code text, value text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT s.id, s.site_code::text, nullif(btrim(v.val), '')
  FROM public.master_columns mc
  JOIN public.template_task_fields tf ON tf.master_col = mc.letter AND tf.is_active AND tf.field_key NOT LIKE 'r:%'
  JOIN public.task_definitions td ON td.code = tf.task_code
  JOIN public.sites s ON s.workflow_version_id = td.workflow_id AND s.is_active AND (tf.scenarios IS NULL OR s.delivery_scenario::text = ANY (tf.scenarios))
  JOIN public.task_instances ti ON ti.site_id = s.id AND ti.task_def_id = td.id AND ti.instance_no = 1
  LEFT JOIN public.external_parties ep ON ep.id = ti.external_party_id
  CROSS JOIN LATERAL (SELECT CASE tf.field_key
      WHEN 'planned_date' THEN ti.planned_date::text
      WHEN 'planned_start' THEN ti.planned_start::text
      WHEN 'actual_start' THEN ti.actual_start::text
      WHEN 'actual_date' THEN ti.actual_date::text
      WHEN 'submitted_date' THEN ti.submitted_date::text
      WHEN 'approved_date' THEN ti.approved_date::text
      WHEN 'external_party' THEN ep.name
      ELSE CASE WHEN tf.field_key LIKE 'v:%' THEN ti."values" ->> substr(tf.field_key, 3) END
    END AS val) v
  WHERE mc.ord = p_ord AND nullif(btrim(v.val), '') IS NOT NULL
  UNION ALL
  SELECT s.id, s.site_code::text, nullif(btrim(s.custom ->> fd.code), '')
  FROM public.master_columns mc
  JOIN public.field_definitions fd ON fd.entity_type::text = 'site' AND fd.is_active
    AND (fd.id = mc.source_field_id OR (fd.master_export_column = mc.letter AND mc.source_kind = 'not_tracked'))
  CROSS JOIN public.sites s
  WHERE mc.ord = p_ord AND s.is_active AND nullif(btrim(s.custom ->> fd.code), '') IS NOT NULL
$function$;

CREATE OR REPLACE FUNCTION public.site_status_derive(p_site uuid)
 RETURNS "OverallStatus"
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  WITH s AS (SELECT x.id, x.workflow_version_id AS wf FROM public.sites x WHERE x.id = p_site),
  ms AS (
    SELECT sd.seq, (t.id IS NOT NULL AND t.state = 'approved' AND NOT t.is_na AND coalesce(t.actual_date, t.approved_date) <= public.cal_today()) AS done
    FROM s JOIN public.stage_definitions sd ON sd.workflow_id = s.wf AND sd.is_active
    LEFT JOIN public.task_definitions td ON td.stage_id = sd.id AND td.is_milestone_task
    LEFT JOIN public.task_instances t ON t.site_id = s.id AND t.task_def_id = td.id AND t.instance_no = 1),
  h AS (
    SELECT max(c.approval_date) FILTER (WHERE c.kind = 'suspension') AS sdate, max(c.approval_date) FILTER (WHERE c.kind = 'resumption') AS rdate
    FROM public.change_requests c
    WHERE c.site_id = p_site AND c.status IN ('approved', 'applied') AND c.approval_date IS NOT NULL AND c.approval_date <= public.cal_today())
  SELECT (CASE
    WHEN coalesce((SELECT bool_or(ms.done) FROM ms WHERE ms.seq = (SELECT max(m2.seq) FROM ms m2)), false) THEN 'completed'
    WHEN coalesce((SELECT h.sdate IS NOT NULL AND (h.rdate IS NULL OR h.sdate > h.rdate) FROM h), false) THEN 'on_hold'
    WHEN coalesce((SELECT bool_or(ms.done) FROM ms), false)
      OR EXISTS (SELECT 1 FROM public.task_instances t WHERE t.site_id = p_site AND t.state = 'approved' AND NOT t.is_na
                   AND coalesce(t.actual_date, t.approved_date) <= public.cal_today()) THEN 'in_progress'
    ELSE 'not_started' END)::"OverallStatus"
$function$;

CREATE OR REPLACE FUNCTION public.stage_times_rows(p_regs integer[], p_site uuid, p_region integer)
 RETURNS TABLE(site_id uuid, region_id integer, stage_code text, seq integer, name_en text, name_ar text, started date, finished date, planned_start date, planned_end date, tasks integer, done integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT s.id, s.region_id, sd.code, sd.seq, sd.name_en, sd.name_ar,
         min(coalesce(t.actual_start, t.submitted_date, t.actual_date)) FILTER (WHERE NOT t.is_na) AS started,
         CASE WHEN count(*) FILTER (WHERE NOT t.is_na AND td.counts_toward_milestone) > 0
                   AND count(*) FILTER (WHERE NOT t.is_na AND td.counts_toward_milestone AND t.state <> 'approved') = 0
              THEN max(coalesce(t.approved_date, t.actual_date)) FILTER (WHERE NOT t.is_na) END AS finished,
         min(t.planned_start) FILTER (WHERE NOT t.is_na) AS planned_start, max(t.planned_date) FILTER (WHERE NOT t.is_na) AS planned_end,
         (count(*) FILTER (WHERE NOT t.is_na))::int AS tasks, (count(*) FILTER (WHERE NOT t.is_na AND t.state = 'approved'))::int AS done
    FROM public.sites s
    JOIN public.stage_definitions sd ON sd.workflow_id = s.workflow_version_id AND sd.is_active
    JOIN public.task_definitions td ON td.stage_id = sd.id AND td.is_active
    JOIN public.task_instances t ON t.site_id = s.id AND t.task_def_id = td.id AND t.instance_no = 1
   WHERE s.is_active AND s.overall_status IS DISTINCT FROM 'cancelled'
     AND (p_regs IS NULL OR s.region_id = ANY (p_regs)) AND (p_site IS NULL OR s.id = p_site) AND (p_region IS NULL OR s.region_id = p_region)
   GROUP BY s.id, s.region_id, sd.code, sd.seq, sd.name_en, sd.name_ar
$function$;

CREATE OR REPLACE FUNCTION public.swl_blocker(p_task uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE t public.task_instances%ROWTYPE; pend text; hold record;
BEGIN
  SELECT * INTO t FROM public.task_instances WHERE id = p_task;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT string_agg(pd.code, ',' ORDER BY pd.code) INTO pend FROM public.task_predecessors tp
    JOIN public.task_definitions pd ON pd.id = tp.predecessor_id
    JOIN public.task_instances pi ON pi.site_id = t.site_id AND pi.task_def_id = tp.predecessor_id AND pi.instance_no = 1
    WHERE tp.task_def_id = t.task_def_id AND pi.state NOT IN ('approved', 'na', 'skipped');
  IF pend IS NOT NULL THEN RETURN 'predecessor_open:' || pend; END IF;
  SELECT * INTO hold FROM public.wf_gate_hold(p_task);
  IF hold.gate_code IS NOT NULL THEN RETURN 'gate_closed:' || hold.gate_code; END IF;
  RETURN NULL;
END $function$;

CREATE OR REPLACE FUNCTION public.tpl_master_candidates(p_site uuid, p_letter text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE s public.sites%ROWTYPE; n int; out jsonb; k int; proj text;
BEGIN
  SELECT count(*) INTO n FROM public.template_task_fields f WHERE f.master_col = p_letter AND f.is_active;
  SELECT * INTO s FROM public.sites x WHERE x.id = p_site;
  -- the caller learns nothing about a site outside their regions
  IF NOT FOUND OR NOT public.app_region_check(s.region_id) THEN RETURN NULL; END IF;
  WITH c AS (
    SELECT f.task_code, f.field_key, f.projection, f.read_only, ti.id AS task_id
    FROM public.template_task_fields f
    JOIN public.task_definitions td ON td.code = f.task_code AND td.workflow_id = s.workflow_version_id
    JOIN public.task_instances ti ON ti.site_id = s.id AND ti.task_def_id = td.id AND ti.instance_no = 1
    WHERE f.master_col = p_letter AND f.is_active AND NOT ti.is_na AND ti.state::text NOT IN ('na', 'skipped')
      AND (f.scenarios IS NULL OR s.delivery_scenario::text = ANY (f.scenarios))
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('task', c.task_code, 'field', c.field_key, 'task_id', c.task_id, 'projection', c.projection, 'read_only', c.read_only)
           ORDER BY c.task_code COLLATE "C"), '[]'::jsonb), count(*), min(c.projection) FILTER (WHERE c.projection IS NOT NULL)
    INTO out, k, proj FROM c;
  RETURN jsonb_build_object('fields', n, 'candidates', out,
    'status', CASE WHEN n <= 1 THEN 'direct' WHEN k = 0 THEN 'none' WHEN k = 1 THEN 'single'
                   WHEN NOT EXISTS (SELECT 1 FROM jsonb_array_elements(out) x WHERE x ->> 'projection' IS NULL) THEN 'projection' ELSE 'ambiguous' END,
    'projection', proj);
END $function$;

CREATE OR REPLACE FUNCTION public.wf_apply_applicability_run(p_site uuid, p_reason text, p_fresh boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  s public.sites%ROWTYPE; t record; x record; y record; conf jsonb; changed jsonb := '[]'::jsonb; kept jsonb := '[]'::jsonb; before jsonb; hold record; opened boolean;
  cur_state text; cur_reason text; was_busy text := coalesce(current_setting('pmis.calc_busy', true), ''); na_ids uuid[] := ARRAY[]::uuid[];
  fresh boolean; n_before jsonb[] := ARRAY[]::jsonb[]; n_source text[] := ARRAY[]::text[]; n_rule text[] := ARRAY[]::text[];
BEGIN
  SELECT * INTO s FROM public.sites WHERE id = p_site FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.calc_err('not_found'); END IF;
  conf := public.scope_scenario_conflicts(p_site);
  IF jsonb_array_length(conf) > 0 THEN
    PERFORM public.calc_err('scope_scenario_conflict', jsonb_build_object('detail', 'The scenario and the scope flags disagree. Review them before the scope is applied.', 'conflicts', conf));
  END IF;
  PERFORM set_config('pmis.calc_busy', '1', true);
  -- 0074: a brand-new site (every task locked or open, nothing entered, nothing N/A yet) takes the fast way: the rules read only the site and its
  -- exceptions, never the state of another task, so every task is decided first, the N/A tasks are written in one statement with one audit row each
  -- (in the same order), and the successors are opened once at the end. Any other site takes the step-by-step way below, unchanged.
  fresh := p_fresh AND NOT EXISTS (SELECT 1 FROM public.task_instances ti WHERE ti.site_id = p_site AND ti.state NOT IN ('locked', 'open', 'entry'));
  IF fresh THEN
    FOR t IN
      SELECT ti.id, td.code, ti.state::text AS state FROM public.task_instances ti
      JOIN public.task_definitions td ON td.id = ti.task_def_id JOIN public.stage_definitions sd ON sd.id = td.stage_id
      WHERE ti.site_id = p_site ORDER BY sd.seq, td.sort_order, td.code COLLATE "C"
    LOOP
      SELECT * INTO x FROM public.site_task_rule(p_site, t.code);
      IF x.applies IS FALSE THEN
        na_ids := na_ids || t.id; n_before := n_before || public.wf_snap(t.id); n_source := n_source || x.source; n_rule := n_rule || x.rule_reason;
        changed := changed || jsonb_build_array(jsonb_build_object('task_code', t.code, 'from', t.state, 'to', 'na', 'source', x.source));
      END IF;
    END LOOP;
    IF cardinality(na_ids) > 0 THEN
      -- the clock of an N/A task is cleared here (sla_task_close finds nothing left to clear)
      UPDATE public.task_instances ti SET state = 'na', is_na = true, na_reason = left('applicability: ' || coalesce(u.rule_reason, u.source), 500),
        ball_in_court_user_id = NULL, lock_reason = NULL, version = ti.version + 1, updated_at = now(),
        due_date = NULL, sla_target_date = NULL, sla_start_date = NULL, sla_end_date = NULL, sla_elapsed_wd = NULL
      FROM unnest(na_ids, n_source, n_rule) AS u(id, source, rule_reason) WHERE ti.id = u.id;
      INSERT INTO public.audit_log (action, entity_type, entity_id, site_id, region_id, before, after, reason, actor_id)
      SELECT 'task_applicability_na', 'task', u.id::text, s.id, s.region_id, u.before,
             public.wf_snap(u.id) || jsonb_build_object('source', u.source, 'rule', u.rule_reason), p_reason, public.app_actor()
      FROM unnest(na_ids, n_before, n_source, n_rule) WITH ORDINALITY AS u(id, before, source, rule_reason, ord) ORDER BY u.ord;
    END IF;
  END IF;
  FOR t IN
    SELECT ti.id, td.code, td.id AS def_id FROM public.task_instances ti
    JOIN public.task_definitions td ON td.id = ti.task_def_id JOIN public.stage_definitions sd ON sd.id = td.stage_id
    WHERE ti.site_id = p_site AND NOT fresh ORDER BY sd.seq, td.sort_order, td.code COLLATE "C"
  LOOP
    SELECT ti.state::text, ti.na_reason INTO cur_state, cur_reason FROM public.task_instances ti WHERE ti.id = t.id;
    SELECT * INTO x FROM public.site_task_rule(p_site, t.code);
    IF x.applies IS FALSE AND cur_state NOT IN ('na', 'skipped') THEN
      IF cur_state IN ('locked', 'open', 'entry') THEN
        before := public.wf_snap(t.id);
        UPDATE public.task_instances SET state = 'na', is_na = true, na_reason = left('applicability: ' || coalesce(x.rule_reason, x.source), 500),
          ball_in_court_user_id = NULL, lock_reason = NULL, version = version + 1, updated_at = now()
        WHERE id = t.id;
        INSERT INTO public.audit_log (action, entity_type, entity_id, site_id, region_id, before, after, reason, actor_id)
        VALUES ('task_applicability_na', 'task', t.id::text, s.id, s.region_id, before,
                public.wf_snap(t.id) || jsonb_build_object('source', x.source, 'rule', x.rule_reason), p_reason, public.app_actor());
        PERFORM public.wf_unlock_successors(t.id);
        changed := changed || jsonb_build_array(jsonb_build_object('task_code', t.code, 'from', cur_state, 'to', 'na', 'source', x.source));
      ELSE
        kept := kept || jsonb_build_array(jsonb_build_object('task_code', t.code, 'state', cur_state, 'reason', 'in_progress_or_approved'));
      END IF;
    ELSIF x.applies IS TRUE AND cur_state = 'na' AND starts_with(coalesce(cur_reason, ''), 'applicability:') THEN
      before := public.wf_snap(t.id);
      UPDATE public.task_instances SET state = 'locked', is_na = false, na_reason = NULL, current_level = 0, version = version + 1, updated_at = now() WHERE id = t.id;
      opened := false;
      IF NOT EXISTS (SELECT 1 FROM public.task_predecessors p2 JOIN public.task_instances pi ON pi.site_id = p_site AND pi.task_def_id = p2.predecessor_id AND pi.instance_no = 1
                     WHERE p2.task_def_id = t.def_id AND pi.state NOT IN ('approved', 'na', 'skipped')) THEN
        SELECT * INTO hold FROM public.wf_gate_hold(t.id);
        IF hold.gate_code IS NOT NULL THEN
          UPDATE public.task_instances SET lock_reason = 'gate_closed:' || hold.gate_code WHERE id = t.id;
        ELSE
          opened := public.wf_open_locked(t.id, 'applies again: ' || coalesce(x.source, ''));
        END IF;
      END IF;
      INSERT INTO public.audit_log (action, entity_type, entity_id, site_id, region_id, before, after, reason, actor_id)
      VALUES ('task_applicability_restore', 'task', t.id::text, s.id, s.region_id, before,
              public.wf_snap(t.id) || jsonb_build_object('source', x.source, 'exception_id', x.exception_id), p_reason, public.app_actor());
      changed := changed || jsonb_build_array(jsonb_build_object('task_code', t.code, 'from', 'na', 'to', CASE WHEN opened THEN 'open' ELSE 'locked' END, 'source', x.source));
    END IF;
  END LOOP;
  IF fresh AND cardinality(na_ids) > 0 THEN
    FOR y IN
      SELECT ti.id,
        (SELECT pi.id FROM public.task_predecessors p3 JOIN public.task_instances pi ON pi.site_id = p_site AND pi.task_def_id = p3.predecessor_id AND pi.instance_no = 1
         WHERE p3.task_def_id = ti.task_def_id AND pi.id = ANY (na_ids) ORDER BY array_position(na_ids, pi.id) DESC LIMIT 1) AS trigger_id
      FROM public.task_instances ti JOIN public.task_definitions td ON td.id = ti.task_def_id JOIN public.stage_definitions sd ON sd.id = td.stage_id
      WHERE ti.site_id = p_site AND ti.state = 'locked'
        AND EXISTS (SELECT 1 FROM public.task_predecessors p1 JOIN public.task_instances pi ON pi.site_id = p_site AND pi.task_def_id = p1.predecessor_id AND pi.instance_no = 1
                    WHERE p1.task_def_id = ti.task_def_id AND pi.id = ANY (na_ids))
        AND NOT EXISTS (SELECT 1 FROM public.task_predecessors p2 JOIN public.task_instances pi ON pi.site_id = p_site AND pi.task_def_id = p2.predecessor_id AND pi.instance_no = 1
                        WHERE p2.task_def_id = ti.task_def_id AND pi.state NOT IN ('approved', 'na', 'skipped'))
      ORDER BY sd.seq, td.sort_order, td.code COLLATE "C"
    LOOP
      SELECT * INTO hold FROM public.wf_gate_hold(y.id);
      IF hold.gate_code IS NOT NULL THEN
        UPDATE public.task_instances SET lock_reason = 'gate_closed:' || hold.gate_code WHERE id = y.id AND lock_reason IS DISTINCT FROM 'gate_closed:' || hold.gate_code;
      ELSE
        PERFORM public.wf_open_locked(y.id, 'predecessor ' || public.wf_label(y.trigger_id) || ' approved');
      END IF;
    END LOOP;
  END IF;
  PERFORM set_config('pmis.calc_busy', was_busy, true);
  IF was_busy <> '1' THEN PERFORM public.calc_refresh_site(p_site); END IF;
  RETURN jsonb_build_object('site_id', p_site, 'changed', changed, 'kept', kept);
EXCEPTION WHEN OTHERS THEN
  PERFORM set_config('pmis.calc_busy', was_busy, true);
  RAISE;
END $function$;

CREATE OR REPLACE FUNCTION public.wf_milestone_auto_date(p_task uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  UPDATE public.task_instances t
     SET actual_date = x.d, updated_at = now()
    FROM (
      SELECT t0.id,
             max(x.actual_date) AS d,
             count(*) FILTER (WHERE x.state = 'approved') AS approved_cnt,
             count(*) AS applicable_cnt
        FROM public.task_instances t0
        JOIN public.task_definitions td ON td.id = t0.task_def_id AND td.is_milestone_task
        JOIN public.sites s ON s.id = t0.site_id
        JOIN public.workflow_definitions w ON w.id = s.workflow_version_id AND w.version >= 2
        JOIN public.task_predecessors p ON p.task_def_id = td.id
        JOIN public.task_instances x ON x.task_def_id = p.predecessor_id AND x.site_id = t0.site_id AND x.instance_no = 1
           AND x.state NOT IN ('na', 'skipped') AND NOT x.is_na
       WHERE t0.id = p_task
       GROUP BY t0.id
    ) x
   WHERE t.id = x.id
     AND x.applicable_cnt > 0
     AND x.approved_cnt = x.applicable_cnt
     AND x.d IS NOT NULL
     AND t.actual_date IS DISTINCT FROM x.d;
END $function$;

CREATE OR REPLACE FUNCTION public.wf_unlock_successors(p_task uuid)
 RETURNS uuid[]
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE t public.task_instances%ROWTYPE; s record; ids uuid[] := ARRAY[]::uuid[]; hold record;
BEGIN
  SELECT * INTO t FROM public.task_instances WHERE id = p_task;
  FOR s IN
    SELECT si.id FROM public.task_predecessors tp
    JOIN public.task_instances si ON si.site_id = t.site_id AND si.task_def_id = tp.task_def_id AND si.instance_no = 1 AND si.state = 'locked'
    WHERE tp.predecessor_id = t.task_def_id
      AND NOT EXISTS (SELECT 1 FROM public.task_predecessors p2
                      JOIN public.task_instances pi ON pi.site_id = t.site_id AND pi.task_def_id = p2.predecessor_id AND pi.instance_no = 1
                      WHERE p2.task_def_id = si.task_def_id AND pi.state NOT IN ('approved', 'na', 'skipped'))
    ORDER BY si.id
  LOOP
    SELECT * INTO hold FROM public.wf_gate_hold(s.id);
    IF hold.gate_code IS NOT NULL THEN
      UPDATE public.task_instances SET lock_reason = 'gate_closed:' || hold.gate_code
      WHERE id = s.id AND lock_reason IS DISTINCT FROM 'gate_closed:' || hold.gate_code;
      CONTINUE;
    END IF;
    IF public.wf_open_locked(s.id, 'predecessor ' || public.wf_label(p_task) || ' approved') THEN ids := ids || s.id; END IF;
  END LOOP;
  RETURN ids;
END $function$;

CREATE OR REPLACE FUNCTION public.site_merge_clashes(p_keep uuid, p_dup uuid, p_res jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE out jsonb := '[]'::jsonb; r record; m text; w text; nc boolean;
BEGIN
  FOR r IN
    SELECT 'task_instances'::text AS tbl, (k.task_def_id::text || CASE WHEN k.instance_no > 1 THEN '/' || k.instance_no::text ELSE '' END) AS key, td.code || ' ' || td.name_en AS label, k.id AS kid, d.id AS did, k.state::text AS ks, d.state::text AS ds,
           (k.state::text NOT IN ('locked', 'open', 'entry') OR k.actual_start IS NOT NULL OR k.actual_date IS NOT NULL OR k.submitted_date IS NOT NULL
            OR coalesce(k."values", '{}'::jsonb) <> '{}'::jsonb) AS kprog,
           (d.state::text NOT IN ('locked', 'open', 'entry') OR d.actual_start IS NOT NULL OR d.actual_date IS NOT NULL OR d.submitted_date IS NOT NULL
            OR coalesce(d."values", '{}'::jsonb) <> '{}'::jsonb) AS dprog,
           k.updated_at AS ku, d.updated_at AS du
      FROM public.task_instances k
      JOIN public.task_instances d ON d.task_def_id = k.task_def_id AND d.instance_no = k.instance_no AND d.site_id = p_dup
      JOIN public.task_definitions td ON td.id = k.task_def_id
     WHERE k.site_id = p_keep
    UNION ALL
    SELECT 'baseline_entries', k.version_id::text || '/' || k.milestone_code, k.milestone_code, k.id, d.id, coalesce(k.baseline_date::text, ''), coalesce(d.baseline_date::text, ''),
           k.baseline_date IS NOT NULL, d.baseline_date IS NOT NULL, NULL::timestamptz, NULL::timestamptz
      FROM public.baseline_entries k
      JOIN public.baseline_entries d ON d.version_id = k.version_id AND d.milestone_code = k.milestone_code AND d.site_id = p_dup
     WHERE k.site_id = p_keep
    ORDER BY 1, 3
  LOOP
    m := coalesce(nullif(btrim(coalesce((SELECT e ->> 'choice' FROM jsonb_array_elements(coalesce(p_res, '[]'::jsonb)) e
                                          WHERE e ->> 'table' = r.tbl AND e ->> 'key' = r.key LIMIT 1), '')), ''), 'progress');
    w := NULL; nc := false;
    IF m = 'keep' THEN w := 'keep';
    ELSIF m = 'duplicate' THEN w := 'duplicate';
    ELSIF m = 'newest' AND r.ku IS NOT NULL THEN w := CASE WHEN r.du > r.ku THEN 'duplicate' ELSE 'keep' END;
    ELSIF m = 'progress' THEN
      IF r.kprog AND r.dprog THEN nc := true; ELSIF r.dprog THEN w := 'duplicate'; ELSE w := 'keep'; END IF;
    ELSE nc := true; END IF;
    out := out || jsonb_build_object('table', r.tbl, 'key', r.key, 'label', r.label, 'keep_row', r.kid, 'duplicate_row', r.did, 'keep_state', r.ks, 'duplicate_state', r.ds,
      'keep_progress', r.kprog, 'duplicate_progress', r.dprog, 'method', m, 'winner', w, 'needs_choice', nc);
  END LOOP;
  RETURN out;
END $function$;

CREATE OR REPLACE FUNCTION public.admin_create_workflow_draft(p_from uuid, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
  INSERT INTO public.task_definitions (id, workflow_id, code, stage_id, sort_order, name_en, name_ar, has_documents, is_milestone_task, counts_toward_milestone, approval_levels, condition_rule, default_external_party, is_active, repeatable, reason, changed_by)
    SELECT t.new, nid, d.code, sm.new, d.sort_order, d.name_en, d.name_ar, d.has_documents, d.is_milestone_task, d.counts_toward_milestone, d.approval_levels, d.condition_rule, d.default_external_party, d.is_active, d.repeatable, p_reason, actor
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

  INSERT INTO public.audit_log (action, entity_type, entity_id, reason, after, is_admin_override, actor_id)
  VALUES ('workflow_draft_created', 'workflow_definition', nid::text, p_reason, jsonb_build_object('from', p_from, 'version', nv), true, actor);
  RETURN nid;
END $function$;

CREATE OR REPLACE FUNCTION public.wf_task_definitions_json(p_version integer, p_include_inactive boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE w uuid;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_version IS NULL THEN w := public.active_workflow_id(); ELSE SELECT id INTO w FROM public.workflow_definitions WHERE version = p_version; END IF;
  IF w IS NULL THEN RETURN NULL; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', td.id, 'code', td.code, 'name_en', td.name_en, 'name_ar', td.name_ar, 'stage_code', st.code, 'sort_order', td.sort_order,
      'predecessors', coalesce((SELECT jsonb_agg(pd.code ORDER BY pd.code) FROM public.task_predecessors tp JOIN public.task_definitions pd ON pd.id = tp.predecessor_id
                                 WHERE tp.task_def_id = td.id), '[]'::jsonb),
      'has_documents', td.has_documents, 'is_milestone_task', td.is_milestone_task, 'counts_toward_milestone', td.counts_toward_milestone,
      'approval_levels', td.approval_levels, 'condition_rule', td.condition_rule, 'default_external_party', td.default_external_party::text,
      'is_active', td.is_active, 'repeatable', td.repeatable, 'version', td.version) ORDER BY st.seq, td.sort_order, td.code)
    FROM public.task_definitions td JOIN public.stage_definitions st ON st.id = td.stage_id
    WHERE td.workflow_id = w AND (p_include_inactive OR td.is_active)), '[]'::jsonb);
END $function$;

CREATE OR REPLACE FUNCTION public.wfe_version_json(p_wf uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE w public.workflow_definitions%ROWTYPE; base integer;
BEGIN
  SELECT * INTO w FROM public.workflow_definitions WHERE id = p_wf;
  SELECT min(version) INTO base FROM public.workflow_definitions;
  RETURN public.wfe_summary_json(w) || jsonb_build_object(
    'can_edit', public.app_actor_is_admin('workflow_versions', 'edit') AND public.app_actor_region_filter('workflow_versions', 'edit') IS NULL,
    'can_publish', public.app_actor_is_admin('workflow_versions', 'administer') AND public.app_actor_region_filter('workflow_versions', 'administer') IS NULL,
    'milestones', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'code', s.code, 'seq', s.seq, 'name_en', s.name_en, 'name_ar', s.name_ar, 'is_active', s.is_active,
        'formula_kind', CASE WHEN EXISTS (SELECT 1 FROM public.stage_definitions b JOIN public.workflow_definitions bw ON bw.id = b.workflow_id AND bw.version = base WHERE b.code = s.code) THEN 'master' ELSE 'generic' END,
        'counts_in_project_status', s.counts_in_project_status, 'master_export_column', s.master_export_column, 'custom', s.custom) ORDER BY s.seq)
      FROM public.stage_definitions s WHERE s.workflow_id = p_wf), '[]'::jsonb),
    'gates', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'code', g.link_code, 'seq', g.seq, 'from_milestone', g.from_code, 'to_milestone', g.to_code, 'name_en', g.name_en, 'name_ar', g.name_ar, 'is_active', g.is_active,
        'conditions', CASE WHEN jsonb_typeof(g.conditions) = 'array' THEN g.conditions ELSE '[]'::jsonb END,
        'sla_min_wd', g.min_wd, 'sla_max_wd', g.max_wd, 'master_export_column', g.master_export_column, 'custom', g.custom) ORDER BY g.seq)
      FROM public.phase_gate_rules g WHERE g.workflow_id = p_wf), '[]'::jsonb),
    'placements', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'task_code', td.code, 'stage_code', st.code, 'sort_order', td.sort_order, 'name_en', td.name_en, 'name_ar', td.name_ar, 'is_active', td.is_active,
        'is_milestone_task', td.is_milestone_task, 'repeatable', td.repeatable, 'has_documents', td.has_documents, 'counts_toward_milestone', td.counts_toward_milestone, 'task_version', td.version,
        'predecessors', coalesce((SELECT jsonb_agg(pd.code ORDER BY pd.code) FROM public.task_predecessors tp JOIN public.task_definitions pd ON pd.id = tp.predecessor_id
                                  WHERE tp.task_def_id = td.id), '[]'::jsonb)) ORDER BY st.seq, td.sort_order, td.code)
      FROM public.task_definitions td JOIN public.stage_definitions st ON st.id = td.stage_id WHERE td.workflow_id = p_wf), '[]'::jsonb),
    'validation', public.wfe_validation(p_wf));
END $function$;

CREATE OR REPLACE VIEW public.site_master_values AS
SELECT x.site_id,
    x.ord,
    x.value,
    'site'::text AS kind,
    NULL::text AS register_key,
    'site'::text AS src_kind,
    NULL::text AS src_ref,
    NULL::uuid AS src_id,
    x.field AS src_field
   FROM ( SELECT s.id AS site_id,
            v.ord,
            v.value,
            v.field
           FROM (((sites s
             JOIN regions r ON ((r.id = s.region_id)))
             LEFT JOIN clusters c ON ((c.id = s.cluster_id)))
             CROSS JOIN LATERAL ( VALUES (2,s.site_code,'site_code'::text), (3,s.owner_site_id,'owner_site_id'::text), (4,s.name,'name'::text), (5,r.name_en,'region_id'::text), (6,s.sub_region,'sub_region'::text), (7,c.cluster_code,'cluster_id'::text), (8,(s.latitude)::text,'latitude'::text), (9,(s.longitude)::text,'longitude'::text), (10,s.site_type,'site_type'::text), (11,s.site_scenario,'site_scenario'::text), (12,s.uplink_site,'uplink_site'::text), (13,s.tower_owner,'tower_owner'::text), (14,s.existing_or_new,'existing_or_new'::text), (15,s.rt_or_gf,'rt_or_gf'::text), (16,s.tower_type,'tower_type'::text), (17,(s.tower_height_m)::text,'tower_height_m'::text), (19,(s.rf_survey_date)::text,'rf_survey_date'::text), (20,(s.acquisition_date)::text,'acquisition_date'::text), (24,s.project_phase,'project_phase'::text), (25,s.delivery_batch,'delivery_batch'::text), (26,(s.delivery_scenario)::text,'delivery_scenario'::text), (27,(s.scope_tower_erection)::text,'scope_tower_erection'::text), (28,(s.scope_site_adaption)::text,'scope_site_adaption'::text), (29,(s.scope_gecol_power)::text,'scope_gecol_power'::text), (30,(s.scope_hlc_fiber)::text,'scope_hlc_fiber'::text), (31,(s.scope_te_full)::text,'scope_te_full'::text), (32,(s.scope_te_ip_router_only)::text,'scope_te_ip_router_only'::text), (33,s.cw_delivery_model,'cw_delivery_model'::text), (180,s.current_milestone,'current_milestone'::text), (181,s.next_milestone,'next_milestone'::text), (182,(s.overall_status)::text,'overall_status'::text)) v(ord, value, field))
          WHERE s.is_active) x
UNION ALL
 SELECT t.site_id,
    t.ord,
        CASE
            WHEN bool_or((t.projection = 'latest'::text)) THEN max(t.value)
            ELSE min(t.value)
        END AS value,
    'task'::text AS kind,
    NULL::text AS register_key,
        CASE
            WHEN bool_or(t.is_milestone_task) THEN 'milestone'::text
            ELSE 'task'::text
        END AS src_kind,
    'task'::text AS src_ref,
        CASE
            WHEN bool_or((t.projection = 'latest'::text)) THEN (array_agg(t.task_id ORDER BY t.value DESC NULLS LAST, t.task_id))[1]
            ELSE (array_agg(t.task_id ORDER BY t.value, t.task_id))[1]
        END AS src_id,
        CASE
            WHEN bool_or((t.projection = 'latest'::text)) THEN (array_agg(t.field_key ORDER BY t.value DESC NULLS LAST, t.task_id))[1]
            ELSE (array_agg(t.field_key ORDER BY t.value, t.task_id))[1]
        END AS src_field
   FROM site_master_task_cells t
  GROUP BY t.site_id, t.ord
UNION ALL
 SELECT s.id AS site_id,
    mc.ord,
    rv.value,
    'register'::text AS kind,
    x.register_key,
    'register'::text AS src_kind,
    'register'::text AS src_ref,
    rv.id AS src_id,
    x.field_code AS src_field
   FROM ((((sites s
     JOIN task_definitions td ON ((td.workflow_id = s.workflow_version_id)))
     JOIN task_field_sources x ON (((x.task_code = td.code) AND x.is_active AND (x.master_col IS NOT NULL))))
     JOIN master_columns mc ON ((mc.letter = x.master_col)))
     LEFT JOIN LATERAL ( SELECT
                CASE
                    WHEN (x.field_code = 'external_party_id'::text) THEN ep.name
                    ELSE (rr.data ->> x.field_code)
                END AS value,
            rr.id
           FROM (register_records rr
             LEFT JOIN external_parties ep ON ((ep.id = rr.external_party_id)))
          WHERE ((rr.register_key = x.register_key) AND (rr.site_id = s.id) AND rr.is_current AND (rr.voided_at IS NULL) AND ((x.record_type IS NULL) OR (rr.record_type = x.record_type)))
          ORDER BY rr.version_no DESC
         LIMIT 1) rv ON (true))
  WHERE s.is_active
UNION ALL
 SELECT i.site_id,
    v.ord,
    v.value,
    'issue'::text AS kind,
    'issues'::text AS register_key,
    'register'::text AS src_kind,
    'register'::text AS src_ref,
    i.register_record_id AS src_id,
    v.field AS src_field
   FROM ((( SELECT DISTINCT ON (iss.site_id) iss.site_id,
            iss.title,
            iss.detail,
            iss.owner_text,
            iss.owner_id,
            iss.raised_date,
            iss.status,
            iss.register_record_id
           FROM issues iss
          ORDER BY iss.site_id, (iss.status = 'closed'::"RegisterStatus"), iss.raised_date DESC, iss.id) i
     LEFT JOIN users u ON ((u.id = i.owner_id)))
     CROSS JOIN LATERAL ( VALUES (183,i.title,'title'::text), (184,COALESCE(i.owner_text, u.display_name),'owner'::text), (185,(i.raised_date)::text,'raised_date'::text), (186,(i.status)::text,'status'::text), (187,i.detail,'detail'::text)) v(ord, value, field))
UNION ALL
 SELECT f.site_id,
    v.ord,
    v.value,
    'register'::text AS kind,
    'procurement'::text AS register_key,
    'register'::text AS src_kind,
    'register'::text AS src_ref,
    f.register_record_id AS src_id,
    v.field AS src_field
   FROM ((( SELECT DISTINCT ON (pr.site_id) pr.site_id,
            pr.party_id,
            pr.team_id,
            pr.register_record_id
           FROM procurement_records pr
          WHERE ((pr.scope = ANY (ARRAY['CW'::text, 'Tower Erection'::text, 'Site Adaption'::text])) AND (NOT COALESCE(proc_order_cancelled(pr.order_status), false)) AND (COALESCE(pr.order_status, ''::text) !~* '^\s*reject'::text) AND (NOT (EXISTS ( SELECT 1
                   FROM register_records rr
                  WHERE ((rr.id = pr.register_record_id) AND ((rr.state = 'voided'::text) OR (rr.voided_at IS NOT NULL)))))))
          ORDER BY pr.site_id, COALESCE(pr.po_wo_date, pr.pr_date), pr.id) f
     JOIN sites s ON (((s.id = f.site_id) AND s.is_active)))
     CROSS JOIN LATERAL ( VALUES (36,site_master_party_name(f.party_id),'party_id'::text), (37,site_master_team_name(f.team_id),'team_id'::text)) v(ord, value, field))
UNION ALL
 SELECT s.id AS site_id,
    75 AS ord,
        CASE
            WHEN ((s.scope_gecol_power)::text = 'na'::text) THEN 'N/A'::text
            WHEN (g.site_id IS NOT NULL) THEN
            CASE
                WHEN (((s.scope_gecol_power)::text = 'yes'::text) AND ((g.power_on_date >= '2020-01-01'::date) AND (g.power_on_date <= '2035-12-31'::date))) THEN 'Done'::text
                ELSE 'Pending'::text
            END
            WHEN ((s.scope_gecol_power)::text = 'yes'::text) THEN 'Pending'::text
            ELSE NULL::text
        END AS value,
    'register'::text AS kind,
    'gecol'::text AS register_key,
    'derived'::text AS src_kind,
        CASE
            WHEN (g.register_record_id IS NOT NULL) THEN 'register'::text
            ELSE NULL::text
        END AS src_ref,
    g.register_record_id AS src_id,
    'power_on_date'::text AS src_field
   FROM (sites s
     LEFT JOIN gecol_records g ON ((g.site_id = s.id)))
  WHERE (s.is_active AND (((s.scope_gecol_power)::text = ANY (ARRAY['na'::text, 'yes'::text])) OR (g.site_id IS NOT NULL)))
UNION ALL
 SELECT p.site_id,
    38 AS ord,
    (min(p.valid_from))::text AS value,
    'register'::text AS kind,
    'permits_hse'::text AS register_key,
    'register'::text AS src_kind,
    'register'::text AS src_ref,
    (array_agg(p.register_record_id ORDER BY p.valid_from, p.id))[1] AS src_id,
    'valid_from'::text AS src_field
   FROM (permit_records p
     JOIN sites s ON (((s.id = p.site_id) AND s.is_active)))
  WHERE ((p.permit_type = 'Access - CW'::text) AND (p.status = 'Approved'::text) AND (p.valid_from IS NOT NULL))
  GROUP BY p.site_id
UNION ALL
 SELECT s.id AS site_id,
    76 AS ord,
        CASE
            WHEN ((s.scope_hlc_fiber)::text = 'na'::text) THEN 'N/A'::text
            WHEN (h.site_id IS NOT NULL) THEN
            CASE
                WHEN (((s.scope_hlc_fiber)::text = 'yes'::text) AND ((h.installation_date >= '2020-01-01'::date) AND (h.installation_date <= '2035-12-31'::date))) THEN 'Done'::text
                ELSE 'Pending'::text
            END
            WHEN ((s.scope_hlc_fiber)::text = 'yes'::text) THEN 'Pending'::text
            ELSE NULL::text
        END AS value,
    'register'::text AS kind,
    'hlc'::text AS register_key,
    'derived'::text AS src_kind,
        CASE
            WHEN (h.register_record_id IS NOT NULL) THEN 'register'::text
            ELSE NULL::text
        END AS src_ref,
    h.register_record_id AS src_id,
    'installation_date'::text AS src_field
   FROM (sites s
     LEFT JOIN hlc_records h ON ((h.site_id = s.id)))
  WHERE (s.is_active AND (((s.scope_hlc_fiber)::text = ANY (ARRAY['na'::text, 'yes'::text])) OR (h.site_id IS NOT NULL)))
UNION ALL
 SELECT x.site_id,
    v.ord,
    v.value,
    'register'::text AS kind,
    'procurement'::text AS register_key,
    'derived'::text AS src_kind,
    NULL::text AS src_ref,
    NULL::uuid AS src_id,
    NULL::text AS src_field
   FROM (( SELECT s.id AS site_id,
            s.scope_tower_erection,
            s.scope_site_adaption,
            s.cw_delivery_model,
            ((s.scope_tower_erection IS NULL) OR (s.scope_site_adaption IS NULL) OR (s.scope_gecol_power IS NULL) OR (s.scope_hlc_fiber IS NULL) OR (s.scope_te_full IS NULL) OR (s.scope_te_ip_router_only IS NULL)) AS any_blank,
            ( SELECT count(*) AS count
                   FROM procurement_records pr
                  WHERE ((pr.site_id = s.id) AND (pr.scope = ANY (ARRAY['Tower Erection'::text, 'CW'::text])) AND (NOT COALESCE(proc_order_cancelled(pr.order_status), false)) AND (COALESCE(pr.order_status, ''::text) <> 'Rejected'::text) AND (pr.pr_date >= '2020-01-01'::date))) AS te_pr,
            ( SELECT count(*) AS count
                   FROM procurement_records pr
                  WHERE ((pr.site_id = s.id) AND (pr.scope = ANY (ARRAY['Site Adaption'::text, 'CW'::text])) AND (NOT COALESCE(proc_order_cancelled(pr.order_status), false)) AND (COALESCE(pr.order_status, ''::text) <> 'Rejected'::text) AND (pr.pr_date >= '2020-01-01'::date))) AS sa_pr,
            ( SELECT count(*) AS count
                   FROM procurement_records pr
                  WHERE ((pr.site_id = s.id) AND (pr.scope = ANY (ARRAY['Tower Erection'::text, 'CW'::text])) AND (NOT COALESCE(proc_order_cancelled(pr.order_status), false)) AND (COALESCE(pr.order_status, ''::text) <> 'Rejected'::text) AND (pr.po_wo_date >= '2020-01-01'::date))) AS te_po,
            ( SELECT count(*) AS count
                   FROM procurement_records pr
                  WHERE ((pr.site_id = s.id) AND (pr.scope = ANY (ARRAY['Site Adaption'::text, 'CW'::text])) AND (NOT COALESCE(proc_order_cancelled(pr.order_status), false)) AND (COALESCE(pr.order_status, ''::text) <> 'Rejected'::text) AND (pr.po_wo_date >= '2020-01-01'::date))) AS sa_po
           FROM sites s
          WHERE s.is_active) x
     CROSS JOIN LATERAL ( VALUES (34,
                CASE
                    WHEN x.any_blank THEN 'Pending'::text
                    WHEN (((x.scope_tower_erection = 'na'::"ScopeFlag") AND (x.scope_site_adaption = 'na'::"ScopeFlag")) OR (x.cw_delivery_model = 'In-House'::text)) THEN 'N/A'::text
                    WHEN (COALESCE(x.cw_delivery_model, ''::text) = ''::text) THEN 'Pending'::text
                    WHEN (((x.scope_tower_erection IS DISTINCT FROM 'yes'::"ScopeFlag") OR (x.te_pr > 0)) AND ((x.scope_site_adaption IS DISTINCT FROM 'yes'::"ScopeFlag") OR (x.sa_pr > 0))) THEN 'Done'::text
                    ELSE 'Pending'::text
                END), (35,
                CASE
                    WHEN x.any_blank THEN 'Pending'::text
                    WHEN ((x.scope_tower_erection = 'na'::"ScopeFlag") AND (x.scope_site_adaption = 'na'::"ScopeFlag")) THEN 'N/A'::text
                    WHEN (((x.scope_tower_erection IS DISTINCT FROM 'yes'::"ScopeFlag") OR (x.te_po > 0)) AND ((x.scope_site_adaption IS DISTINCT FROM 'yes'::"ScopeFlag") OR (x.sa_po > 0))) THEN 'Done'::text
                    ELSE 'Pending'::text
                END)) v(ord, value))
UNION ALL
 SELECT s.id AS site_id,
    mc.ord,
    to_char((COALESCE(ti.actual_date, ti.approved_date))::timestamp with time zone, 'YYYY-MM-DD'::text) AS value,
    'task'::text AS kind,
    NULL::text AS register_key,
    'milestone'::text AS src_kind,
    'task'::text AS src_ref,
    ti.id AS src_id,
        CASE
            WHEN (ti.actual_date IS NOT NULL) THEN 'actual_date'::text
            ELSE 'approved_date'::text
        END AS src_field
   FROM (((((sites s
     JOIN phase_gate_rules g ON (((g.workflow_id = s.workflow_version_id) AND g.is_active AND (g.master_export_column IS NOT NULL))))
     JOIN master_columns mc ON ((mc.letter = g.master_export_column)))
     JOIN stage_definitions sd ON (((sd.workflow_id = g.workflow_id) AND (sd.code = g.from_code) AND sd.is_active)))
     JOIN task_definitions td ON (((td.stage_id = sd.id) AND td.is_milestone_task)))
     JOIN task_instances ti ON (((ti.site_id = s.id) AND (ti.task_def_id = td.id) AND (ti.instance_no = 1) AND (ti.instance_no = 1) AND (ti.state = 'approved'::"TaskState"))))
  WHERE (s.is_active AND ((COALESCE(ti.actual_date, ti.approved_date) >= '2020-01-01'::date) AND (COALESCE(ti.actual_date, ti.approved_date) <= '2035-12-31'::date)))
UNION ALL
 SELECT c.site_id,
    18 AS ord,
    c.value,
    'register'::text AS kind,
    'as_built'::text AS register_key,
    'register'::text AS src_kind,
    'register'::text AS src_ref,
    c.id AS src_id,
    'configuration'::text AS src_field
   FROM (( SELECT DISTINCT ON (rr.site_id) rr.site_id,
            (rr.data ->> 'configuration'::text) AS value,
            rr.id
           FROM register_records rr
          WHERE ((rr.register_key = 'as_built'::text) AND (rr.record_type = 'te_part'::text) AND rr.is_current AND (rr.state = 'approved'::text) AND (rr.voided_at IS NULL) AND (NULLIF(btrim((rr.data ->> 'configuration'::text)), ''::text) IS NOT NULL))
          ORDER BY rr.site_id, rr.version_no DESC, rr.id) c
     JOIN sites s ON (((s.id = c.site_id) AND s.is_active)))
UNION ALL
 SELECT b.site_id,
    mc.ord,
    (b.baseline_date)::text AS value,
    'site'::text AS kind,
    NULL::text AS register_key,
    'baseline'::text AS src_kind,
    'baseline'::text AS src_ref,
    b.version_id AS src_id,
    b.milestone_code AS src_field
   FROM ((((( SELECT DISTINCT ON (be.site_id, be.milestone_code) be.site_id,
            be.milestone_code,
            be.baseline_date,
            be.version_id
           FROM (baseline_entries be
             JOIN baseline_versions bv ON (((bv.id = be.version_id) AND (bv.status = 'approved'::text))))
          ORDER BY be.site_id, be.milestone_code, bv.version DESC) b
     JOIN sites s ON (((s.id = b.site_id) AND s.is_active)))
     JOIN stage_definitions sd ON (((sd.workflow_id = s.workflow_version_id) AND (sd.code = b.milestone_code) AND (sd.master_export_column IS NOT NULL))))
     JOIN master_columns mm ON ((mm.letter = sd.master_export_column)))
     JOIN master_columns mc ON (((mc.ord = (mm.ord - 1)) AND (mc.source_kind = 'baseline'::text))))
  WHERE (b.baseline_date IS NOT NULL)
UNION ALL
 SELECT s.id AS site_id,
    v.ord,
    v.value,
    'task'::text AS kind,
    NULL::text AS register_key,
    'task'::text AS src_kind,
    'task'::text AS src_ref,
    ti.id AS src_id,
    v.field AS src_field
   FROM (((sites s
     JOIN task_definitions td ON (((td.workflow_id = s.workflow_version_id) AND (td.code = 'B5'::text))))
     JOIN task_instances ti ON (((ti.site_id = s.id) AND (ti.task_def_id = td.id) AND (ti.instance_no = 1) AND (ti.instance_no = 1))))
     CROSS JOIN LATERAL ( VALUES (44,(ti.submitted_date)::text,'submitted_date'::text), (45,(ti.approved_date)::text,'approved_date'::text)) v(ord, value, field))
  WHERE (s.is_active AND (v.value IS NOT NULL) AND (NOT (EXISTS ( SELECT 1
           FROM (template_task_fields m
             JOIN master_columns mx ON ((mx.letter = m.master_col)))
          WHERE ((mx.ord = v.ord) AND m.is_active)))))
UNION ALL
 SELECT p.site_id,
    80 AS ord,
    (min(p.valid_from))::text AS value,
    'register'::text AS kind,
    'permits_hse'::text AS register_key,
    'register'::text AS src_kind,
    'register'::text AS src_ref,
    (array_agg(p.register_record_id ORDER BY p.valid_from, p.id))[1] AS src_id,
    'valid_from'::text AS src_field
   FROM (permit_records p
     JOIN sites s ON (((s.id = p.site_id) AND s.is_active)))
  WHERE ((p.permit_type = 'Access - TE'::text) AND (p.status = 'Approved'::text) AND (p.valid_from IS NOT NULL))
  GROUP BY p.site_id
UNION ALL
 SELECT f.site_id,
    83 AS ord,
    site_master_team_name(f.team_id) AS value,
    'register'::text AS kind,
    'procurement'::text AS register_key,
    'register'::text AS src_kind,
    'register'::text AS src_ref,
    f.register_record_id AS src_id,
    'team_id'::text AS src_field
   FROM (( SELECT DISTINCT ON (pr.site_id) pr.site_id,
            pr.team_id,
            pr.register_record_id
           FROM procurement_records pr
          WHERE ((pr.scope = 'TE Installation'::text) AND (NOT COALESCE(proc_order_cancelled(pr.order_status), false)) AND (COALESCE(pr.order_status, ''::text) !~* '^\s*reject'::text) AND (NOT (EXISTS ( SELECT 1
                   FROM register_records rr
                  WHERE ((rr.id = pr.register_record_id) AND ((rr.state = 'voided'::text) OR (rr.voided_at IS NOT NULL)))))))
          ORDER BY pr.site_id, COALESCE(pr.po_wo_date, pr.pr_date), pr.id) f
     JOIN sites s ON (((s.id = f.site_id) AND s.is_active)))
UNION ALL
 SELECT c.site_id,
    104 AS ord,
    (trim_scale(((c.value)::numeric - (a.rsl)::numeric)))::text AS value,
    'register'::text AS kind,
    'as_built'::text AS register_key,
    'derived'::text AS src_kind,
    'register'::text AS src_ref,
    a.id AS src_id,
    'rsl'::text AS src_field
   FROM (( SELECT DISTINCT ON (tc.site_id) tc.site_id,
            btrim(tc.value) AS value
           FROM site_master_task_cells tc
          WHERE ((tc.letter = 'CY'::text) AND (tc.value ~ '^\s*-?[0-9]+(\.[0-9]+)?\s*$'::text))
          ORDER BY tc.site_id, tc.task_id) c
     JOIN ( SELECT DISTINCT ON (rr.site_id) rr.site_id,
            rr.id,
            btrim((rr.data ->> 'rsl'::text)) AS rsl
           FROM register_records rr
          WHERE ((rr.register_key = 'as_built'::text) AND (rr.record_type = 'te_part'::text) AND rr.is_current AND (rr.state = 'approved'::text) AND (rr.voided_at IS NULL) AND ((rr.data ->> 'rsl'::text) ~ '^\s*-?[0-9]+(\.[0-9]+)?\s*$'::text))
          ORDER BY rr.site_id, rr.version_no DESC, rr.id) a ON ((a.site_id = c.site_id)))
  WHERE ((a.rsl)::numeric <> (0)::numeric)
UNION ALL
 SELECT w.site_id,
    111 AS ord,
        CASE
            WHEN (w.e < w.s) THEN 'Date Error'::text
            ELSE (cal_workdays_between(w.s, w.e))::text
        END AS value,
    'task'::text AS kind,
    NULL::text AS register_key,
    'derived'::text AS src_kind,
    'task'::text AS src_ref,
    w.task_id AS src_id,
    'window_start, window_end'::text AS src_field
   FROM ( SELECT tc.site_id,
            (array_agg(tc.task_id ORDER BY tc.task_id))[1] AS task_id,
            max(site_master_date(tc.value)) FILTER (WHERE (tc.letter = 'DD'::text)) AS s,
            max(site_master_date(tc.value)) FILTER (WHERE (tc.letter = 'DE'::text)) AS e
           FROM site_master_task_cells tc
          WHERE (tc.letter = ANY (ARRAY['DD'::text, 'DE'::text]))
          GROUP BY tc.site_id) w
  WHERE ((w.s >= '2020-01-01'::date) AND (w.s <= '2035-12-31'::date) AND ((w.e >= '2020-01-01'::date) AND (w.e <= '2035-12-31'::date)))
UNION ALL
 SELECT s.id AS site_id,
    112 AS ord,
    (cal_add_workdays(dp.d, COALESCE(r.max_working_days, 0)))::text AS value,
    'task'::text AS kind,
    NULL::text AS register_key,
    'derived'::text AS src_kind,
    'task'::text AS src_ref,
    dp.task_id AS src_id,
    'actual_date + S-5'::text AS src_field
   FROM ((sites s
     JOIN ( SELECT DISTINCT ON (tc.site_id) tc.site_id,
            tc.task_id,
            site_master_date(tc.value) AS d
           FROM site_master_task_cells tc
          WHERE (tc.letter = 'DP'::text)
          ORDER BY tc.site_id, tc.value DESC NULLS LAST, tc.task_id) dp ON ((dp.site_id = s.id)))
     LEFT JOIN LATERAL ( SELECT r_1.max_working_days
           FROM sla_rules r_1
          WHERE ((r_1.code = 'S-5'::text) AND r_1.is_active AND ((r_1.region_id IS NULL) OR (r_1.region_id = s.region_id)) AND ((r_1.scenario IS NULL) OR (r_1.scenario = s.delivery_scenario)) AND (r_1.effective_from <= dp.d) AND ((r_1.effective_to IS NULL) OR (r_1.effective_to > dp.d)) AND ((r_1.rule_set_id IS NULL) OR (EXISTS ( SELECT 1
                   FROM sla_rule_sets rs
                  WHERE ((rs.id = r_1.rule_set_id) AND (rs.status = 'published'::text))))))
          ORDER BY ((((r_1.region_id IS NOT NULL))::integer * 2) + ((r_1.scenario IS NOT NULL))::integer) DESC, r_1.effective_from DESC
         LIMIT 1) r ON (true))
  WHERE (s.is_active AND ((s.delivery_scenario)::text = 'cold_swap'::text) AND ((dp.d >= '2020-01-01'::date) AND (dp.d <= '2035-12-31'::date)))
UNION ALL
 SELECT s.id AS site_id,
    113 AS ord,
    (( SELECT count(*) AS count
           FROM change_requests c
          WHERE ((c.site_id = s.id) AND (c.change_type = 'Cutover Rollback'::text) AND ((c.status)::text = ANY (ARRAY['approved'::text, 'applied'::text])) AND (NOT COALESCE(c.withdrawn, false)))))::text AS value,
    'register'::text AS kind,
    'change_control'::text AS register_key,
    'derived'::text AS src_kind,
    NULL::text AS src_ref,
    NULL::uuid AS src_id,
    'change_type'::text AS src_field
   FROM sites s
  WHERE s.is_active
UNION ALL
 SELECT s.id AS site_id,
    v.ord,
    v.value,
    'task'::text AS kind,
    NULL::text AS register_key,
    'derived'::text AS src_kind,
    NULL::text AS src_ref,
    NULL::uuid AS src_id,
    v.field AS src_field
   FROM ((sites s
     LEFT JOIN clusters c ON ((c.id = s.cluster_id)))
     CROSS JOIN LATERAL ( VALUES (144,NULLIF(c.cluster_code, ''::text),'cluster_id'::text), (147,
                CASE
                    WHEN (NULLIF(c.cluster_code, ''::text) IS NULL) THEN 'Missing Cluster ID'::text
                    ELSE
                    CASE ( SELECT count(DISTINCT s2.id) AS count
                           FROM (sites s2
                             JOIN site_master_task_cells e ON (((e.site_id = s2.id) AND (e.letter = 'EP'::text))))
                          WHERE ((s2.cluster_id = s.cluster_id) AND s2.is_active AND (site_master_date(e.value) IS NOT NULL)))
                        WHEN 0 THEN 'No Source'::text
                        WHEN 1 THEN 'Valid'::text
                        ELSE 'Multiple Sources'::text
                    END
                END,'cluster_id, EP'::text)) v(ord, value, field))
  WHERE (s.is_active AND (v.value IS NOT NULL))
UNION ALL
 SELECT rh.site_id,
    v.ord,
    v.value,
    'register'::text AS kind,
    'readiness_handover'::text AS register_key,
    'register'::text AS src_kind,
    'register'::text AS src_ref,
    rh.register_record_id AS src_id,
    v.field AS src_field
   FROM ((((readiness_handover rh
     JOIN sites s ON (((s.id = rh.site_id) AND s.is_active)))
     LEFT JOIN register_records rr ON ((rr.id = rh.register_record_id)))
     CROSS JOIN LATERAL ( SELECT site_master_date((rr.data ->> 'hoto_package_actual_date'::text)) AS h,
            site_master_date((rr.data ->> 'access_keys_handover_date'::text)) AS k) d)
     CROSS JOIN LATERAL ( VALUES (153,
                CASE
                    WHEN ((d.h >= '2020-01-01'::date) AND (d.h <= '2035-12-31'::date) AND ((d.k >= '2020-01-01'::date) AND (d.k <= '2035-12-31'::date))) THEN (GREATEST(d.h, d.k))::text
                    ELSE NULL::text
                END,'hoto_package_actual_date, access_keys_handover_date'::text), (167,(rh.obligations_closure_date)::text,'obligations_closure_date'::text)) v(ord, value, field))
  WHERE (v.value IS NOT NULL)
UNION ALL
 SELECT b.site_id,
    v.ord,
    v.value,
    'task'::text AS kind,
    NULL::text AS register_key,
    'derived'::text AS src_kind,
    'task'::text AS src_ref,
    b.task_id AS src_id,
    v.field AS src_field
   FROM (( SELECT DISTINCT ON (tc.site_id, tc.letter) tc.site_id,
            tc.letter,
            tc.task_id,
            site_master_date(tc.value) AS d
           FROM site_master_task_cells tc
          WHERE (tc.letter = ANY (ARRAY['BV'::text, 'EL'::text]))
          ORDER BY tc.site_id, tc.letter, tc.value DESC NULLS LAST, tc.task_id) b
     CROSS JOIN LATERAL ( VALUES (
                CASE b.letter
                    WHEN 'BV'::text THEN 157
                    ELSE 162
                END,(b.d)::text,'actual_date'::text), (
                CASE b.letter
                    WHEN 'BV'::text THEN 158
                    ELSE 163
                END,
                CASE b.letter
                    WHEN 'BV'::text THEN ((b.d + COALESCE(((calc_setting('sla.dlp_days.cw'::text, 'null'::jsonb) #>> '{}'::text[]))::integer, 90)))::text
                    ELSE (((b.d + make_interval(months => COALESCE(((calc_setting('dlp.months.te'::text, 'null'::jsonb) #>> '{}'::text[]))::integer, 12))))::date)::text
                END,
                CASE b.letter
                    WHEN 'BV'::text THEN 'actual_date + sla.dlp_days.cw'::text
                    ELSE 'actual_date + dlp.months.te'::text
                END)) v(ord, value, field))
  WHERE ((b.d >= '2020-01-01'::date) AND (b.d <= '2035-12-31'::date))
UNION ALL
 SELECT d.site_id,
    v.ord,
    v.value,
    'register'::text AS kind,
    'dismantle'::text AS register_key,
    'register'::text AS src_kind,
    'register'::text AS src_ref,
    d.id AS src_id,
    v.field AS src_field
   FROM ((( SELECT DISTINCT ON (rr.site_id, rr.record_type) rr.site_id,
            rr.record_type,
            rr.id,
            rr.data
           FROM register_records rr
          WHERE ((rr.register_key = 'dismantle'::text) AND rr.is_current AND (rr.voided_at IS NULL) AND (rr.record_type = ANY (ARRAY['cw'::text, 'te'::text])))
          ORDER BY rr.site_id, rr.record_type, rr.version_no DESC, rr.id) d
     JOIN sites s ON (((s.id = d.site_id) AND s.is_active)))
     CROSS JOIN LATERAL ( VALUES (
                CASE d.record_type
                    WHEN 'cw'::text THEN 170
                    ELSE 175
                END,(site_master_date((d.data ->> 'rfd_date'::text)))::text,'rfd_date'::text), (
                CASE d.record_type
                    WHEN 'cw'::text THEN 173
                    ELSE 178
                END,(site_master_date((d.data ->> 'work_end_date'::text)))::text,'work_end_date'::text)) v(ord, value, field))
  WHERE (v.value IS NOT NULL)
UNION ALL
 SELECT s.id AS site_id,
    mc.ord,
    (s.custom ->> fd.code) AS value,
    'custom_field'::text AS kind,
    NULL::text AS register_key,
    'custom_field'::text AS src_kind,
    'custom_field'::text AS src_ref,
    fd.id AS src_id,
    fd.code AS src_field
   FROM ((field_definitions fd
     JOIN master_columns mc ON (((mc.letter = fd.master_export_column) AND (mc.source_kind = 'not_tracked'::text))))
     CROSS JOIN sites s)
  WHERE ((fd.entity_type = 'site'::"FieldEntityType") AND fd.is_active AND s.is_active AND (NULLIF(btrim((s.custom ->> fd.code)), ''::text) IS NOT NULL))
UNION ALL
 SELECT s.id AS site_id,
    mc.ord,
    (s.custom ->> fd.code) AS value,
    'custom_field'::text AS kind,
    NULL::text AS register_key,
    'custom_field'::text AS src_kind,
    'custom_field'::text AS src_ref,
    fd.id AS src_id,
    fd.code AS src_field
   FROM ((master_columns mc
     JOIN field_definitions fd ON ((fd.id = mc.source_field_id)))
     CROSS JOIN sites s)
  WHERE ((fd.entity_type = 'site'::"FieldEntityType") AND fd.is_active AND s.is_active AND (NULLIF(btrim((s.custom ->> fd.code)), ''::text) IS NOT NULL));
CREATE OR REPLACE VIEW public.site_master_task_cells AS
SELECT s.id AS site_id,
    mc.ord,
    mc.letter,
    tf.projection,
    tf.field_key,
    td.code AS task_code,
    td.is_milestone_task,
    ti.id AS task_id,
        CASE tf.field_key
            WHEN 'planned_date'::text THEN (ti.planned_date)::text
            WHEN 'planned_start'::text THEN (ti.planned_start)::text
            WHEN 'actual_start'::text THEN (ti.actual_start)::text
            WHEN 'actual_date'::text THEN (ti.actual_date)::text
            WHEN 'submitted_date'::text THEN (ti.submitted_date)::text
            WHEN 'approved_date'::text THEN (ti.approved_date)::text
            WHEN 'external_party'::text THEN ep.name
            ELSE
            CASE
                WHEN (tf.field_key ~~ 'v:%'::text) THEN (ti."values" ->> substr(tf.field_key, 3))
                ELSE NULL::text
            END
        END AS value
   FROM (((((sites s
     JOIN task_definitions td ON ((td.workflow_id = s.workflow_version_id)))
     JOIN template_task_fields tf ON (((tf.task_code = td.code) AND tf.is_active AND (tf.master_col IS NOT NULL) AND (tf.field_key !~~ 'r:%'::text) AND ((tf.scenarios IS NULL) OR ((s.delivery_scenario)::text = ANY (tf.scenarios))))))
     JOIN master_columns mc ON ((mc.letter = tf.master_col)))
     JOIN task_instances ti ON (((ti.site_id = s.id) AND (ti.task_def_id = td.id) AND (ti.instance_no = 1) AND (ti.instance_no = 1))))
     LEFT JOIN external_parties ep ON ((ep.id = ti.external_party_id)))
  WHERE s.is_active;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    ALTER FUNCTION public.task_add_instance(uuid, uuid, text) OWNER TO pmis_definer;
    ALTER FUNCTION public.admin_wf_task_repeatable(integer, integer, text, boolean, text) OWNER TO pmis_definer;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.task_add_instance(uuid, uuid, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.admin_wf_task_repeatable(integer, integer, text, boolean, text) TO pmis_app;
  END IF;
END $$;

COMMIT;
