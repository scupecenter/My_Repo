-- 999608_automation_task_actions: AUTO-12 on feat/batch1c-loops.
-- task_create / task_complete join the automation action catalogue.
-- Byte order runs 999608 before 4297/99977, so the final doors carry new
-- names that survive a fresh install: automation_flow_task_action_errs
-- (task actions validated here, the rest delegated to the existing
-- errs) and admin_automation_flow_save_v2 (the save door the API now
-- calls). automation_flow_task_actions executes the task actions of a
-- fired rule, deduped by automation_flow_task_runs; the daily run also
-- drains recent fires so event-trigger rules execute. task_create
-- rides the orchestration create switch, task_complete the transition
-- switch; both OFF by default. A multi-level task is never completed
-- by automation: it is reported multi_level_requires_human.
-- Register approval with an empty task_id auto-links the open task of
-- the same site and workflow register steps, then closes it.
-- Mirror: db/sql/999608_automation_task_actions.sql (byte-identical).
DO $b12843$ BEGIN
  IF to_regclass('public.register_records') IS NULL OR to_regclass('public.settings') IS NULL THEN RETURN; END IF;
  EXECUTE $b12843body$
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.automation_flow_task_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_id uuid NOT NULL,
  period_key text NOT NULL,
  target text NOT NULL,
  action_index integer NOT NULL CHECK (action_index >= 1),
  action_type text NOT NULL CHECK (action_type IN ('task_create', 'task_complete')),
  task_id uuid,
  status text NOT NULL DEFAULT 'done',
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (rule_id, period_key, target, action_index)
);
ALTER TABLE public.automation_flow_task_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_flow_task_runs FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                  AND tablename = 'automation_flow_task_runs'
                  AND policyname = 'automation_flow_task_runs_door') THEN
    CREATE POLICY automation_flow_task_runs_door ON public.automation_flow_task_runs
       TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_actor() IS NOT NULL
             OR coalesce(public.app_ctx_get('job_name'), '') <> '')
      WITH CHECK (public.app_actor() IS NOT NULL
             OR coalesce(public.app_ctx_get('job_name'), '') <> '');
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT SELECT, INSERT, UPDATE ON public.automation_flow_task_runs TO sham_definer;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                    AND tablename = 'automation_flow_task_runs'
                    AND policyname = 'automation_flow_task_runs_door_sham') THEN
      CREATE POLICY automation_flow_task_runs_door_sham
        ON public.automation_flow_task_runs TO sham_definer
        USING (true) WITH CHECK (true);
    END IF;
  END IF;
END $$;
REVOKE ALL ON public.automation_flow_task_runs FROM PUBLIC;

-- Task actions validated here; every other action delegates to the
-- existing errs door (filtered, indexes preserved by the caller shape).
CREATE OR REPLACE FUNCTION public.automation_flow_task_action_errs(
  p_actions jsonb, p_trigger jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE errs jsonb := '[]'::jsonb; a jsonb; i int := 0; rest jsonb := '[]'::jsonb;
BEGIN
  IF p_actions IS NULL OR jsonb_typeof(p_actions) <> 'array'
     OR jsonb_array_length(p_actions) NOT BETWEEN 1 AND 10 THEN
    RETURN jsonb_build_array(jsonb_build_object('path', '/actions', 'code', 'invalid',
      'message', 'actions is 1 to 10 actions.'));
  END IF;
  FOR a IN SELECT e FROM jsonb_array_elements(p_actions) e LOOP
    i := i + 1;
    IF a ->> 'type' = 'task_create' THEN
      IF NOT (ARRAY(SELECT jsonb_object_keys(a)) <@ ARRAY[
            'type','task_def_code','title','owner_user_id','due_days','site_id']) THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i, 'code', 'unknown_key',
          'message', 'task_create takes type, task_def_code, title, owner_user_id, due_days and site_id.');
      END IF;
      IF coalesce(a ->> 'task_def_code', '') !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,60}$' THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/task_def_code',
          'code', 'invalid', 'message', 'A task definition code.');
      ELSIF to_regclass('public.task_definitions') IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM public.task_definitions d
                          WHERE d.code = a ->> 'task_def_code' AND d.is_active) THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/task_def_code',
          'code', 'invalid', 'message', 'An active task definition code.');
      END IF;
      IF (a ? 'due_days') AND coalesce((a ->> 'due_days')::numeric, -1) NOT BETWEEN 0 AND 365 THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/due_days',
          'code', 'invalid', 'message', '0 to 365 days.');
      END IF;
      IF (a ? 'owner_user_id') AND coalesce(a ->> 'owner_user_id', '')
           !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/owner_user_id',
          'code', 'invalid', 'message', 'A user id.');
      END IF;
      IF (a ? 'site_id') AND coalesce(a ->> 'site_id', '')
           !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/site_id',
          'code', 'invalid', 'message', 'A site id.');
      END IF;
    ELSIF a ->> 'type' = 'task_complete' THEN
      IF NOT (ARRAY(SELECT jsonb_object_keys(a)) <@ ARRAY[
            'type','task_def_code','allow_final']) THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i, 'code', 'unknown_key',
          'message', 'task_complete takes type, task_def_code and allow_final.');
      END IF;
      IF (a ? 'task_def_code')
         AND coalesce(a ->> 'task_def_code', '') !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,60}$' THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/task_def_code',
          'code', 'invalid', 'message', 'A task definition code.');
      END IF;
      IF (a ? 'allow_final') AND jsonb_typeof(a -> 'allow_final') <> 'boolean' THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/allow_final',
          'code', 'invalid', 'message', 'true or false.');
      END IF;
    ELSE
      rest := rest || jsonb_build_array(a);
    END IF;
  END LOOP;
  IF jsonb_array_length(rest) > 0
     AND to_regprocedure('public.automation_flow_action_errs(jsonb,jsonb)') IS NOT NULL THEN
    errs := errs || public.automation_flow_action_errs(rest, p_trigger);
  END IF;
  RETURN errs;
END $$;
CREATE OR REPLACE FUNCTION admin_automation_flow_save_v2(p_rule jsonb, p_reason text, p_id uuid DEFAULT NULL, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  errs jsonb := '[]'::jsonb; cur record; rid uuid; before jsonb; after jsonb; trig jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  -- 4297 review note: the API door is System Admin only; a delegate with settings edit must not pass through the database door either.
  IF NOT public.app_user_is_system_admin(public.app_actor()) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin manages the automation rules.')); END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_rule IS NULL OR jsonb_typeof(p_rule) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/', 'code', 'invalid', 'message', 'The rule is a JSON object.'))));
  END IF;
  trig := p_rule -> 'trigger';

  IF p_id IS NULL THEN
    IF coalesce(p_rule ->> 'code', '') !~ '^[a-z0-9][a-z0-9-]{1,60}$' THEN
      errs := errs || jsonb_build_object('path', '/code', 'code', 'invalid', 'message', 'Lowercase letters, digits and dashes, 2 to 61 chars.');
    ELSIF EXISTS (SELECT 1 FROM public.automation_flows x WHERE x.code = p_rule ->> 'code') THEN
      errs := errs || jsonb_build_object('path', '/code', 'code', 'conflict', 'message', 'The code is taken.');
    END IF;
  ELSE
    SELECT * INTO cur FROM public.automation_flows x WHERE x.id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NULL OR p_version <> cur.version THEN
      PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The rule changed since you read it. Reload and try again.'));
    END IF;
    IF (p_rule ? 'code') AND p_rule ->> 'code' IS DISTINCT FROM cur.code THEN
      errs := errs || jsonb_build_object('path', '/code', 'code', 'invalid', 'message', 'The code does not change.');
    END IF;
  END IF;

  IF length(btrim(coalesce(p_rule ->> 'name_en', ''))) NOT BETWEEN 1 AND 200 THEN errs := errs || jsonb_build_object('path', '/name_en', 'code', 'invalid', 'message', '1 to 200 chars.'); END IF;
  IF length(btrim(coalesce(p_rule ->> 'name_ar', ''))) NOT BETWEEN 1 AND 200 THEN errs := errs || jsonb_build_object('path', '/name_ar', 'code', 'invalid', 'message', '1 to 200 chars.'); END IF;
  errs := errs || public.automation_flow_trigger_errs(trig);
  IF (p_rule ? 'conditions') AND jsonb_typeof(p_rule -> 'conditions') NOT IN ('object', 'null') THEN
    errs := errs || jsonb_build_object('path', '/conditions', 'code', 'invalid', 'message', 'conditions is a filter tree object.');
  END IF;
  IF (trig ->> 'kind') IN ('weekly_status_missing', 'pmo_event', 'engine_event', 'scheduled', 'settings_changed') AND (p_rule ? 'conditions') AND jsonb_typeof(p_rule -> 'conditions') = 'object' THEN
    errs := errs || jsonb_build_object('path', '/conditions', 'code', 'invalid', 'message', 'This trigger has no record to filter.');
  END IF;
  IF (trig ->> 'kind') IN ('state_changed', 'record_idle', 'record_event', 'version_created') AND NOT (trig ? 'register_key')
     AND (p_rule ? 'conditions') AND jsonb_typeof(p_rule -> 'conditions') = 'object' THEN
    errs := errs || jsonb_build_object('path', '/conditions', 'code', 'invalid', 'message', 'A cross-register rule (no register_key) takes no conditions: the filter grammar is per register.');
  END IF;
  errs := errs || public.automation_flow_task_action_errs(coalesce(p_rule -> 'actions', '[]'::jsonb), trig);
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.automation_flows (code, name_en, name_ar, trigger, conditions, actions, enabled, created_by, updated_by)
    VALUES (p_rule ->> 'code', btrim(p_rule ->> 'name_en'), btrim(p_rule ->> 'name_ar'), trig,
            nullif(p_rule -> 'conditions', 'null'::jsonb),
            coalesce(p_rule -> 'actions', '[]'::jsonb), coalesce((p_rule ->> 'enabled')::boolean, false), public.app_actor(), public.app_actor())
    RETURNING automation_flows.id INTO rid;
    SELECT to_jsonb(x) - 'created_at' - 'updated_at' INTO after FROM public.automation_flows x WHERE x.id = rid;
    PERFORM public.log_audit_write('automation_flow_create', 'automation_flow', rid::text, NULL, after, btrim(p_reason));
  ELSE
    rid := p_id;
    SELECT to_jsonb(x) - 'created_at' - 'updated_at' INTO before FROM public.automation_flows x WHERE x.id = rid;
    UPDATE public.automation_flows x SET
      name_en = btrim(p_rule ->> 'name_en'), name_ar = btrim(p_rule ->> 'name_ar'), trigger = trig,
      conditions = nullif(p_rule -> 'conditions', 'null'::jsonb),
      actions = coalesce(p_rule -> 'actions', '[]'::jsonb), enabled = coalesce((p_rule ->> 'enabled')::boolean, false),
      version = x.version + 1, updated_at = now(), updated_by = public.app_actor()
    WHERE x.id = rid;
    SELECT to_jsonb(x) - 'created_at' - 'updated_at' INTO after FROM public.automation_flows x WHERE x.id = rid;
    PERFORM public.log_audit_write('automation_flow_update', 'automation_flow', rid::text, before, after, btrim(p_reason));
  END IF;
  RETURN (SELECT jsonb_build_object('id', x.id, 'version', x.version) FROM public.automation_flows x WHERE x.id = rid);
END $$;

-- Executor: the task actions of one fired rule. Dedupe (site, task_def,
-- source entity) in the task values marker + the runs ledger.
CREATE OR REPLACE FUNCTION public.automation_flow_task_actions(
  p_rule uuid, p_period text, p_target text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  rule record; a jsonb; i int := 0; done int := 0; skipped jsonb := '[]'::jsonb;
  src record; site uuid; region int; def record; task record; tid uuid;
  dedupe text; run_id uuid; sw text;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'automation_flows'
     AND public.app_actor() IS NULL THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  IF to_regclass('public.automation_flows') IS NULL
     OR to_regclass('public.task_instances') IS NULL THEN
    RETURN jsonb_build_object('done', 0, 'skipped', 'tables_absent',
      'can_execute', false);
  END IF;
  SELECT * INTO rule FROM public.automation_flows WHERE id = p_rule AND enabled;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('done', 0, 'skipped', 'rule_off', 'can_execute', false);
  END IF;
  SELECT * INTO src FROM public.register_records
   WHERE id::text = p_target OR entity_id::text = p_target
   ORDER BY version_no DESC LIMIT 1;
  FOR a IN SELECT e FROM jsonb_array_elements(rule.actions) e LOOP
    i := i + 1;
    IF a ->> 'type' NOT IN ('task_create', 'task_complete') THEN CONTINUE; END IF;
    sw := CASE WHEN a ->> 'type' = 'task_create' THEN 'create' ELSE 'transition' END;
    IF to_regprocedure('public.automation_orchestration_enabled(text)') IS NULL
       OR NOT public.automation_orchestration_enabled(sw) THEN
      skipped := skipped || jsonb_build_object('action', i, 'reason', sw || '_off');
      CONTINUE;
    END IF;
    INSERT INTO public.automation_flow_task_runs
      (rule_id, period_key, target, action_index, action_type)
    VALUES (p_rule, p_period, p_target, i, a ->> 'type')
    ON CONFLICT (rule_id, period_key, target, action_index) DO NOTHING
    RETURNING id INTO run_id;
    IF run_id IS NULL THEN CONTINUE; END IF;

    IF a ->> 'type' = 'task_create' THEN
      site := coalesce(nullif(a ->> 'site_id', '')::uuid, src.site_id);
      IF site IS NULL THEN
        UPDATE public.automation_flow_task_runs
           SET status = 'skipped', detail = '{"reason":"site_missing"}'::jsonb
         WHERE id = run_id;
        skipped := skipped || jsonb_build_object('action', i, 'reason', 'site_missing');
        CONTINUE;
      END IF;
      SELECT s.region_id INTO region FROM public.sites s WHERE s.id = site;
      SELECT * INTO def FROM public.task_definitions d
       WHERE d.code = a ->> 'task_def_code' AND d.is_active
       ORDER BY d.version DESC LIMIT 1;
      IF NOT FOUND THEN
        UPDATE public.automation_flow_task_runs
           SET status = 'skipped', detail = '{"reason":"task_def_missing"}'::jsonb
         WHERE id = run_id;
        skipped := skipped || jsonb_build_object('action', i, 'reason', 'task_def_missing');
        CONTINUE;
      END IF;
      dedupe := 'automation-task:' || site::text || ':' || def.code || ':'
                || coalesce(src.entity_id::text, p_target);
      SELECT * INTO task FROM public.task_instances t
       WHERE t.site_id = site AND t.task_def_id = def.id
         AND t.values -> 'automation' ->> 'dedupe' = dedupe
       ORDER BY t.created_at LIMIT 1;
      IF task.id IS NOT NULL THEN
        UPDATE public.automation_flow_task_runs
           SET status = 'existing', task_id = task.id WHERE id = run_id;
        CONTINUE;
      END IF;
      INSERT INTO public.task_instances
        (site_id, region_id, task_def_id, state, current_level, levels_required,
         ball_in_court_user_id, planned_date, due_date, values)
      VALUES (site, region, def.id, 'open', 1,
         greatest(coalesce(def.approval_levels, 1), 1),
         nullif(a ->> 'owner_user_id', '')::uuid,
         public.cal_today(),
         public.cal_today() + coalesce((a ->> 'due_days')::int, 7),
         jsonb_build_object('automation', jsonb_build_object(
           'dedupe', dedupe, 'rule_id', p_rule,
           'source_entity_id', src.entity_id, 'title', a ->> 'title',
           'can_execute', false)))
      RETURNING id INTO tid;
      UPDATE public.automation_flow_task_runs SET task_id = tid WHERE id = run_id;
      done := done + 1;
    ELSE
      -- task_complete: the linked task of the source record, else the
      -- open task of the same site + definition.
      SELECT * INTO task FROM public.task_instances t
       WHERE t.state IN ('open', 'entry', 'in_review', 'in_approval')
         AND (t.id = src.task_id
              OR (a ->> 'task_def_code' IS NOT NULL AND t.site_id = src.site_id
                  AND EXISTS (SELECT 1 FROM public.task_definitions d
                               WHERE d.id = t.task_def_id
                                 AND d.code = a ->> 'task_def_code')))
       ORDER BY (t.id = src.task_id) DESC, t.created_at LIMIT 1 FOR UPDATE;
      IF task.id IS NULL THEN
        UPDATE public.automation_flow_task_runs
           SET status = 'skipped', detail = '{"reason":"task_missing"}'::jsonb
         WHERE id = run_id;
        skipped := skipped || jsonb_build_object('action', i, 'reason', 'task_missing');
        CONTINUE;
      END IF;
      IF coalesce(task.levels_required, 1) > 1
         AND NOT coalesce((a ->> 'allow_final')::boolean, false) THEN
        UPDATE public.automation_flow_task_runs
           SET status = 'skipped', task_id = task.id,
               detail = '{"reason":"multi_level_requires_human"}'::jsonb
         WHERE id = run_id;
        skipped := skipped || jsonb_build_object('action', i,
          'reason', 'multi_level_requires_human', 'task_id', task.id);
        CONTINUE;
      END IF;
      UPDATE public.task_instances
         SET state = 'approved', actual_date = public.cal_today(),
             approved_date = public.cal_today(), current_level = levels_required,
             version = version + 1, updated_at = now(),
             values = coalesce(values, '{}'::jsonb) || jsonb_build_object(
               'automation_completed', jsonb_build_object(
                 'rule_id', p_rule, 'source_entity_id', src.entity_id,
                 'can_execute', false))
       WHERE id = task.id;
      UPDATE public.automation_flow_task_runs SET task_id = task.id WHERE id = run_id;
      done := done + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('done', done, 'skipped', skipped, 'can_execute', false);
END $$;

-- Drain: task actions of recent fires (event-trigger rules included).
CREATE OR REPLACE FUNCTION public.automation_flow_task_actions_drain() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f record; one jsonb; total int := 0;
BEGIN
  IF to_regclass('public.automation_flow_fires') IS NULL THEN
    RETURN jsonb_build_object('done', 0, 'can_execute', false);
  END IF;
  FOR f IN
    SELECT fi.rule_id, fi.period_key, fi.target
      FROM public.automation_flow_fires fi
      JOIN public.automation_flows r ON r.id = fi.rule_id AND r.enabled
     WHERE fi.fired_at >= now() - interval '7 days'
       AND EXISTS (SELECT 1 FROM jsonb_array_elements(r.actions) e
                    WHERE e ->> 'type' IN ('task_create', 'task_complete'))
     ORDER BY fi.fired_at LIMIT 500
  LOOP
    one := public.automation_flow_task_actions(f.rule_id, f.period_key, f.target);
    total := total + coalesce((one ->> 'done')::int, 0);
  END LOOP;
  RETURN jsonb_build_object('done', total, 'can_execute', false);
END $$;

-- Approval with an empty task_id: link the open task of the same site
-- and workflow register steps, then close it (single-level only).
CREATE OR REPLACE FUNCTION public.register_approval_task_link_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE task record; code text;
BEGIN
  IF NEW.state <> 'approved' OR NEW.task_id IS NOT NULL OR NEW.site_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF to_regclass('public.register_task_sources') IS NULL
     OR to_regclass('public.task_instances') IS NULL THEN
    RETURN NEW;
  END IF;
  IF to_regprocedure('public.automation_orchestration_enabled(text)') IS NULL
     OR NOT public.automation_orchestration_enabled('transition') THEN
    RETURN NEW;
  END IF;
  SELECT s.task_code INTO code FROM public.register_task_sources s
   WHERE s.register_key = NEW.register_key AND s.is_active
     AND (s.data_eq IS NULL OR NEW.data @> s.data_eq)
   ORDER BY s.sort_order LIMIT 1;
  IF code IS NULL THEN RETURN NEW; END IF;
  SELECT t.* INTO task FROM public.task_instances t
    JOIN public.task_definitions d ON d.id = t.task_def_id AND d.code = code
   WHERE t.site_id = NEW.site_id
     AND t.state IN ('open', 'entry', 'in_review', 'in_approval')
   ORDER BY t.created_at LIMIT 1 FOR UPDATE;
  IF task.id IS NULL THEN RETURN NEW; END IF;
  UPDATE public.register_records SET task_id = task.id, updated_at = now()
   WHERE id = NEW.id AND task_id IS NULL;
  IF coalesce(task.levels_required, 1) <= 1 THEN
    UPDATE public.task_instances
       SET state = 'approved', actual_date = public.cal_today(),
           approved_date = public.cal_today(), current_level = levels_required,
           version = version + 1, updated_at = now(),
           values = coalesce(values, '{}'::jsonb) || jsonb_build_object(
             'automation_completed', jsonb_build_object(
               'source_entity_id', NEW.entity_id, 'auto_linked', true,
               'can_execute', false))
     WHERE id = task.id;
  END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('register_approval_task_linked', 'register_record', NEW.entity_id::text,
    jsonb_build_object('task_id', task.id, 'task_code', code,
      'closed', coalesce(task.levels_required, 1) <= 1, 'can_execute', false),
    'AUTO-12 (999608): approval auto-linked the open workflow task.');
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF to_regclass('public.register_records') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns c
                  JOIN pg_class pc ON pc.relname = c.table_name
                   AND pc.relkind IN ('r', 'p')
                 WHERE c.table_schema = 'public'
                   AND c.table_name = 'register_records'
                   AND c.column_name = 'task_id')
     AND NOT EXISTS (SELECT 1 FROM pg_trigger
                      WHERE tgname = 'register_approval_task_link_trg'
                        AND NOT tgisinternal) THEN
    CREATE TRIGGER register_approval_task_link_trg
      AFTER UPDATE OF state ON public.register_records
      FOR EACH ROW WHEN (NEW.state = 'approved' AND OLD.state IS DISTINCT FROM 'approved')
      EXECUTE FUNCTION public.register_approval_task_link_trg();
  END IF;
END $$;

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['automation_flow_task_action_errs(jsonb,jsonb)',
      'admin_automation_flow_save_v2(jsonb,text,uuid,integer)',
      'automation_flow_task_actions(uuid,text,text)',
      'automation_flow_task_actions_drain()'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
  IF to_regprocedure('public.register_approval_task_link_trg()') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      ALTER FUNCTION public.register_approval_task_link_trg() OWNER TO sham_definer;
    END IF;
    REVOKE ALL ON FUNCTION public.register_approval_task_link_trg() FROM PUBLIC;
  END IF;
END $$;

$b12843body$;
END $b12843$;
