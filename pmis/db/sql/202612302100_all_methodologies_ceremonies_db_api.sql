-- 202612302100_all_methodologies_ceremonies_db_api: DB/API completion of the
-- multi-methodology layer (feat/all-methodologies-ceremonies-ai) over
-- 97033/99999994. Additive only; Waterfall MS1-MS10, task_instances, WBS
-- and settings_scoped structure are untouched.
--   Scrum: Definition of Ready / Definition of Done rules enforced at
--     Ready/Done (checklist + field rules from settings), Sprint Goal
--     required to activate, incomplete-item carryover counted and traced
--     to its origin sprint, capacity warn/block, velocity average.
--   Kanban: WIP warn/block on every configured column incl. backlog,
--     classes of service with expedite WIP policy, fixed-date due rule
--     and per-class SLA/aging reporting; lead/cycle percentiles,
--     throughput, aging WIP and cumulative-flow bands from the immutable
--     event history.
--   Hybrid: one project_id, two delivery tracks (stage_gate + agile);
--     agile_work_items link bidirectionally to pmo_wbs_nodes /
--     task_instances of the same project only, one live item per link,
--     and a weighted auto-rollup that counts a linked node/task once
--     (in the agile track) and never twice.
-- Mirror: apps/api/prisma/migrations/202612302100_all_methodologies_ceremonies_db_api/migration.sql
-- (kept byte-identical). Additive, SAFE TO REPEAT.

SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------------------
-- Columns. Existing agile tables already carry FORCE RLS and definer-only
-- policies (97033); new columns inherit them, no new table is created.
-- ---------------------------------------------------------------------------
ALTER TABLE public.agile_work_items ADD COLUMN IF NOT EXISTS acceptance_criteria text
  CHECK (acceptance_criteria IS NULL OR char_length(acceptance_criteria) <= 10000);
ALTER TABLE public.agile_work_items ADD COLUMN IF NOT EXISTS dor_checked jsonb
  NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(dor_checked) = 'array');
ALTER TABLE public.agile_work_items ADD COLUMN IF NOT EXISTS dod_checked jsonb
  NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(dod_checked) = 'array');
ALTER TABLE public.agile_work_items ADD COLUMN IF NOT EXISTS delivery_track text
  NOT NULL DEFAULT 'agile' CHECK (delivery_track IN ('stage_gate','agile'));
ALTER TABLE public.agile_work_items ADD COLUMN IF NOT EXISTS rollup_weight numeric
  NOT NULL DEFAULT 1 CHECK (rollup_weight >= 0 AND rollup_weight <= 1000);
ALTER TABLE public.agile_work_items ADD COLUMN IF NOT EXISTS carryover_count integer
  NOT NULL DEFAULT 0 CHECK (carryover_count >= 0);
ALTER TABLE public.agile_work_items ADD COLUMN IF NOT EXISTS origin_sprint_id uuid
  REFERENCES public.agile_sprints (id) ON DELETE SET NULL;
ALTER TABLE public.agile_sprints ADD COLUMN IF NOT EXISTS carryover_count integer
  NOT NULL DEFAULT 0 CHECK (carryover_count >= 0);

-- One live agile item per WBS node / task instance: the link is the single
-- counting point for the hybrid rollup, so a second live link would double
-- count the same work.
CREATE UNIQUE INDEX IF NOT EXISTS agile_work_items_wbs_link_live
  ON public.agile_work_items (wbs_node_id)
  WHERE wbs_node_id IS NOT NULL AND status <> 'cancelled';
CREATE UNIQUE INDEX IF NOT EXISTS agile_work_items_task_link_live
  ON public.agile_work_items (task_instance_id)
  WHERE task_instance_id IS NOT NULL AND status <> 'cancelled';
CREATE INDEX IF NOT EXISTS agile_work_items_project_track
  ON public.agile_work_items (project_id, delivery_track, status);
CREATE INDEX IF NOT EXISTS agile_work_items_project_class
  ON public.agile_work_items (project_id, service_class, status);

-- ---------------------------------------------------------------------------
-- Settings defaults: the new rule knobs live inside the existing
-- methodology.scrum / .kanban / .hybrid objects, so the registry keys,
-- owner door and screen from 97033 stay the single declaration. Every
-- knob below has a real consumer in the doors/metrics of this migration.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.methodology_default_config()
RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  -- grant-gate: immutable constant defaults, no data access.
  SELECT jsonb_build_object(
    'default_methodology', 'waterfall',
    'hide_irrelevant_tabs', true,
    'allow_switch_after_start', false,
    'scrum', jsonb_build_object('sprint_length_days', 14,
      'require_product_owner', true, 'require_scrum_master', true,
      'estimation_unit', 'story_points',
      'require_sprint_goal', true,
      'capacity_mode', 'warn',
      'velocity_window', 3,
      'dor', jsonb_build_object('mode', 'block',
        'require_estimate', true, 'require_assignee', false,
        'require_acceptance_criteria', true,
        'checklist', jsonb_build_array('acceptance_criteria_defined','estimate_agreed')),
      'dod', jsonb_build_object('mode', 'block',
        'require_acceptance_criteria', true,
        'require_no_open_children', true,
        'checklist', jsonb_build_array('acceptance_criteria_met','reviewed'))),
    'kanban', jsonb_build_object(
      'wip_limits', jsonb_build_object('backlog', 0, 'ready', 10, 'in_progress', 5, 'review', 3),
      'wip_mode', 'warn',
      'swimlanes', jsonb_build_array('standard','expedite'),
      'service_classes', jsonb_build_array('expedite','standard','fixed_date','intangible'),
      'sla_hours', jsonb_build_object('expedite', 24, 'standard', 168,
        'fixed_date', 72, 'intangible', 336),
      'expedite_wip_bypass', true,
      'aging_wip_warn_hours', 72,
      'throughput_window_days', 30),
    'hybrid', jsonb_build_object('stage_gates_enabled', true,
      'fix_flex_tolerance_percent', 10, 'escalation_authority', 'steering_committee',
      'agile_track_weight_percent', 50,
      'auto_rollup', true),
    'workflow_scheme', 'waterfall_ms',
    'required_roles', jsonb_build_array('product_owner','scrum_master'),
    'ai', jsonb_build_object('suggestions_enabled', false, 'provider', 'local',
      'human_in_the_loop', true),
    'version', 0)
$$;

-- Deep-merge stored values over the defaults so an install saved before
-- 202612302100 (scrum/kanban/hybrid objects without the new knobs) still resolves
-- every rule knob instead of dropping it.
CREATE OR REPLACE FUNCTION public.methodology_settings_read()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; org public.governance_scope_policies%ROWTYPE; k text; v jsonb;
BEGIN
  cfg := public.methodology_default_config();
  FOR k, v IN SELECT substring(key FROM 13), value FROM public.settings
               WHERE key LIKE 'methodology.%' AND key <> 'methodology.linkage' LOOP
    cfg := public.methodology_config_merge(cfg, jsonb_build_object(k, v));
  END LOOP;
  SELECT * INTO org FROM public.governance_scope_policies WHERE scope_type = 'org';
  IF org.id IS NOT NULL THEN
    IF org.default_methodology IS NOT NULL THEN
      cfg := cfg || jsonb_build_object('default_methodology', org.default_methodology);
    END IF;
    IF org.methodology_config IS NOT NULL THEN
      cfg := public.methodology_config_merge(cfg, org.methodology_config);
    END IF;
    cfg := cfg || jsonb_build_object('version', org.version);
  END IF;
  RETURN cfg;
END $$;

-- Settings save: same door as 97033, deep merge (a partial/older client
-- shape never drops rule knobs) and range validation of the new knobs.
CREATE OR REPLACE FUNCTION public.methodology_settings_save(
  p_body jsonb, p_reason text, p_version int)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); org public.governance_scope_policies%ROWTYPE;
  cfg jsonb; k text; v jsonb; before jsonb;
BEGIN
  IF a IS NULL OR NOT public.app_can('settings', 'edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce(p_body ->> 'default_methodology', 'waterfall')
       NOT IN ('waterfall','scrum','kanban','hybrid')
     OR coalesce(p_body #>> '{kanban,wip_mode}', 'warn') NOT IN ('warn','block')
     OR coalesce(p_body #>> '{scrum,capacity_mode}', 'warn') NOT IN ('warn','block')
     OR coalesce(p_body #>> '{scrum,dor,mode}', 'block') NOT IN ('off','warn','block')
     OR coalesce(p_body #>> '{scrum,dod,mode}', 'block') NOT IN ('off','warn','block')
     OR coalesce((p_body #>> '{scrum,sprint_length_days}')::int, 14) NOT BETWEEN 1 AND 60
     OR coalesce((p_body #>> '{scrum,velocity_window}')::int, 3) NOT BETWEEN 1 AND 24
     OR coalesce((p_body #>> '{kanban,aging_wip_warn_hours}')::int, 72) NOT BETWEEN 1 AND 8760
     OR coalesce((p_body #>> '{kanban,throughput_window_days}')::int, 30) NOT BETWEEN 1 AND 365
     OR coalesce((p_body #>> '{hybrid,fix_flex_tolerance_percent}')::numeric, 10)
          NOT BETWEEN 0 AND 100
     OR coalesce((p_body #>> '{hybrid,agile_track_weight_percent}')::numeric, 50)
          NOT BETWEEN 0 AND 100
     OR (p_body #> '{scrum,dor,checklist}' IS NOT NULL
         AND jsonb_typeof(p_body #> '{scrum,dor,checklist}') <> 'array')
     OR (p_body #> '{scrum,dod,checklist}' IS NOT NULL
         AND jsonb_typeof(p_body #> '{scrum,dod,checklist}') <> 'array') THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'methodology settings out of range'));
  END IF;
  before := public.methodology_settings_read();
  cfg := public.methodology_config_merge(
    public.methodology_default_config() - 'version', p_body - 'version' - 'reason');
  cfg := cfg || jsonb_build_object('workflow_scheme',
    CASE coalesce(cfg ->> 'default_methodology', 'waterfall')
      WHEN 'waterfall' THEN 'waterfall_ms'
      WHEN 'hybrid' THEN 'hybrid_stage_gate'
      ELSE coalesce(cfg ->> 'default_methodology', 'waterfall') END);
  SELECT * INTO org FROM public.governance_scope_policies
   WHERE scope_type = 'org' FOR UPDATE;
  IF org.id IS NOT NULL AND p_version IS NOT NULL AND p_version <> org.version THEN
    RAISE EXCEPTION 'stale version' USING ERRCODE = 'serialization_failure';
  END IF;
  FOR k, v IN SELECT key, value FROM jsonb_each(cfg) LOOP
    INSERT INTO public.settings (key, value, description, updated_at)
    VALUES ('methodology.' || k, v,
      'Multi-methodology (97033): ' || k || ', edited in Settings > Methodology & Agile.',
      now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
  END LOOP;
  INSERT INTO public.governance_scope_policies AS g
    (scope_type, scope_id, default_methodology, methodology_config,
     updated_by, updated_reason)
  VALUES ('org', NULL, cfg ->> 'default_methodology', cfg, a, btrim(p_reason))
  ON CONFLICT (scope_type, coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid))
  DO UPDATE SET default_methodology = EXCLUDED.default_methodology,
    methodology_config = EXCLUDED.methodology_config,
    version = g.version + 1, updated_by = a,
    updated_reason = btrim(p_reason), updated_at = now()
  RETURNING * INTO org;
  PERFORM public.log_audit_write('methodology_settings_save', 'settings',
    'methodology', before, cfg, btrim(p_reason));
  PERFORM public.automation_emit_event('methodology', 'settings_updated',
    jsonb_build_object('version', org.version),
    'methodology.settings_updated:' || org.version::text);
  RETURN cfg || jsonb_build_object('version', org.version);
END $$;

-- ---------------------------------------------------------------------------
-- Work item door (97033 door extended in place): DoR at Ready and DoD at
-- Done for Scrum/Hybrid, WIP on every configured column, class-of-service
-- rules, same-project link validation and sprint capacity. Every check is
-- repeated here for direct SQL callers; the API adds step-up/If-Match.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.agile_work_item_save(
  p_project_id uuid, p_item_id uuid, p_patch jsonb, p_reason text, p_version int)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.agile_work_items%ROWTYPE;
  r public.agile_work_items%ROWTYPE; eff jsonb; lim int; cnt int; mode text;
  new_status text; new_column text; meth text; svc text;
  new_sprint uuid; new_release uuid; new_parent uuid; new_task uuid; new_wbs uuid;
  est numeric; assignee uuid; criteria text; checked jsonb; rule jsonb;
  missing jsonb; x text; cap numeric; committed numeric; cap_mode text;
BEGIN
  IF a IS NULL OR NOT public.app_assignment_project_visible(p_project_id, 'dashboard', 'edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_item_id IS NOT NULL THEN
    SELECT * INTO cur FROM public.agile_work_items
     WHERE id = p_item_id AND project_id = p_project_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND p_version <> cur.version THEN
      RAISE EXCEPTION 'stale version' USING ERRCODE = 'serialization_failure';
    END IF;
  END IF;
  new_status := coalesce(nullif(p_patch ->> 'status', ''), cur.status, 'backlog');
  new_column := coalesce(nullif(p_patch ->> 'board_column', ''),
    CASE WHEN new_status IN ('blocked','cancelled') THEN coalesce(cur.board_column, 'backlog')
         ELSE new_status END);
  eff := public.methodology_effective_config(p_project_id);
  meth := eff ->> 'delivery_methodology';
  svc := coalesce(nullif(p_patch ->> 'service_class', ''), cur.service_class, 'standard');
  new_sprint := CASE WHEN p_patch ? 'sprint_id'
    THEN nullif(p_patch ->> 'sprint_id', '')::uuid ELSE cur.sprint_id END;
  new_release := CASE WHEN p_patch ? 'release_id'
    THEN nullif(p_patch ->> 'release_id', '')::uuid ELSE cur.release_id END;
  new_parent := CASE WHEN p_patch ? 'parent_id'
    THEN nullif(p_patch ->> 'parent_id', '')::uuid ELSE cur.parent_id END;
  new_task := CASE WHEN p_patch ? 'task_instance_id'
    THEN nullif(p_patch ->> 'task_instance_id', '')::uuid ELSE cur.task_instance_id END;
  new_wbs := CASE WHEN p_patch ? 'wbs_node_id'
    THEN nullif(p_patch ->> 'wbs_node_id', '')::uuid ELSE cur.wbs_node_id END;
  -- Same-project integrity for every link (Hybrid tracks share project_id;
  -- a link into another project would corrupt both rollups).
  IF new_sprint IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.agile_sprints s
        WHERE s.id = new_sprint AND s.project_id = p_project_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'sprint_id does not belong to this project'));
  END IF;
  IF new_release IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.agile_releases s
        WHERE s.id = new_release AND s.project_id = p_project_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'release_id does not belong to this project'));
  END IF;
  IF new_parent IS NOT NULL AND (new_parent = p_item_id OR NOT EXISTS (
       SELECT 1 FROM public.agile_work_items s
        WHERE s.id = new_parent AND s.project_id = p_project_id)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'parent_id does not belong to this project'));
  END IF;
  IF new_wbs IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.pmo_wbs_nodes n
         JOIN public.sites st ON st.id = n.site_id
        WHERE n.id = new_wbs AND st.project_id = p_project_id
          AND n.removed_at IS NULL) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'wbs_node_id does not belong to a site of this project'));
  END IF;
  IF new_task IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.task_instances t
         JOIN public.sites st ON st.id = t.site_id
        WHERE t.id = new_task AND st.project_id = p_project_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'task_instance_id does not belong to a site of this project'));
  END IF;
  IF nullif(p_patch ->> 'swimlane', '') IS NOT NULL
     AND NOT (eff #> '{config,kanban,swimlanes}' @> jsonb_build_array(p_patch ->> 'swimlane')) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'swimlane is not in the configured kanban swimlanes'));
  END IF;
  IF NOT (eff #> '{config,kanban,service_classes}'
          @> jsonb_build_array(svc)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'service_class is not in the configured kanban service classes'));
  END IF;
  -- Classes of service: a fixed-date item is meaningless without its date.
  IF svc = 'fixed_date'
     AND coalesce(CASE WHEN p_patch ? 'due_at'
                    THEN nullif(p_patch ->> 'due_at', '')::timestamptz
                    ELSE cur.due_at END) IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'fixed_date service class requires due_at'));
  END IF;
  IF coalesce(eff #>> '{config,scrum,estimation_unit}', 'story_points') = 'hours'
     AND (p_patch ->> 'story_points') IS NOT NULL
     AND coalesce((p_patch ->> 'estimate_hours')::numeric, cur.estimate_hours) IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'estimation_unit is hours; estimate_hours is required'));
  END IF;
  IF coalesce(eff #>> '{config,scrum,estimation_unit}', 'story_points') = 'story_points'
     AND (p_patch ->> 'estimate_hours') IS NOT NULL
     AND coalesce((p_patch ->> 'story_points')::numeric, cur.story_points) IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'estimation_unit is story_points; story_points is required'));
  END IF;
  -- Definition of Ready (Scrum/Hybrid) when the item enters Ready, and
  -- Definition of Done when it enters Done. Mode block refuses, warn
  -- emits an automation event and lets the move through, off disables.
  est := CASE WHEN coalesce(eff #>> '{config,scrum,estimation_unit}', 'story_points') = 'hours'
    THEN coalesce((p_patch ->> 'estimate_hours')::numeric, cur.estimate_hours)
    ELSE coalesce((p_patch ->> 'story_points')::numeric, cur.story_points) END;
  assignee := CASE WHEN p_patch ? 'assignee_id'
    THEN nullif(p_patch ->> 'assignee_id', '')::uuid ELSE cur.assignee_id END;
  criteria := CASE WHEN p_patch ? 'acceptance_criteria'
    THEN nullif(btrim(coalesce(p_patch ->> 'acceptance_criteria', '')), '')
    ELSE cur.acceptance_criteria END;
  IF meth IN ('scrum','hybrid') AND new_status = 'ready'
     AND coalesce(cur.status, 'backlog') <> 'ready' THEN
    rule := coalesce(eff #> '{config,scrum,dor}', '{}'::jsonb);
    checked := coalesce(CASE WHEN p_patch ? 'dor_checked'
      THEN p_patch -> 'dor_checked' ELSE cur.dor_checked END, '[]'::jsonb);
    missing := '[]'::jsonb;
    IF coalesce((rule ->> 'require_estimate')::boolean, true) AND est IS NULL THEN
      missing := missing || '"estimate"'::jsonb;
    END IF;
    IF coalesce((rule ->> 'require_assignee')::boolean, false) AND assignee IS NULL THEN
      missing := missing || '"assignee"'::jsonb;
    END IF;
    IF coalesce((rule ->> 'require_acceptance_criteria')::boolean, true)
       AND criteria IS NULL THEN
      missing := missing || '"acceptance_criteria"'::jsonb;
    END IF;
    FOR x IN SELECT jsonb_array_elements_text(coalesce(rule -> 'checklist', '[]'::jsonb)) LOOP
      IF NOT (checked @> jsonb_build_array(x)) THEN
        missing := missing || to_jsonb(x);
      END IF;
    END LOOP;
    IF jsonb_array_length(missing) > 0
       AND coalesce(rule ->> 'mode', 'block') = 'block' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object(
        'detail', 'definition of ready is not met', 'dor_missing', missing));
    END IF;
    IF jsonb_array_length(missing) > 0
       AND coalesce(rule ->> 'mode', 'block') = 'warn' THEN
      PERFORM public.automation_emit_event('methodology', 'dor_unmet',
        jsonb_build_object('project_id', p_project_id, 'work_item_id', p_item_id,
          'dor_missing', missing),
        'methodology.dor_unmet:' || p_project_id::text || ':'
          || coalesce(p_item_id::text, 'new') || ':' || missing::text);
    END IF;
  END IF;
  IF meth IN ('scrum','hybrid') AND new_status = 'done'
     AND coalesce(cur.status, 'backlog') <> 'done' THEN
    rule := coalesce(eff #> '{config,scrum,dod}', '{}'::jsonb);
    checked := coalesce(CASE WHEN p_patch ? 'dod_checked'
      THEN p_patch -> 'dod_checked' ELSE cur.dod_checked END, '[]'::jsonb);
    missing := '[]'::jsonb;
    IF coalesce((rule ->> 'require_acceptance_criteria')::boolean, true)
       AND criteria IS NULL THEN
      missing := missing || '"acceptance_criteria"'::jsonb;
    END IF;
    IF coalesce((rule ->> 'require_no_open_children')::boolean, true)
       AND p_item_id IS NOT NULL AND EXISTS (
         SELECT 1 FROM public.agile_work_items c
          WHERE c.parent_id = p_item_id AND c.status NOT IN ('done','cancelled')) THEN
      missing := missing || '"open_children"'::jsonb;
    END IF;
    FOR x IN SELECT jsonb_array_elements_text(coalesce(rule -> 'checklist', '[]'::jsonb)) LOOP
      IF NOT (checked @> jsonb_build_array(x)) THEN
        missing := missing || to_jsonb(x);
      END IF;
    END LOOP;
    IF jsonb_array_length(missing) > 0
       AND coalesce(rule ->> 'mode', 'block') = 'block' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object(
        'detail', 'definition of done is not met', 'dod_missing', missing));
    END IF;
    IF jsonb_array_length(missing) > 0
       AND coalesce(rule ->> 'mode', 'block') = 'warn' THEN
      PERFORM public.automation_emit_event('methodology', 'dod_unmet',
        jsonb_build_object('project_id', p_project_id, 'work_item_id', p_item_id,
          'dod_missing', missing),
        'methodology.dod_unmet:' || p_project_id::text || ':'
          || coalesce(p_item_id::text, 'new') || ':' || missing::text);
    END IF;
  END IF;
  -- Kanban WIP on every configured column (backlog included; done has no
  -- limit). Expedite class may pass a hard block when the settings allow
  -- it, and the pass is always emitted as an event; any other hard block
  -- is lifted only by an explicit override reason recorded on the item.
  lim := coalesce((eff #>> ARRAY['config','kanban','wip_limits', new_column])::int, 0);
  mode := coalesce(eff #>> '{config,kanban,wip_mode}', 'warn');
  IF lim > 0 AND new_column IN ('backlog','ready','in_progress','review')
     AND new_status NOT IN ('done','cancelled')
     AND (cur.id IS NULL OR cur.board_column IS DISTINCT FROM new_column) THEN
    SELECT count(*) INTO cnt FROM public.agile_work_items
     WHERE project_id = p_project_id AND board_column = new_column
       AND status NOT IN ('done','cancelled') AND id IS DISTINCT FROM p_item_id;
    IF cnt >= lim AND mode = 'block'
       AND coalesce(nullif(btrim(coalesce(p_patch ->> 'wip_override_reason', '')), ''),
                    cur.wip_override_reason) IS NULL
       AND NOT (svc = 'expedite'
                AND coalesce((eff #>> '{config,kanban,expedite_wip_bypass}')::boolean, true)) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object(
        'detail', 'kanban WIP limit reached for column ' || new_column,
        'wip_limit', lim, 'wip_count', cnt));
    END IF;
    IF cnt >= lim THEN
      PERFORM public.automation_emit_event('methodology', 'wip_exceeded',
        jsonb_build_object('project_id', p_project_id, 'column', new_column,
          'wip_limit', lim, 'wip_count', cnt, 'service_class', svc,
          'wip_mode', mode),
        'methodology.wip_exceeded:' || p_project_id::text || ':' || new_column
          || ':' || cnt::text);
    END IF;
  END IF;
  -- Sprint capacity: committing points beyond capacity_points warns or
  -- blocks per settings (capacity 0 means unplanned, never blocks).
  IF new_sprint IS NOT NULL AND new_status NOT IN ('done','cancelled') THEN
    SELECT capacity_points INTO cap FROM public.agile_sprints WHERE id = new_sprint;
    IF coalesce(cap, 0) > 0 THEN
      SELECT coalesce(sum(story_points), 0) INTO committed
        FROM public.agile_work_items
       WHERE sprint_id = new_sprint AND status NOT IN ('done','cancelled')
         AND id IS DISTINCT FROM p_item_id;
      committed := committed + coalesce(
        CASE WHEN p_patch ? 'story_points'
             THEN (p_patch ->> 'story_points')::numeric ELSE cur.story_points END, 0);
      cap_mode := coalesce(eff #>> '{config,scrum,capacity_mode}', 'warn');
      IF committed > cap AND cap_mode = 'block' THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object(
          'detail', 'sprint capacity exceeded',
          'capacity_points', cap, 'committed_points', committed));
      END IF;
      IF committed > cap AND cap_mode = 'warn' THEN
        PERFORM public.automation_emit_event('methodology',
          'sprint_capacity_exceeded',
          jsonb_build_object('project_id', p_project_id, 'sprint_id', new_sprint,
            'capacity_points', cap, 'committed_points', committed),
          'methodology.sprint_capacity_exceeded:' || new_sprint::text
            || ':' || committed::text);
      END IF;
    END IF;
  END IF;
  IF cur.id IS NULL THEN
    INSERT INTO public.agile_work_items
      (project_id, sprint_id, release_id, parent_id, task_instance_id, wbs_node_id,
       kind, title, description, status, priority, story_points, estimate_hours,
       assignee_id, reporter_id, board_column, swimlane, service_class,
       wip_override_reason, rank, due_at, created_by,
       acceptance_criteria, dor_checked, dod_checked, delivery_track, rollup_weight)
    VALUES (p_project_id, new_sprint, new_release, new_parent, new_task, new_wbs,
      coalesce(nullif(p_patch ->> 'kind', ''), 'story'),
      btrim(p_patch ->> 'title'), p_patch ->> 'description',
      new_status, coalesce(nullif(p_patch ->> 'priority', ''), 'medium'),
      (p_patch ->> 'story_points')::numeric, (p_patch ->> 'estimate_hours')::numeric,
      nullif(p_patch ->> 'assignee_id', '')::uuid,
      coalesce(nullif(p_patch ->> 'reporter_id', '')::uuid, a),
      new_column, p_patch ->> 'swimlane', svc,
      nullif(p_patch ->> 'wip_override_reason', ''),
      coalesce((p_patch ->> 'rank')::numeric, 0),
      coalesce(nullif(p_patch ->> 'due_at', '')::timestamptz,
        now() + make_interval(hours => coalesce(
          (eff #>> ARRAY['config','kanban','sla_hours', svc])::int, 168))), a,
      criteria,
      coalesce(p_patch -> 'dor_checked', '[]'::jsonb),
      coalesce(p_patch -> 'dod_checked', '[]'::jsonb),
      coalesce(nullif(p_patch ->> 'delivery_track', ''), 'agile'),
      coalesce((p_patch ->> 'rollup_weight')::numeric, 1))
    RETURNING * INTO r;
  ELSE
    UPDATE public.agile_work_items SET
      sprint_id = new_sprint, release_id = new_release, parent_id = new_parent,
      task_instance_id = new_task, wbs_node_id = new_wbs,
      kind = coalesce(nullif(p_patch ->> 'kind', ''), kind),
      title = coalesce(nullif(btrim(coalesce(p_patch ->> 'title', '')), ''), title),
      description = CASE WHEN p_patch ? 'description'
        THEN p_patch ->> 'description' ELSE description END,
      status = new_status,
      priority = coalesce(nullif(p_patch ->> 'priority', ''), priority),
      story_points = CASE WHEN p_patch ? 'story_points'
        THEN (p_patch ->> 'story_points')::numeric ELSE story_points END,
      estimate_hours = CASE WHEN p_patch ? 'estimate_hours'
        THEN (p_patch ->> 'estimate_hours')::numeric ELSE estimate_hours END,
      assignee_id = assignee,
      board_column = new_column,
      swimlane = CASE WHEN p_patch ? 'swimlane' THEN p_patch ->> 'swimlane' ELSE swimlane END,
      service_class = svc,
      wip_override_reason = CASE WHEN p_patch ? 'wip_override_reason'
        THEN nullif(p_patch ->> 'wip_override_reason', '') ELSE wip_override_reason END,
      rank = coalesce((p_patch ->> 'rank')::numeric, rank),
      due_at = CASE WHEN p_patch ? 'due_at'
        THEN nullif(p_patch ->> 'due_at', '')::timestamptz ELSE due_at END,
      acceptance_criteria = criteria,
      dor_checked = CASE WHEN p_patch ? 'dor_checked'
        THEN coalesce(p_patch -> 'dor_checked', '[]'::jsonb) ELSE dor_checked END,
      dod_checked = CASE WHEN p_patch ? 'dod_checked'
        THEN coalesce(p_patch -> 'dod_checked', '[]'::jsonb) ELSE dod_checked END,
      delivery_track = coalesce(nullif(p_patch ->> 'delivery_track', ''), delivery_track),
      rollup_weight = coalesce((p_patch ->> 'rollup_weight')::numeric, rollup_weight),
      version = version + 1, updated_at = now()
     WHERE id = cur.id RETURNING * INTO r;
  END IF;
  PERFORM public.log_audit_write('agile_work_item_save', 'agile_work_item', r.id::text,
    coalesce(to_jsonb(cur), '{}'::jsonb), to_jsonb(r), btrim(p_reason));
  RETURN to_jsonb(r);
END $$;

-- ---------------------------------------------------------------------------
-- Sprint door (97033 door extended in place): Sprint Goal required to
-- activate (Scrum/Hybrid), one active sprint per project, capacity check
-- at activation, and carryover of incomplete items counted on both the
-- closing sprint and each carried item with its origin sprint kept.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.agile_sprint_save(
  p_project_id uuid, p_sprint_id uuid, p_patch jsonb, p_reason text, p_version int)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.agile_sprints%ROWTYPE;
  r public.agile_sprints%ROWTYPE; committed numeric; completed numeric;
  rolled int; nxt uuid; eff jsonb; new_status text; new_goal text; cap numeric;
BEGIN
  IF a IS NULL OR NOT public.app_assignment_project_visible(p_project_id, 'dashboard', 'edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_sprint_id IS NOT NULL THEN
    SELECT * INTO cur FROM public.agile_sprints
     WHERE id = p_sprint_id AND project_id = p_project_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND p_version <> cur.version THEN
      RAISE EXCEPTION 'stale version' USING ERRCODE = 'serialization_failure';
    END IF;
  END IF;
  eff := public.methodology_effective_config(p_project_id);
  new_status := coalesce(nullif(p_patch ->> 'status', ''), cur.status, 'planned');
  new_goal := CASE WHEN p_patch ? 'goal'
    THEN nullif(btrim(coalesce(p_patch ->> 'goal', '')), '') ELSE cur.goal END;
  IF new_status = 'active' AND coalesce(cur.status, 'planned') <> 'active' THEN
    IF (eff ->> 'delivery_methodology') IN ('scrum','hybrid')
       AND coalesce((eff #>> '{config,scrum,require_sprint_goal}')::boolean, true)
       AND new_goal IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object(
        'detail', 'sprint goal is required to activate a sprint'));
    END IF;
    IF (eff ->> 'delivery_methodology') IN ('scrum','hybrid')
       AND jsonb_array_length(coalesce(eff -> 'missing_required_roles', '[]'::jsonb)) > 0 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object(
        'detail', 'required methodology roles are missing; assign them before activating a sprint',
        'missing_required_roles', eff -> 'missing_required_roles'));
    END IF;
    IF EXISTS (SELECT 1 FROM public.agile_sprints s
                WHERE s.project_id = p_project_id AND s.status = 'active'
                  AND s.id IS DISTINCT FROM p_sprint_id) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object(
        'detail', 'another sprint is already active for this project'));
    END IF;
    cap := coalesce((p_patch ->> 'capacity_points')::numeric, cur.capacity_points, 0);
    IF cap > 0 AND p_sprint_id IS NOT NULL THEN
      SELECT coalesce(sum(story_points), 0) INTO committed
        FROM public.agile_work_items
       WHERE sprint_id = p_sprint_id AND status NOT IN ('done','cancelled');
      IF committed > cap
         AND coalesce(eff #>> '{config,scrum,capacity_mode}', 'warn') = 'block' THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object(
          'detail', 'sprint capacity exceeded',
          'capacity_points', cap, 'committed_points', committed));
      END IF;
      IF committed > cap
         AND coalesce(eff #>> '{config,scrum,capacity_mode}', 'warn') = 'warn' THEN
        PERFORM public.automation_emit_event('methodology',
          'sprint_capacity_exceeded',
          jsonb_build_object('project_id', p_project_id, 'sprint_id', p_sprint_id,
            'capacity_points', cap, 'committed_points', committed),
          'methodology.sprint_capacity_exceeded:' || p_sprint_id::text
            || ':' || committed::text);
      END IF;
    END IF;
  END IF;
  IF cur.id IS NULL THEN
    INSERT INTO public.agile_sprints
      (project_id, name, goal, status, starts_on, ends_on, capacity_points, created_by)
    VALUES (p_project_id, btrim(p_patch ->> 'name'), new_goal, new_status,
      nullif(p_patch ->> 'starts_on', '')::date,
      coalesce(nullif(p_patch ->> 'ends_on', '')::date,
        nullif(p_patch ->> 'starts_on', '')::date
          + (coalesce((eff #>> '{config,scrum,sprint_length_days}')::int, 14) - 1)),
      coalesce((p_patch ->> 'capacity_points')::numeric, 0), a)
    RETURNING * INTO r;
  ELSE
    UPDATE public.agile_sprints SET
      name = coalesce(nullif(btrim(coalesce(p_patch ->> 'name', '')), ''), name),
      goal = new_goal,
      status = new_status,
      starts_on = CASE WHEN p_patch ? 'starts_on'
        THEN nullif(p_patch ->> 'starts_on', '')::date ELSE starts_on END,
      ends_on = CASE WHEN p_patch ? 'ends_on'
        THEN nullif(p_patch ->> 'ends_on', '')::date ELSE ends_on END,
      capacity_points = coalesce((p_patch ->> 'capacity_points')::numeric, capacity_points),
      retro = CASE WHEN p_patch ? 'retro' THEN p_patch -> 'retro' ELSE retro END,
      version = version + 1, updated_at = now()
     WHERE id = cur.id RETURNING * INTO r;
  END IF;
  -- Sprint close: velocity snapshot, incomplete carryover, retro draft.
  IF r.status = 'closed' AND coalesce(cur.status, 'planned') <> 'closed' THEN
    nxt := nullif(p_patch ->> 'next_sprint_id', '')::uuid;
    IF nxt IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM public.agile_sprints s
          WHERE s.id = nxt AND s.project_id = p_project_id
            AND s.status IN ('planned','active')) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object(
        'detail', 'next_sprint_id must be a planned or active sprint of this project'));
    END IF;
    SELECT coalesce(sum(story_points), 0),
           coalesce(sum(story_points) FILTER (WHERE status = 'done'), 0)
      INTO committed, completed FROM public.agile_work_items WHERE sprint_id = r.id;
    UPDATE public.agile_work_items
       SET sprint_id = nxt, status = 'ready', board_column = 'ready',
           carryover_count = carryover_count + 1,
           origin_sprint_id = coalesce(origin_sprint_id, r.id),
           version = version + 1, updated_at = now()
     WHERE sprint_id = r.id AND status NOT IN ('done','cancelled');
    GET DIAGNOSTICS rolled = ROW_COUNT;
    UPDATE public.agile_sprints SET committed_points = committed,
      completed_points = completed, velocity_points = completed, closed_at = now(),
      carryover_count = rolled,
      retro = CASE WHEN retro = '{}'::jsonb THEN jsonb_build_object(
        'went_well', '[]'::jsonb, 'improve', '[]'::jsonb, 'actions', '[]'::jsonb,
        'draft_from', jsonb_build_object('committed_points', committed,
          'completed_points', completed, 'rolled_over_items', rolled,
          'goal', r.goal, 'next_sprint_id', nxt))
        ELSE retro END,
      updated_at = now()
     WHERE id = r.id RETURNING * INTO r;
    PERFORM public.automation_emit_event('methodology', 'sprint_closed',
      jsonb_build_object('project_id', p_project_id, 'sprint_id', r.id,
        'committed_points', committed, 'completed_points', completed,
        'velocity_points', completed, 'rolled_over_items', rolled,
        'next_sprint_id', nxt),
      'methodology.sprint_closed:' || r.id::text);
  END IF;
  PERFORM public.log_audit_write('agile_sprint_save', 'agile_sprint', r.id::text,
    coalesce(to_jsonb(cur), '{}'::jsonb), to_jsonb(r), btrim(p_reason));
  RETURN to_jsonb(r);
END $$;

-- ---------------------------------------------------------------------------
-- Flow metrics (Kanban + Scrum): lead/cycle percentiles, throughput,
-- aging WIP against per-class SLA, class-of-service breakdown, velocity
-- average and capacity of the active sprint, and cumulative-flow bands
-- reconstructed day by day from the immutable event history (the latest
-- event of each item at each day end), never from event counts.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.agile_flow_metrics(p_project_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE eff jsonb; win int; aging_warn int; result jsonb;
BEGIN
  eff := public.methodology_effective_config(p_project_id);
  win := coalesce((eff #>> '{config,kanban,throughput_window_days}')::int, 30);
  aging_warn := coalesce((eff #>> '{config,kanban,aging_wip_warn_hours}')::int, 72);
  SELECT jsonb_build_object(
    'project_id', p_project_id,
    'delivery_methodology', eff ->> 'delivery_methodology',
    'window_days', win,
    'lead_cycle', (SELECT jsonb_build_object(
        'done_items', count(*),
        'avg_lead_hours', avg(extract(epoch FROM completed_at - created_at) / 3600),
        'median_lead_hours', percentile_cont(0.5) WITHIN GROUP (
          ORDER BY extract(epoch FROM completed_at - created_at) / 3600),
        'p85_lead_hours', percentile_cont(0.85) WITHIN GROUP (
          ORDER BY extract(epoch FROM completed_at - created_at) / 3600),
        'avg_cycle_hours', avg(extract(epoch FROM completed_at - started_at) / 3600)
          FILTER (WHERE started_at IS NOT NULL),
        'median_cycle_hours', percentile_cont(0.5) WITHIN GROUP (
          ORDER BY extract(epoch FROM completed_at - started_at) / 3600)
          FILTER (WHERE started_at IS NOT NULL),
        'p85_cycle_hours', percentile_cont(0.85) WITHIN GROUP (
          ORDER BY extract(epoch FROM completed_at - started_at) / 3600)
          FILTER (WHERE started_at IS NOT NULL))
      FROM public.agile_work_items
     WHERE project_id = p_project_id AND completed_at IS NOT NULL),
    'throughput', jsonb_build_object(
      'window_days', win,
      'done_in_window', (SELECT count(*) FROM public.agile_work_items
        WHERE project_id = p_project_id AND completed_at IS NOT NULL
          AND completed_at >= current_date - (win - 1)),
      'avg_per_day', (SELECT count(*)::numeric / win FROM public.agile_work_items
        WHERE project_id = p_project_id AND completed_at IS NOT NULL
          AND completed_at >= current_date - (win - 1)),
      'by_day', coalesce((SELECT jsonb_agg(jsonb_build_object(
            'day', d.day, 'done_items', coalesce(n.cnt, 0),
            'done_points', coalesce(n.pts, 0)) ORDER BY d.day)
        FROM generate_series(current_date - (win - 1), current_date,
                             interval '1 day') d(day)
        LEFT JOIN (SELECT completed_at::date AS day, count(*) cnt,
                          sum(story_points) pts
                     FROM public.agile_work_items
                    WHERE project_id = p_project_id AND completed_at IS NOT NULL
                    GROUP BY 1) n ON n.day = d.day), '[]'::jsonb)),
    'wip_by_column', coalesce((SELECT jsonb_agg(jsonb_build_object(
          'column', c.col, 'wip_limit', c.lim, 'wip_count', c.cnt,
          'over_limit', c.lim > 0 AND c.cnt > c.lim) ORDER BY c.ord)
      FROM (SELECT col, ord,
              coalesce((eff #>> ARRAY['config','kanban','wip_limits', col])::int, 0) lim,
              (SELECT count(*) FROM public.agile_work_items i
                WHERE i.project_id = p_project_id AND i.board_column = col
                  AND i.status NOT IN ('done','cancelled')) cnt
              FROM unnest(ARRAY['backlog','ready','in_progress','review'])
                   WITH ORDINALITY AS u(col, ord)) c), '[]'::jsonb),
    'aging_wip', coalesce((SELECT jsonb_agg(row ORDER BY (row ->> 'age_hours')::numeric DESC)
      FROM (SELECT jsonb_build_object(
              'work_item_id', i.id, 'title', i.title, 'status', i.status,
              'board_column', i.board_column, 'service_class', i.service_class,
              'assignee_id', i.assignee_id,
              'age_hours', round((extract(epoch FROM now()
                - coalesce(i.started_at, i.created_at)) / 3600)::numeric, 1),
              'sla_hours', coalesce((eff #>> ARRAY['config','kanban','sla_hours',
                i.service_class])::int, 168),
              'sla_breached', extract(epoch FROM now()
                - coalesce(i.started_at, i.created_at)) / 3600
                > coalesce((eff #>> ARRAY['config','kanban','sla_hours',
                    i.service_class])::int, 168),
              'aging_warn', extract(epoch FROM now()
                - coalesce(i.started_at, i.created_at)) / 3600 > aging_warn,
              'due_at', i.due_at) row
            FROM public.agile_work_items i
           WHERE i.project_id = p_project_id
             AND i.status IN ('ready','in_progress','review','blocked')) x),
      '[]'::jsonb),
    'service_classes', coalesce((SELECT jsonb_agg(jsonb_build_object(
          'service_class', g.service_class,
          'open_items', g.open_items, 'done_items', g.done_items,
          'sla_hours', coalesce((eff #>> ARRAY['config','kanban','sla_hours',
            g.service_class])::int, 168),
          'sla_breached_open', g.breached,
          'avg_lead_hours', g.avg_lead) ORDER BY g.service_class)
      FROM (SELECT i.service_class,
              count(*) FILTER (WHERE i.status NOT IN ('done','cancelled')) open_items,
              count(*) FILTER (WHERE i.status = 'done') done_items,
              count(*) FILTER (WHERE i.status NOT IN ('done','cancelled')
                AND extract(epoch FROM now() - coalesce(i.started_at, i.created_at)) / 3600
                  > coalesce((eff #>> ARRAY['config','kanban','sla_hours',
                      i.service_class])::int, 168)) breached,
              avg(extract(epoch FROM i.completed_at - i.created_at) / 3600)
                FILTER (WHERE i.completed_at IS NOT NULL) avg_lead
              FROM public.agile_work_items i
             WHERE i.project_id = p_project_id
             GROUP BY i.service_class) g), '[]'::jsonb),
    'velocity', jsonb_build_object(
      'window', coalesce((eff #>> '{config,scrum,velocity_window}')::int, 3),
      'avg_velocity_points', (SELECT avg(velocity_points) FROM (
          SELECT velocity_points FROM public.agile_sprints
           WHERE project_id = p_project_id AND status = 'closed'
             AND velocity_points IS NOT NULL
           ORDER BY closed_at DESC NULLS LAST, created_at DESC
           LIMIT coalesce((eff #>> '{config,scrum,velocity_window}')::int, 3)) v),
      'history', coalesce((SELECT jsonb_agg(jsonb_build_object(
            'sprint_id', s.id, 'name', s.name, 'goal', s.goal,
            'capacity_points', s.capacity_points,
            'committed_points', s.committed_points,
            'completed_points', s.completed_points,
            'velocity_points', s.velocity_points,
            'carryover_count', s.carryover_count,
            'closed_at', s.closed_at) ORDER BY s.closed_at)
        FROM public.agile_sprints s
       WHERE s.project_id = p_project_id AND s.status = 'closed'), '[]'::jsonb)),
    'active_sprint_capacity', (SELECT jsonb_build_object(
          'sprint_id', s.id, 'name', s.name, 'goal', s.goal,
          'capacity_points', s.capacity_points,
          'committed_points', coalesce((SELECT sum(i.story_points)
              FROM public.agile_work_items i
             WHERE i.sprint_id = s.id AND i.status NOT IN ('done','cancelled')), 0),
          'done_points', coalesce((SELECT sum(i.story_points)
              FROM public.agile_work_items i
             WHERE i.sprint_id = s.id AND i.status = 'done'), 0),
          'utilization_percent', CASE WHEN s.capacity_points > 0 THEN
            round(100 * coalesce((SELECT sum(i.story_points)
              FROM public.agile_work_items i
             WHERE i.sprint_id = s.id AND i.status NOT IN ('done','cancelled')), 0)
              / s.capacity_points, 1) END,
          'over_capacity', s.capacity_points > 0 AND coalesce(
            (SELECT sum(i.story_points) FROM public.agile_work_items i
              WHERE i.sprint_id = s.id AND i.status NOT IN ('done','cancelled')), 0)
            > s.capacity_points)
        FROM public.agile_sprints s
       WHERE s.project_id = p_project_id AND s.status = 'active'
       ORDER BY s.starts_on NULLS LAST, s.created_at LIMIT 1),
    'cfd', coalesce((SELECT jsonb_agg(jsonb_build_object(
          'day', c.day, 'backlog', c.backlog, 'ready', c.ready,
          'in_progress', c.in_progress, 'review', c.review,
          'blocked', c.blocked, 'done', c.done, 'total', c.total)
        ORDER BY c.day)
      FROM (SELECT d.day,
              count(*) FILTER (WHERE last_status = 'backlog') backlog,
              count(*) FILTER (WHERE last_status = 'ready') ready,
              count(*) FILTER (WHERE last_status = 'in_progress') in_progress,
              count(*) FILTER (WHERE last_status = 'review') review,
              count(*) FILTER (WHERE last_status = 'blocked') blocked,
              count(*) FILTER (WHERE last_status = 'done') done,
              count(last_status) total
            FROM generate_series(current_date - (win - 1), current_date,
                                 interval '1 day') d(day)
            LEFT JOIN LATERAL (
              SELECT DISTINCT ON (e.work_item_id) e.to_status AS last_status
                FROM public.agile_work_item_events e
               WHERE e.project_id = p_project_id AND e.to_status IS NOT NULL
                 AND e.to_status <> 'cancelled'
                 AND e.created_at < d.day + interval '1 day'
               ORDER BY e.work_item_id, e.created_at DESC, e.id DESC) last ON true
            GROUP BY d.day) c), '[]'::jsonb))
  INTO result;
  RETURN result;
END $$;

-- ---------------------------------------------------------------------------
-- Hybrid auto-rollup: one project_id split into the stage_gate track
-- (WBS nodes + task instances of the project sites) and the agile track
-- (agile_work_items). A WBS node / task instance linked to a live agile
-- item is excluded from the stage_gate track and counted once, weighted,
-- in the agile track: zero double counting by construction. The combined
-- percent blends the two track percents by hybrid.agile_track_weight_percent
-- (a track with no work does not drag the blend). Links are returned in
-- both directions (by item and by node/task).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.methodology_hybrid_rollup(p_project_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE eff jsonb; agile_w numeric; agile_done numeric; gate_w numeric;
  gate_done numeric; agile_pct numeric; gate_pct numeric; blend numeric;
  links jsonb;
BEGIN
  eff := public.methodology_effective_config(p_project_id);
  SELECT coalesce(sum(rollup_weight * coalesce(nullif(story_points, 0), 1)), 0),
         coalesce(sum(rollup_weight * coalesce(nullif(story_points, 0), 1))
           FILTER (WHERE status = 'done'), 0)
    INTO agile_w, agile_done
    FROM public.agile_work_items
   WHERE project_id = p_project_id AND status <> 'cancelled';
  SELECT coalesce(sum(w), 0), coalesce(sum(w) FILTER (WHERE done), 0)
    INTO gate_w, gate_done
    FROM (
      SELECT greatest(coalesce(n.effort_days, 0), 1)::numeric AS w,
             n.status = 'done' AS done
        FROM public.pmo_wbs_nodes n
        JOIN public.sites st ON st.id = n.site_id
       WHERE st.project_id = p_project_id AND n.removed_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM public.agile_work_items i
                          WHERE i.wbs_node_id = n.id AND i.status <> 'cancelled')
      UNION ALL
      SELECT 1::numeric, t.state::text IN ('approved','na','skipped')
        FROM public.task_instances t
        JOIN public.sites st ON st.id = t.site_id
       WHERE st.project_id = p_project_id
         AND NOT EXISTS (SELECT 1 FROM public.agile_work_items i
                          WHERE i.task_instance_id = t.id
                            AND i.status <> 'cancelled')) g;
  agile_pct := CASE WHEN agile_w > 0 THEN round(100 * agile_done / agile_w, 2) END;
  gate_pct := CASE WHEN gate_w > 0 THEN round(100 * gate_done / gate_w, 2) END;
  blend := coalesce((eff #>> '{config,hybrid,agile_track_weight_percent}')::numeric, 50);
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'work_item_id', i.id, 'title', i.title, 'status', i.status,
      'delivery_track', i.delivery_track, 'rollup_weight', i.rollup_weight,
      'wbs_node_id', i.wbs_node_id,
      'wbs_code', (SELECT n.code FROM public.pmo_wbs_nodes n WHERE n.id = i.wbs_node_id),
      'task_instance_id', i.task_instance_id,
      'task_state', (SELECT t.state::text FROM public.task_instances t
                      WHERE t.id = i.task_instance_id))
    ORDER BY i.created_at), '[]'::jsonb)
    INTO links
    FROM public.agile_work_items i
   WHERE i.project_id = p_project_id AND i.status <> 'cancelled'
     AND (i.wbs_node_id IS NOT NULL OR i.task_instance_id IS NOT NULL);
  RETURN jsonb_build_object(
    'project_id', p_project_id,
    'delivery_methodology', eff ->> 'delivery_methodology',
    'auto_rollup', coalesce((eff #>> '{config,hybrid,auto_rollup}')::boolean, true),
    'agile_track', jsonb_build_object(
      'total_weight', agile_w, 'done_weight', agile_done,
      'progress_percent', agile_pct,
      'items', (SELECT count(*) FROM public.agile_work_items
                 WHERE project_id = p_project_id AND status <> 'cancelled'),
      'done_items', (SELECT count(*) FROM public.agile_work_items
                      WHERE project_id = p_project_id AND status = 'done')),
    'stage_gate_track', jsonb_build_object(
      'total_weight', gate_w, 'done_weight', gate_done,
      'progress_percent', gate_pct,
      'wbs_nodes', (SELECT count(*) FROM public.pmo_wbs_nodes n
                      JOIN public.sites st ON st.id = n.site_id
                     WHERE st.project_id = p_project_id AND n.removed_at IS NULL),
      'task_instances', (SELECT count(*) FROM public.task_instances t
                           JOIN public.sites st ON st.id = t.site_id
                          WHERE st.project_id = p_project_id),
      'linked_excluded_from_track', jsonb_array_length(links)),
    'agile_track_weight_percent', blend,
    'combined_progress_percent', CASE
      WHEN agile_pct IS NOT NULL AND gate_pct IS NOT NULL
        THEN round((agile_pct * blend + gate_pct * (100 - blend)) / 100, 2)
      WHEN agile_pct IS NOT NULL THEN agile_pct
      ELSE gate_pct END,
    'links', links,
    'links_by_wbs_node', coalesce((SELECT jsonb_agg(jsonb_build_object(
          'wbs_node_id', l -> 'wbs_node_id', 'wbs_code', l -> 'wbs_code',
          'work_item_id', l -> 'work_item_id', 'status', l -> 'status'))
        FROM jsonb_array_elements(links) l
       WHERE l ->> 'wbs_node_id' IS NOT NULL), '[]'::jsonb),
    'links_by_task_instance', coalesce((SELECT jsonb_agg(jsonb_build_object(
          'task_instance_id', l -> 'task_instance_id',
          'task_state', l -> 'task_state',
          'work_item_id', l -> 'work_item_id', 'status', l -> 'status'))
        FROM jsonb_array_elements(links) l
       WHERE l ->> 'task_instance_id' IS NOT NULL), '[]'::jsonb));
END $$;

-- ---------------------------------------------------------------------------
-- Board (97033 door extended in place): burnup is its own done-points
-- series with an ideal line (it no longer aliases burndown), CFD comes
-- from the cumulative reconstruction, and flow metrics + hybrid rollup
-- ride the same response so every consumer reads one source.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.agile_board(p_project_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE eff jsonb; items jsonb; sprints jsonb; releases jsonb; metrics jsonb;
  sites jsonb; violations jsonb; burndown jsonb; burnup jsonb; flow jsonb;
  active_sprint uuid; sprint_start date; sprint_end date; scope_pts numeric;
BEGIN
  eff := public.methodology_effective_config(p_project_id);
  SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.board_column, i.rank, i.created_at),
           '[]'::jsonb)
    INTO items FROM public.agile_work_items i WHERE i.project_id = p_project_id;
  SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.starts_on NULLS LAST, s.created_at),
           '[]'::jsonb)
    INTO sprints FROM public.agile_sprints s WHERE s.project_id = p_project_id;
  SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.target_date NULLS LAST, r.created_at),
           '[]'::jsonb)
    INTO releases FROM public.agile_releases r WHERE r.project_id = p_project_id;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'site_code', s.site_code,
      'name', s.name, 'name_ar', s.name_ar) ORDER BY s.site_code), '[]'::jsonb)
    INTO sites FROM public.sites s WHERE s.project_id = p_project_id;
  SELECT id, starts_on, ends_on INTO active_sprint, sprint_start, sprint_end
    FROM public.agile_sprints
   WHERE project_id = p_project_id AND status = 'active'
   ORDER BY starts_on NULLS LAST, created_at LIMIT 1;
  flow := public.agile_flow_metrics(p_project_id);
  SELECT jsonb_build_object(
      'total_items', count(*),
      'done_items', count(*) FILTER (WHERE status = 'done'),
      'blocked_items', count(*) FILTER (WHERE status = 'blocked'),
      'total_points', coalesce(sum(story_points), 0),
      'done_points', coalesce(sum(story_points) FILTER (WHERE status = 'done'), 0),
      'remaining_points', coalesce(sum(story_points)
        FILTER (WHERE status NOT IN ('done','cancelled')), 0),
      'avg_cycle_hours', flow #> '{lead_cycle,avg_cycle_hours}',
      'avg_lead_hours', flow #> '{lead_cycle,avg_lead_hours}',
      'median_lead_hours', flow #> '{lead_cycle,median_lead_hours}',
      'p85_lead_hours', flow #> '{lead_cycle,p85_lead_hours}',
      'throughput_avg_per_day', flow #> '{throughput,avg_per_day}',
      'avg_velocity_points', flow #> '{velocity,avg_velocity_points}',
      'velocity_history', flow #> '{velocity,history}')
    INTO metrics FROM public.agile_work_items WHERE project_id = p_project_id;
  violations := coalesce((SELECT jsonb_agg(v) FROM (
    SELECT jsonb_build_object('column', c.col, 'wip_limit', c.wip_limit,
             'wip_count', c.wip_count) v
      FROM jsonb_to_recordset(flow -> 'wip_by_column')
           AS c(col text, wip_limit int, wip_count int, over_limit boolean)
     WHERE c.over_limit) x), '[]'::jsonb);
  SELECT coalesce(sum(story_points), 0) INTO scope_pts
    FROM public.agile_work_items
   WHERE project_id = p_project_id AND status <> 'cancelled'
     AND (active_sprint IS NULL OR sprint_id = active_sprint);
  SELECT coalesce(jsonb_agg(jsonb_build_object('day', d.day,
      'remaining_points', greatest(0, scope_pts - done.pts),
      'done_points', done.pts,
      'scope_points', scope_pts,
      'ideal_remaining_points', CASE
        WHEN sprint_start IS NOT NULL AND sprint_end IS NOT NULL
             AND sprint_end > sprint_start
        THEN round(greatest(0, scope_pts * (sprint_end - d.day::date)::numeric
             / (sprint_end - sprint_start)), 2) END) ORDER BY d.day), '[]'::jsonb)
    INTO burndown
    FROM generate_series(coalesce(sprint_start, current_date - 29),
                         coalesce(sprint_end, current_date),
                         interval '1 day') d(day)
    CROSS JOIN LATERAL (SELECT coalesce(sum(story_points), 0) pts
                          FROM public.agile_work_items
                         WHERE project_id = p_project_id AND status = 'done'
                           AND (active_sprint IS NULL OR sprint_id = active_sprint)
                           AND completed_at IS NOT NULL
                           AND completed_at::date <= d.day) done;
  SELECT coalesce(jsonb_agg(jsonb_build_object('day', d.day,
      'done_points', done.pts, 'scope_points', scope_pts) ORDER BY d.day),
      '[]'::jsonb)
    INTO burnup
    FROM generate_series(coalesce(sprint_start, current_date - 29),
                         coalesce(sprint_end, current_date),
                         interval '1 day') d(day)
    CROSS JOIN LATERAL (SELECT coalesce(sum(story_points), 0) pts
                          FROM public.agile_work_items
                         WHERE project_id = p_project_id AND status = 'done'
                           AND (active_sprint IS NULL OR sprint_id = active_sprint)
                           AND completed_at IS NOT NULL
                           AND completed_at::date <= d.day) done;
  RETURN jsonb_build_object('effective', eff, 'items', items, 'sprints', sprints,
    'releases', releases, 'metrics', metrics, 'wip_violations', violations,
    'burndown', burndown, 'burnup', burnup, 'cfd', flow -> 'cfd',
    'flow_metrics', flow,
    'hybrid_rollup', public.methodology_hybrid_rollup(p_project_id),
    'sites', sites, 'active_sprint_id', active_sprint);
END $$;


-- ---------------------------------------------------------------------------
-- Local AI suggestion decisions (HITL): accept/reject is persisted with
-- the deciding actor and reason and written to the one audit log; the
-- suggestion itself never executes (can_execute stays false).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.steering_methodology_ai_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE CASCADE,
  suggestion_key text NOT NULL CHECK (char_length(btrim(suggestion_key)) BETWEEN 1 AND 300),
  kind text NOT NULL CHECK (char_length(btrim(kind)) BETWEEN 1 AND 80),
  decision text NOT NULL CHECK (decision IN ('accepted','rejected')),
  suggestion jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(suggestion) = 'object'),
  reason text NOT NULL CHECK (char_length(btrim(reason)) >= 3),
  decided_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS steering_methodology_ai_decisions_project
  ON public.steering_methodology_ai_decisions (project_id, created_at DESC);
DO $$ DECLARE roles text; BEGIN
  SELECT string_agg(rolname, ', ') INTO roles FROM pg_roles WHERE rolname = 'sham_definer';
  EXECUTE 'ALTER TABLE public.steering_methodology_ai_decisions ENABLE ROW LEVEL SECURITY';
  EXECUTE 'ALTER TABLE public.steering_methodology_ai_decisions FORCE ROW LEVEL SECURITY';
  EXECUTE 'REVOKE ALL ON public.steering_methodology_ai_decisions FROM PUBLIC';
  IF roles IS NOT NULL THEN
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.steering_methodology_ai_decisions',
                   'steering_methodology_ai_decisions_definer');
    EXECUTE format('CREATE POLICY %I ON public.steering_methodology_ai_decisions FOR ALL TO %s USING (true) WITH CHECK (true)',
                   'steering_methodology_ai_decisions_definer', roles);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.steering_methodology_ai_decisions TO %s', roles);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.methodology_ai_decision_save(
  p_project_id uuid, p_body jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r public.steering_methodology_ai_decisions%ROWTYPE;
BEGIN
  IF a IS NULL OR NOT public.app_assignment_project_visible(p_project_id, 'dashboard', 'edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce(p_body ->> 'decision', '') NOT IN ('accepted','rejected')
     OR nullif(btrim(coalesce(p_body ->> 'suggestion_key', '')), '') IS NULL
     OR nullif(btrim(coalesce(p_body ->> 'kind', '')), '') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'suggestion_key, kind and decision (accepted|rejected) are required'));
  END IF;
  INSERT INTO public.steering_methodology_ai_decisions
    (project_id, suggestion_key, kind, decision, suggestion, reason, decided_by)
  VALUES (p_project_id, btrim(p_body ->> 'suggestion_key'), btrim(p_body ->> 'kind'),
    p_body ->> 'decision',
    CASE WHEN jsonb_typeof(p_body -> 'suggestion') = 'object'
         THEN p_body -> 'suggestion' ELSE '{}'::jsonb END,
    btrim(p_reason), a)
  RETURNING * INTO r;
  PERFORM public.log_audit_write('methodology_ai_decision_save',
    'methodology_ai_decision', r.id::text, '{}'::jsonb, to_jsonb(r), btrim(p_reason));
  PERFORM public.automation_emit_event('methodology', 'ai_suggestion_' || r.decision,
    jsonb_build_object('project_id', p_project_id, 'decision_id', r.id,
      'suggestion_key', r.suggestion_key, 'kind', r.kind, 'decision', r.decision,
      'can_execute', false),
    'methodology.ai_suggestion:' || r.id::text);
  RETURN to_jsonb(r) || jsonb_build_object('can_execute', false,
    'human_in_the_loop', true);
END $$;


-- ---------------------------------------------------------------------------
-- Outbox intake names: automation_emit_event accepts only
-- ^[a-z][a-z0-9_]{1,60}$ for source and event, so the dotted event names
-- merged in 97033 (governance.policy_updated, methodology.project_updated,
-- methodology.release_*) were rejected at intake and the write rolled back.
-- Redefine those three doors verbatim with underscore event names
-- (policy_updated, project_updated, release_<status>); dedupe keys keep
-- their canonical dotted form. The intake regex is not relaxed.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.governance_policy_save(
  p_scope_type text, p_scope_id uuid, p_policy jsonb, p_reason text, p_version int)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.governance_scope_policies%ROWTYPE; r jsonb; ch uuid;
BEGIN
  IF a IS NULL OR NOT public.app_can('settings', 'edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_scope_type NOT IN ('org','portfolio','program','project') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'unknown scope_type'));
  END IF;
  SELECT * INTO cur FROM public.governance_scope_policies
   WHERE scope_type = p_scope_type AND scope_id IS NOT DISTINCT FROM p_scope_id FOR UPDATE;
  IF FOUND AND p_version IS NOT NULL AND p_version <> cur.version THEN
    RAISE EXCEPTION 'stale version' USING ERRCODE = 'serialization_failure';
  END IF;
  INSERT INTO public.governance_scope_policies AS g
    (scope_type, scope_id, project_board_mode, ccb_mode, fallback_authority,
     tier_rules, escalation_policy, auto_provision_board_on_tier,
     hide_disabled_modules_in_ui, allow_minor_changes_without_board,
     minor_change_max_amount, minor_change_max_days, prevent_silent_approval,
     audit_reason_required, default_methodology, methodology_config,
     updated_by, updated_reason)
  VALUES (p_scope_type, p_scope_id,
     p_policy ->> 'project_board_mode', p_policy ->> 'ccb_mode',
     p_policy ->> 'fallback_authority', p_policy -> 'tier_rules',
     p_policy -> 'escalation_policy',
     (p_policy ->> 'auto_provision_board_on_tier')::boolean,
     (p_policy ->> 'hide_disabled_modules_in_ui')::boolean,
     (p_policy ->> 'allow_minor_changes_without_board')::boolean,
     (p_policy ->> 'minor_change_max_amount')::numeric,
     (p_policy ->> 'minor_change_max_days')::int,
     (p_policy ->> 'prevent_silent_approval')::boolean,
     (p_policy ->> 'audit_reason_required')::boolean,
     nullif(p_policy ->> 'default_methodology', ''),
     CASE WHEN p_policy ? 'methodology_config' THEN p_policy -> 'methodology_config' END,
     a, btrim(p_reason))
  ON CONFLICT (scope_type, coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid))
  DO UPDATE SET
     project_board_mode = EXCLUDED.project_board_mode,
     ccb_mode = EXCLUDED.ccb_mode,
     fallback_authority = EXCLUDED.fallback_authority,
     tier_rules = EXCLUDED.tier_rules,
     escalation_policy = EXCLUDED.escalation_policy,
     auto_provision_board_on_tier = EXCLUDED.auto_provision_board_on_tier,
     hide_disabled_modules_in_ui = EXCLUDED.hide_disabled_modules_in_ui,
     allow_minor_changes_without_board = EXCLUDED.allow_minor_changes_without_board,
     minor_change_max_amount = EXCLUDED.minor_change_max_amount,
     minor_change_max_days = EXCLUDED.minor_change_max_days,
     prevent_silent_approval = EXCLUDED.prevent_silent_approval,
     audit_reason_required = EXCLUDED.audit_reason_required,
     default_methodology = CASE WHEN p_policy ? 'default_methodology'
       THEN EXCLUDED.default_methodology ELSE g.default_methodology END,
     methodology_config = CASE WHEN p_policy ? 'methodology_config'
       THEN EXCLUDED.methodology_config ELSE g.methodology_config END,
     version = g.version + 1, updated_by = a,
     updated_reason = btrim(p_reason), updated_at = now()
  RETURNING to_jsonb(g) INTO r;
  IF p_scope_type = 'org' THEN
    UPDATE public.settings SET value = to_jsonb(coalesce(r ->> 'project_board_mode', 'off') <> 'off'),
           updated_at = now() WHERE key = 'governance.project_board_enabled';
    UPDATE public.settings SET value = to_jsonb(coalesce(r ->> 'project_board_mode', 'off') = 'required_by_tier'),
           updated_at = now() WHERE key = 'governance.project_board_required_for_high_value';
    UPDATE public.settings SET value = coalesce(r #> '{escalation_policy,policy}', '"parent_steering"'::jsonb),
           updated_at = now() WHERE key = 'governance.project_board_default_escalation_policy';
  END IF;
  PERFORM public.log_audit_write('governance_policy_save', 'governance_scope_policy',
    coalesce(p_scope_id::text, 'org'), coalesce(to_jsonb(cur), '{}'::jsonb), r, btrim(p_reason));
  PERFORM public.automation_emit_event('governance', 'policy_updated',
    jsonb_build_object('scope_type', p_scope_type, 'scope_id', p_scope_id,
                       'version', (r ->> 'version')::int),
    'governance.policy_updated:' || p_scope_type || ':' || coalesce(p_scope_id::text, 'org')
      || ':' || (r ->> 'version'));
  FOR ch IN SELECT id FROM public.pmo_change_requests
             WHERE status IN ('submitted','under_review')
               AND (p_scope_type = 'org'
                    OR (p_scope_type = 'project' AND project_id = p_scope_id)
                    OR (p_scope_type = 'program' AND programme_id = p_scope_id)
                    OR (p_scope_type = 'portfolio' AND portfolio_id = p_scope_id))
  LOOP
    PERFORM public.resolve_change_authority(ch);
  END LOOP;
  RETURN r || jsonb_build_object('inherited', false);
END $$;

CREATE OR REPLACE FUNCTION public.methodology_project_save(
  p_project_id uuid, p_patch jsonb, p_reason text, p_version int)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); p public.projects%ROWTYPE; cfg jsonb;
  new_meth text; started boolean;
BEGIN
  IF a IS NULL OR NOT public.app_assignment_project_visible(p_project_id, 'dashboard', 'edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO p FROM public.projects WHERE id = p_project_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NOT NULL AND p_version <> p.methodology_version THEN
    RAISE EXCEPTION 'stale version' USING ERRCODE = 'serialization_failure';
  END IF;
  new_meth := coalesce(nullif(p_patch ->> 'delivery_methodology', ''), p.delivery_methodology);
  IF new_meth NOT IN ('waterfall','scrum','kanban','hybrid') THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'unknown delivery_methodology'));
  END IF;
  cfg := public.methodology_settings_read();
  started := p.status IN ('active','on_hold','complete')
    OR EXISTS (SELECT 1 FROM public.agile_work_items WHERE project_id = p.id)
    OR EXISTS (SELECT 1 FROM public.agile_sprints WHERE project_id = p.id);
  IF new_meth <> p.delivery_methodology AND started
     AND NOT coalesce((cfg ->> 'allow_switch_after_start')::boolean, false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'methodology switch after start is disabled in settings'));
  END IF;
  UPDATE public.projects SET
    delivery_methodology = new_meth,
    agile_board_config = CASE WHEN p_patch ? 'agile_board_config'
      THEN p_patch -> 'agile_board_config' ELSE agile_board_config END,
    handover_mode = coalesce(nullif(p_patch ->> 'handover_mode', ''), handover_mode),
    methodology_version = methodology_version + 1, updated_at = now()
   WHERE id = p.id RETURNING * INTO p;
  PERFORM public.log_audit_write('methodology_project_save', 'project', p.id::text,
    jsonb_build_object('delivery_methodology', new_meth), to_jsonb(p), btrim(p_reason));
  PERFORM public.automation_emit_event('methodology', 'project_updated',
    jsonb_build_object('project_id', p.id, 'delivery_methodology', p.delivery_methodology,
      'version', p.methodology_version),
    'methodology.project_updated:' || p.id::text || ':' || p.methodology_version::text);
  RETURN public.methodology_effective_config(p.id);
END $$;

CREATE OR REPLACE FUNCTION public.agile_release_save(
  p_project_id uuid, p_release_id uuid, p_patch jsonb, p_reason text, p_version int)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.agile_releases%ROWTYPE;
  r public.agile_releases%ROWTYPE; eff jsonb; tol numeric; scope_pct numeric;
  meth text; gov_ref text;
BEGIN
  IF a IS NULL OR NOT public.app_assignment_project_visible(p_project_id, 'dashboard', 'edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_release_id IS NOT NULL THEN
    SELECT * INTO cur FROM public.agile_releases
     WHERE id = p_release_id AND project_id = p_project_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND p_version <> cur.version THEN
      RAISE EXCEPTION 'stale version' USING ERRCODE = 'serialization_failure';
    END IF;
  END IF;
  eff := public.methodology_effective_config(p_project_id);
  meth := eff ->> 'delivery_methodology';
  tol := coalesce((eff #>> '{config,hybrid,fix_flex_tolerance_percent}')::numeric, 10);
  scope_pct := coalesce((p_patch ->> 'scope_change_percent')::numeric,
                        cur.scope_change_percent, 0);
  gov_ref := coalesce(nullif(p_patch ->> 'governance_decision_ref', ''),
                      cur.governance_decision_ref);
  -- Hybrid Fix/Flex: scope change beyond tolerance needs a governance
  -- Stage Gate / CCB decision reference before the release can be ready.
  IF meth = 'hybrid'
     AND coalesce((eff #>> '{config,hybrid,stage_gates_enabled}')::boolean, true)
     AND coalesce(nullif(p_patch ->> 'status', ''), cur.status, 'planned')
       IN ('ready','released','handed_over')
     AND scope_pct > tol AND gov_ref IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'hybrid Fix/Flex tolerance exceeded; governance decision required',
      'scope_change_percent', scope_pct, 'tolerance_percent', tol,
      'escalation_authority',
        coalesce(eff #>> '{config,hybrid,escalation_authority}', 'steering_committee')));
  END IF;
  IF coalesce(nullif(p_patch ->> 'status', ''), cur.status, 'planned') = 'handed_over'
     AND coalesce(nullif(p_patch ->> 'handover_record_ref', ''), cur.handover_record_ref) IS NULL
     AND coalesce(nullif(p_patch ->> 'site_id', '')::uuid, cur.site_id) IS NULL
     AND coalesce(nullif(p_patch ->> 'om_workflow_ref', ''), cur.om_workflow_ref) IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'handed_over requires a handover record, site, or O&M workflow link'));
  END IF;
  IF cur.id IS NULL THEN
    INSERT INTO public.agile_releases
      (project_id, name, version_label, status, target_date, handover_mode,
       handover_record_ref, site_id, om_workflow_ref, governance_decision_ref,
       scope_change_percent, created_by)
    VALUES (p_project_id, btrim(p_patch ->> 'name'), p_patch ->> 'version_label',
      coalesce(nullif(p_patch ->> 'status', ''), 'planned'),
      nullif(p_patch ->> 'target_date', '')::date,
      coalesce(nullif(p_patch ->> 'handover_mode', ''), 'agile_release'),
      nullif(p_patch ->> 'handover_record_ref', ''),
      nullif(p_patch ->> 'site_id', '')::uuid,
      nullif(p_patch ->> 'om_workflow_ref', ''), gov_ref, scope_pct, a)
    RETURNING * INTO r;
  ELSE
    UPDATE public.agile_releases SET
      name = coalesce(nullif(btrim(coalesce(p_patch ->> 'name', '')), ''), name),
      version_label = CASE WHEN p_patch ? 'version_label'
        THEN p_patch ->> 'version_label' ELSE version_label END,
      status = coalesce(nullif(p_patch ->> 'status', ''), status),
      target_date = CASE WHEN p_patch ? 'target_date'
        THEN nullif(p_patch ->> 'target_date', '')::date ELSE target_date END,
      handover_mode = coalesce(nullif(p_patch ->> 'handover_mode', ''), handover_mode),
      handover_record_ref = CASE WHEN p_patch ? 'handover_record_ref'
        THEN nullif(p_patch ->> 'handover_record_ref', '') ELSE handover_record_ref END,
      site_id = CASE WHEN p_patch ? 'site_id'
        THEN nullif(p_patch ->> 'site_id', '')::uuid ELSE site_id END,
      om_workflow_ref = CASE WHEN p_patch ? 'om_workflow_ref'
        THEN nullif(p_patch ->> 'om_workflow_ref', '') ELSE om_workflow_ref END,
      governance_decision_ref = gov_ref,
      scope_change_percent = scope_pct,
      released_at = CASE WHEN coalesce(nullif(p_patch ->> 'status', ''), status) = 'released'
        THEN coalesce(released_at, now()) ELSE released_at END,
      handed_over_at = CASE WHEN coalesce(nullif(p_patch ->> 'status', ''), status) = 'handed_over'
        THEN coalesce(handed_over_at, now()) ELSE handed_over_at END,
      version = version + 1, updated_at = now()
     WHERE id = cur.id RETURNING * INTO r;
  END IF;
  IF r.status IS DISTINCT FROM cur.status THEN
    PERFORM public.automation_emit_event('methodology', 'release_' || r.status,
      jsonb_build_object('project_id', p_project_id, 'release_id', r.id,
        'status', r.status, 'handover_record_ref', r.handover_record_ref,
        'site_id', r.site_id, 'om_workflow_ref', r.om_workflow_ref),
      'methodology.release:' || r.id::text || ':' || r.status || ':' || r.version::text);
  END IF;
  PERFORM public.log_audit_write('agile_release_save', 'agile_release', r.id::text,
    coalesce(to_jsonb(cur), '{}'::jsonb), to_jsonb(r), btrim(p_reason));
  RETURN to_jsonb(r);
END $$;

-- Least-privilege EXECUTE: application role only, never PUBLIC. The
-- definer role reads only the three link targets the hybrid rollup joins.
DO $$ DECLARE fn text; BEGIN
  REVOKE ALL ON FUNCTION public.methodology_settings_read() FROM PUBLIC;
  FOREACH fn IN ARRAY ARRAY[
    'public.methodology_default_config()',
    'public.methodology_settings_save(jsonb,text,int)',
    'public.agile_work_item_save(uuid,uuid,jsonb,text,int)',
    'public.agile_sprint_save(uuid,uuid,jsonb,text,int)',
    'public.agile_flow_metrics(uuid)',
    'public.methodology_hybrid_rollup(uuid)',
    'public.agile_board(uuid)',
    'public.methodology_ai_decision_save(uuid,jsonb,text)',
    'public.governance_policy_save(text,uuid,jsonb,text,int)',
    'public.methodology_project_save(uuid,jsonb,text,int)',
    'public.agile_release_save(uuid,uuid,jsonb,text,int)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', fn);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', fn);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE 'GRANT SELECT ON public.pmo_wbs_nodes, public.task_instances, '
      || 'public.sites TO sham_definer';
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON public.agile_work_items, '
      || 'public.agile_sprints TO sham_definer';
  END IF;
END $$;

-- Data-reset coverage for the AI decision table.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['sham_reset_owner'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT SELECT, UPDATE, DELETE ON public.steering_methodology_ai_decisions TO %I', r);
    END IF;
  END LOOP;
END $$;

-- Explicit methodology on project creation wins: the initiation trigger
-- (97033) must not overwrite a non-waterfall delivery_methodology given
-- at insert with the org default when no initiation payload exists.
CREATE OR REPLACE FUNCTION public.methodology_apply_initiation_trg()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE payload jsonb; meth text;
BEGIN
  SELECT p.payload INTO payload FROM public.plc22_initiation_packages p
   WHERE p.code = NEW.code ORDER BY p.created_at DESC LIMIT 1;
  meth := payload #>> '{identity,deliveryMethodology}';
  IF meth IS NULL AND coalesce(NEW.delivery_methodology, 'waterfall') = 'waterfall' THEN
    SELECT default_methodology INTO meth FROM public.governance_scope_policies
     WHERE scope_type = 'org';
  END IF;
  IF meth IN ('waterfall','scrum','kanban','hybrid') THEN
    NEW.delivery_methodology := meth;
  END IF;
  IF payload #>> '{identity,handoverMode}'
       IN ('standard','agile_release','hybrid_stage_gate') THEN
    NEW.handover_mode := payload #>> '{identity,handoverMode}';
  END IF;
  IF jsonb_typeof(payload #> '{identity,agileBoardConfig}') = 'object' THEN
    NEW.agile_board_config := payload #> '{identity,agileBoardConfig}';
  END IF;
  RETURN NEW;
END $$;
