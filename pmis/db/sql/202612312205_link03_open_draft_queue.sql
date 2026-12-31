-- LINK-03: enabling an open-draft link rule no longer blocks approval.
-- link_rule_open_drafts read register_definitions.levels_required (the
-- column is approval_levels) and ran inside the approval transaction
-- with no error handling, so one enabled rule failed every approval in
-- that register. Now: approval_levels, the draft inserts is_current =
-- true as the flow engine does, the approval trigger only queues a
-- link_rules/link_rule_approval outbox event, and the bus drain
-- executes it through automation_emit_dispatch; a broken rule is
-- journalled in automation_flow_skips, returned in errors, retried by
-- the drain and dead-lettered after the configured attempts, while the
-- approval itself always stands. The executor door requires a signed
-- automation job, the event intake, or admin.settings.
-- Mirror: db/sql/202612312205_link03_open_draft_queue.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

-- The run-log journal accepts the link-rule failure reason.
DO $$ DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
            WHERE conrelid = 'public.automation_flow_skips'::regclass
              AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%transition_refused%'
  LOOP
    EXECUTE format('ALTER TABLE public.automation_flow_skips DROP CONSTRAINT %I', c.conname);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'automation_flow_skips_reason_check'
                    AND conrelid = 'public.automation_flow_skips'::regclass) THEN
    ALTER TABLE public.automation_flow_skips
      ADD CONSTRAINT automation_flow_skips_reason_check
      CHECK (reason IN ('conditions', 'conditions_error', 'action_error',
                        'transition_refused', 'link_rule_error'));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.link_rule_open_drafts(p_source uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  src public.register_records%ROWTYPE; rule record; data jsonb; k text;
  rid uuid; opened int := 0; failed int := 0; dedupe text; who uuid; levels int;
  errs jsonb := '[]'::jsonb;
BEGIN
  -- LINK-03: only the signed automation jobs, the event intake, or an
  -- admin.settings holder may open drafts; a plain app caller cannot.
  IF coalesce(public.app_ctx_get('job_name'), '') NOT IN ('automation_flows', 'automation_event_bus')
     AND coalesce(current_setting('app.automation_emit', true), '') <> '1' THEN
    PERFORM public.calc_require_admin('admin.settings', true);
  END IF;
  SELECT * INTO src FROM public.register_records
   WHERE id = p_source OR entity_id = p_source
   ORDER BY version_no DESC LIMIT 1;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF src.state <> 'approved' THEN
    RETURN jsonb_build_object('opened', 0, 'skipped', 'not_approved',
      'can_execute', false);
  END IF;
  who := public.app_actor();
  IF who IS NULL AND to_regprocedure('public.system_user_id()') IS NOT NULL THEN
    EXECUTE 'SELECT public.system_user_id()' INTO who;
  END IF;
  FOR rule IN
    SELECT * FROM public.automation_link_rules r
     WHERE r.enabled AND r.action_kind = 'open_draft'
       AND r.register_key = src.register_key
       AND (r.record_type = '' OR r.record_type = coalesce(src.record_type, ''))
     ORDER BY r.sort_order
  LOOP
   BEGIN
    dedupe := 'link-rule:' || rule.id::text || ':' || src.entity_id::text;
    PERFORM pg_advisory_xact_lock(hashtextextended(dedupe, 0));
    IF EXISTS (SELECT 1 FROM public.register_records x
                WHERE x.register_key = rule.target_register
                  AND coalesce(x.origin -> 'link_rule' ->> 'dedupe', x.custom -> 'link_rule' ->> 'dedupe') = dedupe) THEN
      CONTINUE;
    END IF;
    data := '{}'::jsonb;
    FOR k IN SELECT jsonb_object_keys(rule.prefill) LOOP
      IF src.data ? (rule.prefill ->> k) THEN
        data := data || jsonb_build_object(k, src.data -> (rule.prefill ->> k));
      END IF;
    END LOOP;
    IF rule.link_field IS NOT NULL THEN
      data := data || jsonb_build_object(rule.link_field, src.entity_id::text);
    END IF;
    SELECT coalesce(d.approval_levels, 2) INTO levels
      FROM public.register_definitions d WHERE d.register_key = rule.target_register;
    INSERT INTO public.register_records
      (entity_id, register_key, record_type, site_id, region_id, is_global,
       is_current, state, current_level, levels_required, data, custom, origin,
       created_by, level_opened_at, source)
    VALUES (gen_random_uuid(), rule.target_register,
       nullif(rule.record_type, ''), src.site_id, src.region_id,
       src.site_id IS NULL, true, 'entry', 1, coalesce(levels, 2), data, '{}'::jsonb,
       jsonb_build_object('link_rule', jsonb_build_object(
         'dedupe', dedupe, 'rule_id', rule.id,
         'source_entity_id', src.entity_id, 'can_execute', false,
         'correlation_id', nullif(current_setting('app.automation_correlation', true), ''))),
       who, now(), 'automation')
    RETURNING id INTO rid;
    IF to_regprocedure('public.reg_step(uuid,integer,text,uuid,text,text,text,boolean,boolean)') IS NOT NULL THEN
      EXECUTE 'SELECT public.reg_step($1, 1, ''create'', $2, NULL, NULL, ''entry'', false, false)'
        USING rid, who;
    END IF;
    INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
    VALUES ('link-rule:open-draft:' || rule.id::text || ':' || src.entity_id::text,
            'link_rules', 'link_rule_draft_opened',
            jsonb_build_object('rule_id', rule.id, 'source_entity_id', src.entity_id,
              'target_register', rule.target_register, 'draft_id', rid,
              'can_execute', false),
            public.automation_event_subject_key(
              jsonb_build_object('source_entity_id', src.entity_id::text),
              'link-rule:open-draft:' || rule.id::text || ':' || src.entity_id::text))
    ON CONFLICT (dedupe_key) DO NOTHING;
    opened := opened + 1;
   EXCEPTION WHEN OTHERS THEN
    -- One broken rule never blocks the others or the approver; the
    -- failure is journalled and returned so the drain retries/deads it.
    failed := failed + 1;
    errs := errs || jsonb_build_object('rule_id', rule.id, 'error', left(SQLERRM, 500));
    INSERT INTO public.automation_flow_skips (rule_id, period_key, target, reason, detail)
    VALUES (rule.id, 'link-rule:' || src.entity_id::text, src.entity_id::text,
            'link_rule_error', left(SQLERRM, 500))
    ON CONFLICT (rule_id, period_key, target, reason)
    DO UPDATE SET detail = EXCLUDED.detail;
   END;
  END LOOP;
  RETURN jsonb_build_object('opened', opened, 'failed', failed, 'errors', errs,
    'can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.link_rule_approval_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE dedupe text; subj jsonb;
BEGIN
  -- ARC-19 caller check: only a signed actor, a named background job or a
  -- legacy session may queue automation; an unsigned write (seed/backfill)
  -- queues nothing and never blocks the approval itself.
  IF public.app_actor() IS NULL AND NOT public.app_ctx_legacy()
     AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RETURN NEW;
  END IF;
  -- LINK-03: queue only. The approval transaction never runs a rule, so
  -- a broken rule cannot block approval; the bus drain executes it and
  -- a failure retries then dead-letters in the run log.
  IF NEW.state = 'approved' AND (TG_OP = 'INSERT' OR OLD.state IS DISTINCT FROM 'approved')
     AND EXISTS (SELECT 1 FROM public.automation_link_rules r
                  WHERE r.enabled AND r.action_kind = 'open_draft'
                    AND r.register_key = NEW.register_key) THEN
    dedupe := 'link-rule:approval:' || NEW.entity_id::text || ':v' || NEW.version_no || ':' || NEW.version;
    subj := jsonb_build_object('source_entity_id', NEW.entity_id, 'record_id', NEW.id,
      'register_key', NEW.register_key, 'occurrence_key', dedupe, 'can_execute', false);
    INSERT INTO public.automation_event_outbox
      (dedupe_key, source, event, subject, subject_key)
    VALUES (dedupe, 'link_rules', 'link_rule_approval', subj,
            public.automation_event_subject_key(subj, dedupe))
    ON CONFLICT (dedupe_key) DO NOTHING;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.automation_emit_dispatch(p_source text, p_event text, p_subject jsonb, p_dedupe text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  f public.automation_flows; subj jsonb := coalesce(p_subject, '{}'::jsonb);
  v_target text; v_period_key text; flows_n int := 0; fired_n int := 0; actions_n int := 0; n int;
  errs jsonb := '[]'::jsonb; tower_gate jsonb; ev text; lr_res jsonb;
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'automation emit: a signed-in actor or a signed job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce(p_source, '') !~ '^[a-z][a-z0-9_]{1,60}$' OR coalesce(p_event, '') !~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$'
     OR length(btrim(coalesce(p_dedupe, ''))) NOT BETWEEN 1 AND 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/event', 'code', 'invalid', 'message', 'source and event are codes; dedupe is 1 to 200 chars.'))));
  END IF;
  IF NOT public.automation_orchestration_enabled('event_intake') THEN
    RETURN jsonb_build_object('status', 'off', 'source', p_source, 'event', p_event, 'flows', 0, 'fired', 0, 'actions', 0);
  END IF;
  -- AUTO-05: normalise the emitted name once; stored names are normalised
  -- in the match below, so gate_decided and pmo.gate_decided are one event.
  ev := coalesce(public.queue_normalize_event(p_event), p_event);
  -- AUTO-19/AUTO-18 gate: tower + engines kill switch (gate redefined below).
  tower_gate := public.automation_tower_flows_gate();
  IF coalesce((tower_gate ->> 'allowed')::boolean, false) IS NOT TRUE THEN
    RETURN jsonb_build_object('status', 'suppressed', 'suppressed', true,
      'source', p_source, 'event', ev, 'flows', 0, 'fired', 0, 'actions', 0,
      'decision', 'suppressed', 'reason', tower_gate ->> 'reason');
  END IF;
  PERFORM set_config('app.automation_emit', '1', true);
  -- LINK-03: queued open-draft approvals execute here, in the drain,
  -- never in the approver's transaction. A rule failure returns in
  -- errors so the drain retries and finally dead-letters the event.
  IF p_source = 'link_rules' AND p_event = 'link_rule_approval' THEN
    BEGIN
      lr_res := public.link_rule_open_drafts((subj ->> 'source_entity_id')::uuid);
      RETURN jsonb_build_object('status', 'ok', 'source', p_source, 'event', p_event,
        'flows', 1, 'fired', CASE WHEN coalesce((lr_res ->> 'opened')::int, 0) > 0 THEN 1 ELSE 0 END,
        'actions', coalesce((lr_res ->> 'opened')::int, 0),
        'errors', coalesce(lr_res -> 'errors', '[]'::jsonb), 'link_rules', lr_res);
    EXCEPTION WHEN OTHERS THEN
      RETURN jsonb_build_object('status', 'ok', 'source', p_source, 'event', p_event,
        'flows', 1, 'fired', 0, 'actions', 0,
        'errors', jsonb_build_array(jsonb_build_object('flow', 'link_rules',
          'error', left(SQLERRM, 500))));
    END;
  END IF;
  v_target := coalesce(nullif(subj ->> 'record_id', ''), nullif(subj ->> 'decision_id', ''), nullif(subj ->> 'demand_id', ''),
                     nullif(subj ->> 'project_id', ''), nullif(subj ->> 'subject_id', ''), nullif(subj ->> 'target', ''), p_dedupe);
  -- Canonical, layer-free occurrence identity (P4): occurrence_key wins; source/event never split it.
  v_period_key := 'event:' || coalesce(nullif(btrim(subj ->> 'occurrence_key'), ''), btrim(p_dedupe));
  FOR f IN SELECT * FROM public.automation_flows x WHERE x.enabled AND (
      (x.trigger ->> 'kind' = 'pmo_event' AND p_source = 'pmo' AND coalesce(public.queue_normalize_event(x.trigger ->> 'event'), x.trigger ->> 'event') = ev
        AND (NOT (x.trigger ? 'project_id') OR x.trigger ->> 'project_id' = subj ->> 'project_id')
        AND (NOT (x.trigger ? 'portfolio_id') OR x.trigger ->> 'portfolio_id' = subj ->> 'portfolio_id'))
      OR (x.trigger ->> 'kind' = 'engine_event' AND x.trigger ->> 'source' = p_source AND coalesce(public.queue_normalize_event(x.trigger ->> 'event'), x.trigger ->> 'event') = ev)
      OR (x.trigger ->> 'kind' = 'settings_changed' AND p_source = 'settings' AND p_event = 'settings_changed'
          AND (NOT (x.trigger ? 'setting_key') OR x.trigger ->> 'setting_key' = subj ->> 'setting_key')
          AND (NOT (x.trigger ? 'key_prefix') OR subj ->> 'setting_key' LIKE (x.trigger ->> 'key_prefix') || '%'))
      OR (x.trigger ->> 'kind' = 'record_event' AND p_source = 'register'
          AND (NOT (x.trigger ? 'register_key') OR x.trigger ->> 'register_key' = subj ->> 'register_key')
          AND x.trigger ->> 'event' = p_event
          AND ((x.trigger ->> 'event') <> 'field_changed' OR x.trigger ->> 'field' = subj ->> 'field'))
    ) ORDER BY x.code LOOP
    flows_n := flows_n + 1;
    BEGIN
      n := public.automation_flow_fire(f.id, v_period_key, v_target, subj || jsonb_build_object('source', p_source, 'event', p_event));
      IF n > 0 THEN fired_n := fired_n + 1; actions_n := actions_n + n; END IF;
    EXCEPTION WHEN OTHERS THEN
      DELETE FROM public.automation_flow_fires WHERE rule_id = f.id AND automation_flow_fires.period_key = v_period_key AND automation_flow_fires.target = v_target;
      errs := errs || jsonb_build_object('flow', f.code, 'error', left(SQLERRM, 500));
    END;
  END LOOP;
  IF flows_n > 0 AND NOT EXISTS (SELECT 1 FROM public.audit_log al WHERE al.action = 'automation_event_emit' AND al.after ->> 'occurrence' = v_period_key AND al.after ->> 'target' = v_target) THEN
    PERFORM public.automation_audit_write('automation_event_emit', 'automation_flow', NULL, NULL,
      jsonb_build_object('source', p_source, 'event', ev, 'target', v_target, 'occurrence', v_period_key, 'flows', flows_n, 'fired', fired_n, 'actions', actions_n, 'errors', errs),
      'orchestration event intake');
  END IF;
  RETURN jsonb_build_object('status', 'ok', 'source', p_source, 'event', p_event, 'target', v_target,
                            'flows', flows_n, 'fired', fired_n, 'actions', actions_n, 'errors', errs);
END $$;

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['link_rule_open_drafts(uuid)',
      'automation_emit_dispatch(text,text,jsonb,text)'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
  IF to_regprocedure('public.link_rule_approval_trg()') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      ALTER FUNCTION public.link_rule_approval_trg() OWNER TO sham_definer;
    END IF;
    REVOKE ALL ON FUNCTION public.link_rule_approval_trg() FROM PUBLIC;
  END IF;
END $$;
