-- LINK-07: failed or mixed flows are recorded as failed and retried.
-- automation_flow_fires gains status/error/actions_done; the claim
-- trigger returns NEW with the real status, a failed claim is released
-- for retry, fire raises the core error to the dispatcher (event stays
-- pending, dead after the configured attempts), task actions run
-- inside automation_core_execute, a skipped task action keeps no
-- claim, and the run log shows failed first with retry.
-- Mirror: db/sql/202612312215_link07_failed_flows.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.automation_flow_fires
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'done',
  ADD COLUMN IF NOT EXISTS error text,
  ADD COLUMN IF NOT EXISTS actions_done integer NOT NULL DEFAULT 0;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'automation_flow_fires_status_check'
                    AND conrelid = 'public.automation_flow_fires'::regclass) THEN
    ALTER TABLE public.automation_flow_fires
      ADD CONSTRAINT automation_flow_fires_status_check
      CHECK (status IN ('done', 'failed', 'skipped', 'duplicate'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS automation_flow_fires_failed_idx
  ON public.automation_flow_fires (fired_at DESC) WHERE status = 'failed';

CREATE OR REPLACE FUNCTION public.automation_core_claim_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r record; rec public.register_records%ROWTYPE; subj jsonb := '{}'::jsonb; ev text; needs_core boolean;
  done_n int; err_text text; corr text;
BEGIN
  -- ARC-19 caller check: a claim runs core actions only for a
  -- signed-in actor, a signed job, or a legacy internal context;
  -- otherwise the claim stands recorded as failed, never executed.
  IF public.app_actor() IS NULL AND NOT public.app_ctx_legacy()
     AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    NEW.status := 'failed';
    NEW.error := 'automation claim: an actor or a signed job is required';
    RETURN NEW;
  END IF;
  SELECT * INTO r FROM public.automation_flows WHERE id = NEW.rule_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  -- Resolve the target: a record id, else the live version of an entity_id
  -- (the reg_emit_change_row spelling), else not a record at all (weekly
  -- region, 'schedule', PMO decision id: rec stays a NULL rowtype, so
  -- rec.id reads NULL instead of raising 'record "rec" is not assigned').
  IF NEW.target ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    SELECT * INTO rec FROM public.register_records WHERE id = NEW.target::uuid;
    IF NOT FOUND THEN
      SELECT * INTO rec FROM public.register_records
       WHERE entity_id = NEW.target::uuid AND is_current
       ORDER BY version_no DESC LIMIT 1;
    END IF;
  END IF;
  IF rec.id IS NOT NULL THEN
    NEW.target := rec.id::text;
    -- One saved write, one claim: lifecycle words keep their event, every
    -- created/updated spelling collapses to the write itself.
    ev := CASE
      WHEN NEW.period_key ~ ':field_changed:([a-z][a-z0-9_]{0,60})(:|$)' THEN
        'field_changed:' || (regexp_match(NEW.period_key, ':field_changed:([a-z][a-z0-9_]{0,60})(:|$)'))[1]
      WHEN NEW.period_key ~ ':(approved|voided|submitted|rejected|triaged|closed|status_changed)(:|$)' THEN
        (regexp_match(NEW.period_key, ':(approved|voided|submitted|rejected|triaged|closed|status_changed)(:|$)'))[1]
      ELSE NULL END;
    IF NEW.period_key LIKE 'event:register:%' THEN
      NEW.period_key := 'event:register:' || rec.entity_id::text || ':v' || rec.version_no
        || ':' || rec.version || coalesce(':' || ev, '');
    END IF;
  END IF;
  -- The event subject, when the outbox carried it (subject.* conditions,
  -- explicit audiences, {{subject.*}} templates). Loaded for every target,
  -- not only register records: a PMO decision/demand target is not a record.
  IF NEW.period_key LIKE 'event:%' THEN
    SELECT o.subject INTO subj FROM public.automation_event_outbox o
     WHERE o.dedupe_key = substr(NEW.period_key, 7)
        OR o.subject ->> 'occurrence_key' = substr(NEW.period_key, 7)
     ORDER BY o.created_at DESC LIMIT 1;
    subj := coalesce(subj, '{}'::jsonb);
  END IF;
  -- AUTO-01/06/22: conditions on every firing path, fail-closed, visible.
  IF r.conditions IS NOT NULL THEN
    BEGIN
      IF NOT public.automation_conditions_match(r.conditions, rec.id, subj) THEN
        INSERT INTO public.automation_flow_skips (rule_id, period_key, target, reason, detail)
        VALUES (NEW.rule_id, NEW.period_key, NEW.target, 'conditions',
                'skipped_conditions: the record/subject does not match the flow conditions')
        ON CONFLICT (rule_id, period_key, target, reason) DO NOTHING;
        NEW.status := 'skipped'; NEW.error := 'conditions';
        RETURN NEW;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO public.automation_flow_skips (rule_id, period_key, target, reason, detail)
      VALUES (NEW.rule_id, NEW.period_key, NEW.target, 'conditions_error', left(SQLERRM, 500))
      ON CONFLICT (rule_id, period_key, target, reason) DO UPDATE SET detail = EXCLUDED.detail;
      NEW.status := 'failed'; NEW.error := left(SQLERRM, 500);
      RETURN NEW;
    END;
  END IF;
  needs_core := EXISTS (
    SELECT 1 FROM jsonb_array_elements(r.actions) a
     WHERE a ->> 'type' IN ('create', 'fill', 'assign', 'transition', 'task_create', 'task_complete')
        OR (r.trigger ->> 'kind' = 'pmo_event' AND a ->> 'type' <> 'notify'));
  IF NOT needs_core THEN RETURN NEW; END IF;
  corr := NEW.rule_id::text || ':' || NEW.period_key || ':' || NEW.target;
  DELETE FROM public.automation_core_runs
   WHERE rule_id = NEW.rule_id AND period_key = NEW.period_key
     AND target = NEW.target AND status = 'failed';
  INSERT INTO public.automation_core_runs (rule_id, period_key, target, correlation_id)
  VALUES (NEW.rule_id, NEW.period_key, NEW.target, corr)
  ON CONFLICT (rule_id, period_key, target) DO NOTHING;
  IF NOT FOUND THEN
    NEW.status := 'duplicate';
    RETURN NEW;
  END IF;
  BEGIN
    done_n := public.automation_core_execute(NEW.rule_id, NEW.period_key, NEW.target, rec.id, subj);
    UPDATE public.automation_core_runs SET status = 'done', actions_done = done_n
     WHERE rule_id = NEW.rule_id AND period_key = NEW.period_key AND target = NEW.target;
    NEW.status := 'done'; NEW.actions_done := done_n; NEW.error := NULL;
  EXCEPTION WHEN OTHERS THEN
    err_text := left(SQLERRM, 500);
    UPDATE public.automation_core_runs
       SET status = 'failed', detail = jsonb_build_object('error', err_text)
     WHERE rule_id = NEW.rule_id AND period_key = NEW.period_key AND target = NEW.target;
    NEW.status := 'failed'; NEW.error := err_text;
    INSERT INTO public.automation_flow_skips (rule_id, period_key, target, reason, detail)
    VALUES (NEW.rule_id, NEW.period_key, NEW.target, 'action_error', err_text)
    ON CONFLICT (rule_id, period_key, target, reason) DO UPDATE SET detail = EXCLUDED.detail;
    -- AUTO-06: a forced failure leaves a visible pending outbox row under
    -- the same occurrence; the drain retry re-fires and the core claim is
    -- free again because the failed claim above was released.
    INSERT INTO public.automation_event_outbox (source, event, subject, subject_key, dedupe_key, status, last_error, available_at)
    VALUES (CASE WHEN r.trigger ->> 'kind' = 'pmo_event' THEN 'pmo' ELSE 'register' END,
            coalesce(r.trigger ->> 'event', 'updated'),
            subj || jsonb_build_object('record_id', rec.id::text, 'entity_id', rec.entity_id::text,
              'register_key', rec.register_key, 'occurrence_key', substr(NEW.period_key, 7),
              'automation_error', err_text),
            public.automation_event_subject_key(subj, substr(NEW.period_key, 7)),
            substr(NEW.period_key, 7), 'pending', err_text, now())
    ON CONFLICT (dedupe_key) DO UPDATE
      SET status = 'pending', last_error = EXCLUDED.last_error, available_at = now();
  END;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.automation_core_execute(
  p_rule uuid, p_period text, p_target text, p_record uuid, p_subject jsonb)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r record; rec public.register_records%ROWTYPE; a jsonb; total int := 0; n int; new_id uuid;
  fields jsonb; k text; v jsonb; who uuid; to_st text; subj jsonb := coalesce(p_subject, '{}'::jsonb);
  region int; lbl text; mod text; reg text; u record; d record; did uuid; lt record; pend record; h record;
  task_res jsonb; bad jsonb;
BEGIN
  -- ARC-19 caller check: a writing definer door needs an actor or a
  -- named background job; sham_app alone is not a caller.
  IF public.app_actor() IS NULL AND NOT public.app_ctx_legacy()
     AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'automation door: an actor or a signed job is required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO r FROM public.automation_flows WHERE id = p_rule AND enabled;
  IF NOT FOUND THEN RETURN 0; END IF;
  SELECT * INTO rec FROM public.register_records WHERE id = p_record;
  region := coalesce(rec.region_id, nullif(subj ->> 'region_id', '')::int);
  lbl := coalesce(subj ->> 'label', p_target);
  mod := coalesce(subj ->> 'module_key', 'sites');
  reg := coalesce(rec.register_key, subj ->> 'register_key', '');
  IF rec.id IS NOT NULL THEN
    lbl := coalesce(public.reg_label(rec.id), lbl);
    SELECT dd.module_key, dd.name_en INTO mod, reg FROM public.register_definitions dd
     WHERE dd.register_key = rec.register_key;
  END IF;
  FOR a IN SELECT e FROM jsonb_array_elements(r.actions) e LOOP
    n := 0; new_id := NULL;
    IF a ->> 'type' IN ('notify', 'escalate') THEN
      IF a ->> 'type' = 'notify'
         OR to_regprocedure('public.automation_orchestration_enabled(text)') IS NULL
         OR public.automation_orchestration_enabled('escalate') THEN
        n := public.automation_flow_notify(p_rule, p_period, p_target, region,
          jsonb_build_object('en', replace(coalesce(a ->> 'title_en', ''), '{{record}}', lbl),
                             'ar', replace(coalesce(a ->> 'title_ar', ''), '{{record}}', lbl)),
          jsonb_build_object('en', replace(coalesce(a ->> 'body_en', ''), '{{record}}', lbl),
                             'ar', replace(coalesce(a ->> 'body_ar', ''), '{{record}}', lbl)),
          coalesce(a ->> 'link', CASE WHEN rec.register_key IS NOT NULL
            THEN '/registers/' || rec.register_key ELSE '/admin/settings/alerts/automation-flows' END),
          coalesce(mod, 'sites'), a -> 'audience', rec.ball_in_court_user_id, subj, rec.register_key);
      END IF;
    ELSIF a ->> 'type' = 'email' THEN
      IF to_regprocedure('public.automation_orchestration_enabled(text)') IS NULL
         OR public.automation_orchestration_enabled('email') THEN
        FOR u IN SELECT * FROM public.automation_flow_recipients(
            a -> 'audience', region, rec.ball_in_court_user_id, subj, rec.register_key) LOOP
          PERFORM public.mail_send_to_user('automation_flow.action', u.user_id,
            '[PMIS] ' || regexp_replace(left(CASE WHEN u.locale = 'ar' THEN a ->> 'title_ar' ELSE a ->> 'title_en' END, 180), '[\r\n]+', ' ', 'g'),
            (CASE WHEN u.locale = 'ar' THEN a ->> 'body_ar' ELSE a ->> 'body_en' END)
              || E'\n\nAutomation rule ' || r.code || '.',
            'automationflow:' || p_rule::text || ':' || p_period || ':' || p_target || ':' || u.user_id::text, false);
          n := n + 1;
        END LOOP;
      END IF;
    ELSIF a ->> 'type' IN ('assign', 'transition', 'fill', 'create', 'comment', 'webhook')
          AND to_regprocedure('public.automation_orchestration_enabled(text)') IS NOT NULL
          AND NOT public.automation_orchestration_enabled(a ->> 'type') THEN
      n := 0; -- orchestration switch OFF: the action is skipped, as in the legacy loop
    ELSIF a ->> 'type' = 'assign' AND rec.id IS NOT NULL AND rec.state IN ('entry', 'in_review') THEN
      who := public.automation_assign_resolve(a, rec.id);
      IF who IS NOT NULL THEN
        UPDATE public.register_records SET ball_in_court_user_id = who, updated_at = now()
         WHERE id = rec.id AND state IN ('entry', 'in_review') AND voided_at IS NULL;
        GET DIAGNOSTICS n = ROW_COUNT;
      END IF;
    ELSIF a ->> 'type' = 'transition' AND rec.id IS NOT NULL THEN
      -- AUTO-20: through the submit/return door, never a direct state write,
      -- never approved. A refusal is logged, not swallowed.
      to_st := CASE WHEN a ->> 'to_state' = 'review' THEN 'in_review' ELSE a ->> 'to_state' END;
      IF to_st NOT IN ('entry', 'in_review') THEN
        RAISE EXCEPTION 'automation transition to % is refused (never approved)', coalesce(to_st, '(null)');
      END IF;
      BEGIN
        IF to_st = 'in_review' AND rec.state = 'entry' THEN
          PERFORM public.reg_transition_record(rec.id, rec.version, 'submit', 'automation rule ' || r.code, true);
          n := 1;
        ELSIF to_st = 'entry' AND rec.state = 'in_review' THEN
          PERFORM public.reg_transition_record(rec.id, rec.version, 'reject', 'automation rule ' || r.code, true);
          n := 1;
        END IF;
      EXCEPTION WHEN OTHERS THEN
        INSERT INTO public.automation_flow_skips (rule_id, period_key, target, reason, detail)
        VALUES (p_rule, p_period, p_target, 'transition_refused', left(SQLERRM, 500))
        ON CONFLICT (rule_id, period_key, target, reason) DO UPDATE SET detail = EXCLUDED.detail;
        n := 0;
      END;
    ELSIF a ->> 'type' = 'fill' AND rec.id IS NOT NULL AND rec.state IN ('entry', 'in_review') THEN
      v := public.automation_template_resolve(a -> 'value', rec.id, subj);
      UPDATE public.register_records
         SET data = coalesce(data, '{}'::jsonb) || jsonb_build_object(a ->> 'field', v),
             version = version + 1, updated_at = now()
       WHERE id = rec.id AND state IN ('entry', 'in_review') AND voided_at IS NULL
         AND EXISTS (SELECT 1 FROM public.register_fields f
                      WHERE f.register_key = rec.register_key AND f.code = a ->> 'field'
                        AND f.is_active AND NOT f.derived);
      GET DIAGNOSTICS n = ROW_COUNT;
    ELSIF a ->> 'type' = 'create' THEN
      -- AUTO-07: templated fields, declared link back to the source entity,
      -- idempotent per (flow, source entity, link field), owner = the entry
      -- holder of the target register/region, provenance in origin (LINK-02).
      fields := '{}'::jsonb;
      FOR k, v IN SELECT key, value FROM jsonb_each(coalesce(a -> 'fields', '{}'::jsonb)) LOOP
        fields := fields || jsonb_build_object(k, public.automation_template_resolve(v, rec.id, subj));
      END LOOP;
      IF (a ->> 'link_field') IS NOT NULL THEN
        IF rec.id IS NULL OR NOT EXISTS (
            SELECT 1 FROM public.register_links l
             WHERE l.register_key = a ->> 'register_key' AND l.field_code = a ->> 'link_field'
               AND l.target_register = rec.register_key) THEN
          RAISE EXCEPTION 'create link_field % is not a declared link from % to the source register %',
            a ->> 'link_field', a ->> 'register_key', coalesce(rec.register_key, '(none)');
        END IF;
        fields := fields || jsonb_build_object(a ->> 'link_field', rec.entity_id::text);
        IF EXISTS (SELECT 1 FROM public.register_records x
                    WHERE x.register_key = a ->> 'register_key' AND x.is_current
                      AND x.state <> 'voided' AND x.voided_at IS NULL
                      AND x.data ->> (a ->> 'link_field') = rec.entity_id::text
                      AND coalesce(x.origin -> 'automation' ->> 'flow_id', x.custom -> 'automation' ->> 'flow_id') = p_rule::text) THEN
          n := 0; -- idempotent: this flow already created the linked record
        ELSE
          n := -1;
        END IF;
      ELSE
        n := -1;
      END IF;
      IF n = -1 THEN
        IF NOT EXISTS (SELECT 1 FROM public.register_definitions dd
                        WHERE dd.register_key = a ->> 'register_key' AND dd.is_active) THEN
          RAISE EXCEPTION 'create register % is not an active register', a ->> 'register_key';
        END IF;
        IF EXISTS (SELECT 1 FROM jsonb_object_keys(fields) kk
                    WHERE NOT EXISTS (SELECT 1 FROM public.register_fields f
                                       WHERE f.register_key = a ->> 'register_key' AND f.code = kk
                                         AND f.is_active AND NOT f.derived)) THEN
          RAISE EXCEPTION 'create fields name a field % does not declare', a ->> 'register_key';
        END IF;
        SELECT e.user_id INTO who FROM public.reg_entry_holders(a ->> 'register_key', region) e
          JOIN public.users ux ON ux.id = e.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL
         ORDER BY e.user_id LIMIT 1;
        -- AUTO-07 tail (999607): through the one draft door (clean/merge,
        -- scope, levels, step, audit), never a bare insert. fa_new_draft
        -- does not exist on main (verified 2026-12-28 in 018/4297/99977);
        -- reg_save_record needs a signed-in entry holder, so the door
        -- follows the automation_flow_pm_draft cleaned path instead.
        new_id := public.automation_create_draft(
          a ->> 'register_key', nullif(a ->> 'record_type', ''),
          rec.site_id, coalesce(rec.region_id, region), fields,
          jsonb_build_object('automation', jsonb_build_object(
            'flow_id', p_rule::text, 'event_seq', p_period,
            'source_entity_id', rec.entity_id::text,
            'correlation_id', subj ->> 'correlation_id',
            'hop_depth', coalesce((subj ->> 'hop_depth')::int, 0))),
          r.created_by, who);
        n := 1;
      END IF;
    ELSIF a ->> 'type' = 'comment' AND rec.id IS NOT NULL AND rec.region_id IS NOT NULL THEN
      INSERT INTO public.comments (region_id, entity_type, entity_id, author_id, body)
      VALUES (rec.region_id, 'register_record', rec.entity_id, r.created_by, btrim(a ->> 'text'))
      RETURNING id INTO new_id;
      n := 1;
    ELSIF a ->> 'type' = 'webhook' AND public.outbound_enabled_now()
          AND to_regclass('public.outbound_deliveries') IS NOT NULL THEN
      FOR d IN SELECT * FROM public.outbound_destinations
                WHERE active AND archived_at IS NULL AND 'automation_flow' = ANY (events) LOOP
        INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload)
        VALUES (d.id, 'automation_flow', gen_random_uuid(),
          jsonb_build_object('event', 'automation_flow', 'rule_code', r.code, 'trigger', r.trigger,
                             'period', p_period, 'target', p_target, 'subject', subj, 'at', clock_timestamp()))
        RETURNING id INTO did;
        IF d.kind = 'email' THEN
          PERFORM public.mail_enqueue_internal('outbound.event', d.target, NULL, left('automation_flow: ' || r.code, 200),
            coalesce(lbl, r.code), 'outbound:' || did::text, false, jsonb_build_object('outbound_delivery', did));
          UPDATE public.outbound_deliveries SET status = 'sent', attempts = 1, sent_at = now() WHERE id = did;
        END IF;
        n := n + 1;
      END LOOP;
    ELSIF a ->> 'type' = 'link_proposal' AND rec.id IS NOT NULL THEN
      SELECT * INTO lt FROM public.link_triggers x WHERE x.id = (a ->> 'link_trigger_id')::uuid AND x.enabled;
      IF FOUND THEN
        SELECT * INTO pend FROM public.link_trigger_pending(lt.id) WHERE source_record = rec.id LIMIT 1;
        IF FOUND THEN
          INSERT INTO public.link_trigger_proposals
            (trigger_id, source_record, target_entity, target_record, target_register, target_field, before_value, after_value)
          VALUES (lt.id, pend.source_record, pend.target_entity, pend.target_record, pend.target_register,
                  lt.target_field, pend.before_value, pend.after_value)
          ON CONFLICT (trigger_id, source_record) DO NOTHING;
          IF FOUND THEN n := 1; END IF;
        END IF;
      END IF;
    END IF;
    -- pm_draft stays with the daily scan (automation_flow_pm_draft), as in
    -- the legacy fire loop, which never executed it on an event.
    IF n > 0 THEN
      total := total + n;
      IF to_regprocedure('public.log_audit_write(text,text,text,jsonb,jsonb,text)') IS NOT NULL THEN
        PERFORM public.log_audit_write('automation_action', 'automation_flow', p_rule::text, NULL,
          jsonb_build_object('type', a ->> 'type', 'period', p_period, 'target', p_target,
                             'created_record_id', new_id, 'core', true),
          left('automatic, rule ' || r.code, 2000));
      END IF;
      IF rec.id IS NOT NULL THEN SELECT * INTO rec FROM public.register_records WHERE id = rec.id; END IF;
    END IF;
  END LOOP;
  -- LINK-07: task actions are part of the core run; a skipped task
  -- action (other than an orchestration switch off) fails the run.
  BEGIN
    task_res := public.automation_flow_task_actions(p_rule, p_period, p_target);
    total := total + coalesce((task_res ->> 'done')::int, 0);
    SELECT coalesce(jsonb_agg(e), '[]'::jsonb) INTO bad
      FROM jsonb_array_elements(coalesce(task_res -> 'skipped', '[]'::jsonb)) e
     WHERE coalesce(e ->> 'reason', '') NOT LIKE '%_off';
    IF jsonb_array_length(bad) > 0 THEN
      RAISE EXCEPTION 'automation task action skipped: %', bad::text;
    END IF;
  END;
  RETURN total;
END $$;

CREATE OR REPLACE FUNCTION public.automation_flow_task_actions(
  p_rule uuid, p_period text, p_target text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  rule record; a jsonb; i int := 0; done int := 0; skipped jsonb := '[]'::jsonb;
  src record; site uuid; region int; def record; task record; tid uuid;
  dedupe text; run_id uuid; sw text;
BEGIN
  IF coalesce(public.app_ctx_get('job_name'), '') NOT IN ('automation_flows', 'automation_event_bus')
     AND coalesce(current_setting('app.automation_emit', true), '') <> '1'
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
    ON CONFLICT (rule_id, period_key, target, action_index)
    DO UPDATE SET status = 'done', detail = '{}'::jsonb
      WHERE public.automation_flow_task_runs.status = 'skipped'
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

CREATE OR REPLACE FUNCTION public.automation_flow_fire(p_rule uuid, p_period text, p_target text, p_subject jsonb DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  r public.automation_flows; a jsonb; i int := 0; total integer := 0; n integer;
  rec public.register_records; region integer; lbl text; mod text; reg text; wk date;
  subj jsonb := coalesce(p_subject, '{}'::jsonb); new_id uuid; to_st text; u record; d record; did uuid;
  t_en text; t_ar text; b_en text; b_ar text; trg record; lt public.link_triggers; pend record; h record;
  fire_status text; fire_error text; fire_actions int;
  rep text := '{{record}}'; rgp text := '{{region}}'; stp text := '{{state}}'; dap text := '{{days}}'; dup text := '{{due}}'; fip text := '{{field}}'; rnp text := '{{register}}'; wkp text := '{{week}}';
BEGIN
  -- 4297: only the daily automation job (job_name of the signed job context) or a System Admin; the app role cannot call this on its own; only the job named automation_flows counts (4297 review note: any other job name is refused).
  -- AUTO-19: kill switch stops business automation (no claim, no write);
  -- dry-run records the would-do and writes nothing else.
  IF public.engines_kill_switch_on() THEN RETURN 0; END IF;
  IF public.engines_dry_run_on() THEN
    INSERT INTO public.automation_dry_runs (dedupe_key, kind, subject, rule_id, trigger, actions, report)
    VALUES ('flow:' || p_rule::text || ':' || p_period || ':' || p_target,
            'automation_flow_fire',
            jsonb_build_object('rule_id', p_rule, 'period', p_period, 'target', p_target, 'subject', p_subject),
            p_rule, '{}'::jsonb, '[]'::jsonb,
            jsonb_build_object('rule_id', p_rule, 'period', p_period, 'target', p_target, 'subject', p_subject))
    ON CONFLICT (dedupe_key) DO NOTHING;
    RETURN 0;
  END IF;
  IF coalesce(public.app_ctx_get('job_name'), '') NOT IN ('automation_flows', 'automation_event_bus')
     AND coalesce(current_setting('app.automation_emit', true), '') <> '1'
     AND NOT public.app_user_is_system_admin(public.app_actor()) THEN
    RAISE EXCEPTION '%: the automation job, the event intake or a System Admin required', 'automation_flow_fire' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO r FROM public.automation_flows x WHERE x.id = p_rule AND x.enabled;
  IF NOT FOUND THEN RETURN 0; END IF;
  DELETE FROM public.automation_flow_fires
   WHERE rule_id = p_rule AND period_key = p_period AND target = p_target
     AND status = 'failed';
  INSERT INTO public.automation_flow_fires (rule_id, period_key, target) VALUES (p_rule, p_period, p_target) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN 0; END IF;
  SELECT status, error, actions_done INTO fire_status, fire_error, fire_actions
    FROM public.automation_flow_fires
   WHERE rule_id = p_rule AND period_key = p_period AND target = p_target;
  IF fire_status = 'failed' THEN
    -- LINK-07: return the core error to the dispatcher as -1.
    -- Raising here would abort the caller's transaction (or roll
    -- back to the dispatcher's subtransaction) and erase the
    -- failed fire row, its error and the pending outbox row the
    -- claim trigger just recorded.
    RETURN -1;
  END IF;
  IF fire_status IN ('done', 'skipped', 'duplicate') THEN
    RETURN coalesce(fire_actions, 0);
  END IF;
  wk := public.cal_today() - extract(dow FROM public.cal_today())::int;
  IF r.trigger ->> 'kind' = 'weekly_status_missing' THEN
    region := p_target::int;
  ELSIF r.trigger ->> 'kind' IN ('pmo_event', 'engine_event', 'scheduled', 'settings_changed', 'record_event') THEN
    region := nullif(subj ->> 'region_id', '')::int;
    lbl := coalesce(subj ->> 'label', subj ->> 'project_id', subj ->> 'demand_id', p_target);
    mod := coalesce(subj ->> 'module_key', 'sites');
    reg := coalesce(subj ->> 'register_key', r.trigger ->> 'source', '');
    IF p_target ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      SELECT * INTO rec FROM public.register_records x WHERE x.id = p_target::uuid;
      IF FOUND THEN
        region := coalesce(region, rec.region_id);
        lbl := coalesce(public.reg_label(rec.id), lbl);
        SELECT dd.module_key, dd.name_en INTO mod, reg FROM public.register_definitions dd WHERE dd.register_key = rec.register_key;
      END IF;
    END IF;
  ELSE
    SELECT * INTO rec FROM public.register_records x WHERE x.id = p_target::uuid;
    IF NOT FOUND THEN RETURN 0; END IF;
    region := rec.region_id;
    lbl := coalesce(public.reg_label(rec.id), rec.id::text);
    SELECT dd.module_key, dd.name_en INTO mod, reg FROM public.register_definitions dd WHERE dd.register_key = rec.register_key;
  END IF;
  FOR a IN SELECT e FROM jsonb_array_elements(r.actions) e LOOP
    i := i + 1;
    BEGIN
      IF a ->> 'type' IN ('notify', 'escalate', 'email') THEN
        t_en := replace(replace(replace(replace(replace(replace(replace(replace(a ->> 'title_en', rep, coalesce(lbl, '')), rgp, coalesce((SELECT name_en FROM public.regions WHERE id = region), '')), stp, coalesce(rec.state, '')), dap, coalesce(r.trigger ->> 'days', r.trigger ->> 'days_before', '')), dup, coalesce(rec.data ->> (r.trigger ->> 'date_field'), '')), fip, coalesce(r.trigger ->> 'date_field', '')), rnp, coalesce(reg, '')), wkp, wk::text);
        t_ar := replace(replace(replace(replace(replace(replace(replace(replace(a ->> 'title_ar', rep, coalesce(lbl, '')), rgp, coalesce((SELECT coalesce(name_ar, name_en) FROM public.regions WHERE id = region), '')), stp, coalesce(rec.state, '')), dap, coalesce(r.trigger ->> 'days', r.trigger ->> 'days_before', '')), dup, coalesce(rec.data ->> (r.trigger ->> 'date_field'), '')), fip, coalesce(r.trigger ->> 'date_field', '')), rnp, coalesce(reg, '')), wkp, wk::text);
        b_en := replace(replace(replace(replace(replace(replace(replace(replace(a ->> 'body_en', rep, coalesce(lbl, '')), rgp, coalesce((SELECT name_en FROM public.regions WHERE id = region), '')), stp, coalesce(rec.state, '')), dap, coalesce(r.trigger ->> 'days', r.trigger ->> 'days_before', '')), dup, coalesce(rec.data ->> (r.trigger ->> 'date_field'), '')), fip, coalesce(r.trigger ->> 'date_field', '')), rnp, coalesce(reg, '')), wkp, wk::text);
        b_ar := replace(replace(replace(replace(replace(replace(replace(replace(a ->> 'body_ar', rep, coalesce(lbl, '')), rgp, coalesce((SELECT coalesce(name_ar, name_en) FROM public.regions WHERE id = region), '')), stp, coalesce(rec.state, '')), dap, coalesce(r.trigger ->> 'days', r.trigger ->> 'days_before', '')), dup, coalesce(rec.data ->> (r.trigger ->> 'date_field'), '')), fip, coalesce(r.trigger ->> 'date_field', '')), rnp, coalesce(reg, '')), wkp, wk::text);
        t_en := replace(replace(replace(replace(replace(replace(t_en, '{{setting_key}}', coalesce(subj ->> 'setting_key', '')), '{{event}}', coalesce(r.trigger ->> 'event', '')), '{{source}}', coalesce(r.trigger ->> 'source', 'pmo')), '{{decision}}', coalesce(subj ->> 'decision', '')), '{{gate}}', coalesce(subj ->> 'gate_key', '')), '{{project}}', coalesce(subj ->> 'project_id', ''));
        t_ar := replace(replace(replace(replace(replace(replace(t_ar, '{{setting_key}}', coalesce(subj ->> 'setting_key', '')), '{{event}}', coalesce(r.trigger ->> 'event', '')), '{{source}}', coalesce(r.trigger ->> 'source', 'pmo')), '{{decision}}', coalesce(subj ->> 'decision', '')), '{{gate}}', coalesce(subj ->> 'gate_key', '')), '{{project}}', coalesce(subj ->> 'project_id', ''));
        b_en := replace(replace(replace(replace(replace(replace(b_en, '{{setting_key}}', coalesce(subj ->> 'setting_key', '')), '{{event}}', coalesce(r.trigger ->> 'event', '')), '{{source}}', coalesce(r.trigger ->> 'source', 'pmo')), '{{decision}}', coalesce(subj ->> 'decision', '')), '{{gate}}', coalesce(subj ->> 'gate_key', '')), '{{project}}', coalesce(subj ->> 'project_id', ''));
        b_ar := replace(replace(replace(replace(replace(replace(b_ar, '{{setting_key}}', coalesce(subj ->> 'setting_key', '')), '{{event}}', coalesce(r.trigger ->> 'event', '')), '{{source}}', coalesce(r.trigger ->> 'source', 'pmo')), '{{decision}}', coalesce(subj ->> 'decision', '')), '{{gate}}', coalesce(subj ->> 'gate_key', '')), '{{project}}', coalesce(subj ->> 'project_id', ''));
        IF a ->> 'type' = 'email' THEN
          IF public.automation_orchestration_enabled('email') THEN
            FOR u IN SELECT * FROM public.automation_flow_recipients(a -> 'audience', region, rec.ball_in_court_user_id, subj, rec.register_key) LOOP
              PERFORM public.mail_send_to_user('automation_flow.action', u.user_id,
                '[PMIS] ' || regexp_replace(left(CASE WHEN u.locale = 'ar' THEN t_ar ELSE t_en END, 180), '[\r\n]+', ' ', 'g'),
                (CASE WHEN u.locale = 'ar' THEN t_ar ELSE t_en END) || E'\n\n' || coalesce((CASE WHEN u.locale = 'ar' THEN b_ar ELSE b_en END) || E'\n\n', '')
                  || 'Sham PMIS. You receive this because an automation rule is set to email its audience.',
                'automationflow:' || p_rule::text || ':' || p_period || ':' || p_target || ':' || u.user_id::text, false);
              total := total + 1;
            END LOOP;
            PERFORM public.automation_audit_write('automation_action', 'automation_flow', p_rule::text, NULL,
              jsonb_build_object('type', 'email', 'period', p_period, 'target', p_target), left('automatic, rule ' || r.code, 2000));
          END IF;
        ELSE
          IF a ->> 'type' = 'notify' OR public.automation_orchestration_enabled('escalate') THEN
            n := public.automation_flow_notify(p_rule, p_period, p_target, region,
                  jsonb_build_object('en', t_en, 'ar', t_ar), jsonb_build_object('en', b_en, 'ar', b_ar),
                  coalesce(a ->> 'link', CASE WHEN r.trigger ->> 'kind' = 'weekly_status_missing' THEN '/status-updates'
                    WHEN rec.register_key IS NOT NULL THEN '/registers/' || rec.register_key ELSE '/admin/settings/alerts/automation-flows' END),
                  coalesce(mod, 'sites'), a -> 'audience', rec.ball_in_court_user_id, subj, rec.register_key);
            total := total + n;
            IF a ->> 'type' = 'escalate' AND n > 0 THEN
              PERFORM public.automation_audit_write('automation_action', 'automation_flow', p_rule::text, NULL,
                jsonb_build_object('type', 'escalate', 'period', p_period, 'target', p_target, 'notified', n), left('automatic, rule ' || r.code, 2000));
            END IF;
          END IF;
        END IF;
      ELSIF a ->> 'type' IN ('assign', 'transition', 'fill', 'create', 'comment', 'webhook') THEN
        IF public.automation_orchestration_enabled(a ->> 'type') THEN
          n := 0; new_id := NULL;
          IF a ->> 'type' = 'assign' AND rec.id IS NOT NULL AND rec.state IN ('entry', 'in_review') THEN
            UPDATE public.register_records SET ball_in_court_user_id = (a ->> 'user_id')::uuid, updated_at = now()
             WHERE id = rec.id AND state IN ('entry', 'in_review') AND voided_at IS NULL
               AND EXISTS (SELECT 1 FROM public.users ux WHERE ux.id = (a ->> 'user_id')::uuid AND ux.status = 'active' AND ux.deleted_at IS NULL);
            GET DIAGNOSTICS n = ROW_COUNT;
          ELSIF a ->> 'type' = 'transition' AND rec.id IS NOT NULL THEN
            to_st := CASE WHEN a ->> 'to_state' = 'review' THEN 'in_review' ELSE a ->> 'to_state' END;
            UPDATE public.register_records SET state = to_st, level_opened_at = now(), updated_at = now()
             WHERE id = rec.id AND state IN ('entry', 'in_review') AND state <> to_st AND to_st IN ('entry', 'in_review') AND voided_at IS NULL;
            GET DIAGNOSTICS n = ROW_COUNT;
          ELSIF a ->> 'type' = 'fill' AND rec.id IS NOT NULL AND rec.state IN ('entry', 'in_review') THEN
            UPDATE public.register_records SET data = coalesce(data, '{}'::jsonb) || jsonb_build_object(a ->> 'field', a -> 'value'),
                   version = version + 1, updated_at = now()
             WHERE id = rec.id AND state IN ('entry', 'in_review') AND voided_at IS NULL
               AND EXISTS (SELECT 1 FROM public.register_fields f
                 WHERE f.register_key = rec.register_key AND f.code = a ->> 'field' AND f.is_active AND NOT f.derived);
            GET DIAGNOSTICS n = ROW_COUNT;
          ELSIF a ->> 'type' = 'create' THEN
            IF EXISTS (SELECT 1 FROM public.register_definitions dd WHERE dd.register_key = a ->> 'register_key' AND dd.is_active)
               AND NOT EXISTS (SELECT 1 FROM jsonb_object_keys(coalesce(a -> 'fields', '{}'::jsonb)) kk
                 WHERE NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = a ->> 'register_key' AND f.code = kk AND f.is_active AND NOT f.derived)) THEN
              INSERT INTO public.register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, created_by, data, origin, source)
              VALUES (gen_random_uuid(), a ->> 'register_key', nullif(a ->> 'record_type', ''), rec.site_id, coalesce(rec.region_id, region),
                      rec.site_id IS NULL, true, 'entry', NULL, coalesce(a -> 'fields', '{}'::jsonb),
                      jsonb_build_object('automation', jsonb_build_object(
                        'flow_id', p_rule::text, 'event_seq', p_period,
                        'correlation_id', subj ->> 'correlation_id',
                        'hop_depth', coalesce((subj ->> 'hop_depth')::int, 0))), 'automation')
              RETURNING id INTO new_id;
              n := 1;
            END IF;
          ELSIF a ->> 'type' = 'comment' AND rec.id IS NOT NULL AND rec.region_id IS NOT NULL THEN
            INSERT INTO public.comments (region_id, entity_type, entity_id, author_id, body)
            VALUES (rec.region_id, 'register_record', rec.entity_id, r.created_by, btrim(a ->> 'text'))
            RETURNING id INTO new_id;
            n := 1;
          ELSIF a ->> 'type' = 'webhook' AND public.outbound_enabled_now() THEN
            FOR d IN SELECT * FROM public.outbound_destinations WHERE active AND archived_at IS NULL AND 'automation_flow' = ANY (events) LOOP
              INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload)
              VALUES (d.id, 'automation_flow', gen_random_uuid(),
                jsonb_build_object('event', 'automation_flow', 'rule_code', r.code, 'trigger', r.trigger, 'period', p_period,
                                   'target', p_target, 'subject', subj, 'at', clock_timestamp()))
              RETURNING id INTO did;
              IF d.kind = 'email' THEN
                PERFORM public.mail_enqueue_internal('outbound.event', d.target, NULL, left('automation_flow: ' || r.code, 200),
                  coalesce(lbl, r.code), 'outbound:' || did::text, false, jsonb_build_object('outbound_delivery', did));
                UPDATE public.outbound_deliveries SET status = 'sent', attempts = 1, sent_at = now() WHERE id = did;
              END IF;
              n := n + 1;
            END LOOP;
          END IF;
          IF n > 0 THEN
            total := total + n;
            PERFORM public.automation_audit_write('automation_action', 'automation_flow', p_rule::text, NULL,
              jsonb_build_object('type', a ->> 'type', 'period', p_period, 'target', p_target, 'created_record_id', new_id),
              left('automatic, rule ' || r.code, 2000));
            IF rec.id IS NOT NULL THEN SELECT * INTO rec FROM public.register_records x WHERE x.id = rec.id; END IF;
          END IF;
        END IF;
      ELSIF a ->> 'type' = 'link_proposal' THEN
        SELECT * INTO lt FROM public.link_triggers x WHERE x.id = (a ->> 'link_trigger_id')::uuid AND x.enabled;
        IF FOUND THEN
          SELECT * INTO pend FROM public.link_trigger_pending(lt.id) WHERE source_record = rec.id LIMIT 1;
          IF FOUND THEN
            INSERT INTO public.link_trigger_proposals (trigger_id, source_record, target_entity, target_record, target_register, target_field, before_value, after_value)
            VALUES (lt.id, pend.source_record, pend.target_entity, pend.target_record, pend.target_register, lt.target_field, pend.before_value, pend.after_value)
            ON CONFLICT (trigger_id, source_record) DO NOTHING;
            IF FOUND THEN
              total := total + 1;
              FOR h IN SELECT DISTINCT e.user_id FROM public.reg_entry_holders(pend.target_register, pend.target_region) e LOOP
                IF NOT EXISTS (SELECT 1 FROM public.notifications x WHERE x.user_id = h.user_id AND x.kind = 'alert_rule' AND x.link = '/link-proposals' AND x.read_at IS NULL
                                 AND x.title = 'Proposed update from a linked record') THEN
                  PERFORM public.notify_emit(ARRAY[h.user_id], 'alert_rule', 'Proposed update from a linked record',
                          'A linked record changed. Review the proposed new version of ' || coalesce(pend.target_code, pend.target_register) || ' (' || lt.target_field || ').', '/link-proposals',
                          NULL, NULL, (SELECT dd.module_key FROM public.register_definitions dd WHERE dd.register_key = pend.target_register), 'none', NULL);
                END IF;
              END LOOP;
            END IF;
          END IF;
        END IF;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      -- an action that no longer applies is already skipped by its own checks above; any other error stops the run loudly instead of leaving a claimed fire row with nothing done
      RAISE EXCEPTION 'automation_flow_fire % action %: %', p_rule, i, SQLERRM USING ERRCODE = SQLSTATE;
    END;
  END LOOP;
  RETURN total;
END $$;

CREATE OR REPLACE FUNCTION public.automation_run_log_json(p_limit integer DEFAULT 100)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE extra jsonb := '[]'::jsonb; part jsonb; t text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  -- AUTO-21 tail (999607): automation_runs / escalation_events do not
  -- exist on main; when a later carrier lands them they join this log
  -- through a guarded generic projection, never a guessed column list.
  FOREACH t IN ARRAY ARRAY['automation_runs', 'escalation_events'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format(
        'SELECT coalesce(jsonb_agg(jsonb_build_object('
        || '''kind'', %L, ''correlation_id'', coalesce(to_jsonb(x) ->> ''correlation_id'', to_jsonb(x) ->> ''id''), '
        || '''status'', to_jsonb(x) ->> ''status'', '
        || '''at'', coalesce(to_jsonb(x) ->> ''created_at'', to_jsonb(x) ->> ''occurred_at''))), ''[]''::jsonb) '
        || 'FROM (SELECT * FROM public.%I LIMIT %s) x',
        t, t, least(greatest(coalesce(p_limit, 100), 1), 500)) INTO part;
      extra := extra || coalesce(part, '[]'::jsonb);
    END IF;
  END LOOP;
  RETURN jsonb_build_object(
    'runs', coalesce((SELECT jsonb_agg(x ORDER BY at DESC) FROM (
      SELECT jsonb_build_object('kind', 'fire', 'rule_id', f.rule_id, 'code', r.code,
               'period_key', f.period_key, 'target', f.target, 'status', f.status,
               'detail', f.error, 'actions_done', f.actions_done,
               'retryable', f.status = 'failed',
               'correlation_id', f.rule_id::text || ':' || f.period_key || ':' || f.target,
               'at', f.fired_at) AS x, f.fired_at AS at
        FROM public.automation_flow_fires f
        LEFT JOIN public.automation_flows r ON r.id = f.rule_id
      UNION ALL
      SELECT jsonb_build_object('kind', 'core_run', 'rule_id', c.rule_id, 'code', r.code,
               'period_key', c.period_key, 'target', c.target, 'status', c.status,
               'actions_done', c.actions_done, 'correlation_id', c.correlation_id,
               'detail', c.detail ->> 'error', 'retryable', c.status = 'failed',
               'at', c.created_at), c.created_at
        FROM public.automation_core_runs c
        LEFT JOIN public.automation_flows r ON r.id = c.rule_id
      UNION ALL
      SELECT jsonb_build_object('kind', 'skip', 'rule_id', s.rule_id, 'code', r.code,
               'period_key', s.period_key, 'target', s.target, 'status', 'skipped',
               'reason', s.reason, 'detail', s.detail, 'retryable', true,
               'correlation_id', s.rule_id::text || ':' || s.period_key || ':' || s.target,
               'at', s.created_at), s.created_at
        FROM public.automation_flow_skips s
        LEFT JOIN public.automation_flows r ON r.id = s.rule_id
      UNION ALL
      SELECT jsonb_build_object('kind', 'outbox', 'source', o.source, 'event', o.event,
               'period_key', o.dedupe_key, 'target', o.subject ->> 'record_id',
               'status', o.status, 'attempts', o.attempts, 'detail', o.last_error,
               'retryable', o.status IN ('pending', 'dead'), 'hop_depth', o.hop_depth,
               'correlation_id', o.dedupe_key, 'at', o.created_at), o.created_at
        FROM public.automation_event_outbox o
      ORDER BY (x ->> 'status' IN ('failed', 'dead', 'skipped')) DESC, at DESC
      LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) u), '[]'::jsonb),
    'skipped_conditions', (SELECT count(*) FROM public.automation_flow_skips WHERE reason = 'conditions'),
    'legacy_runs', extra);
END $$;

CREATE OR REPLACE FUNCTION public.automation_run_retry(p_correlation text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE parts text[]; n int := 0;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  parts := string_to_array(coalesce(p_correlation, ''), ':');
  IF array_length(parts, 1) >= 3 AND parts[1] ~* '^[0-9a-f-]{36}$' THEN
    DELETE FROM public.automation_core_runs
     WHERE rule_id = parts[1]::uuid
       AND period_key = array_to_string(parts[2:array_length(parts, 1) - 1], ':')
       AND target = parts[array_length(parts, 1)];
    GET DIAGNOSTICS n = ROW_COUNT;
  END IF;
  IF array_length(parts, 1) >= 3 AND parts[1] ~* '^[0-9a-f-]{36}$' THEN
    DELETE FROM public.automation_flow_fires
     WHERE rule_id = parts[1]::uuid
       AND period_key = array_to_string(parts[2:array_length(parts, 1) - 1], ':')
       AND target = parts[array_length(parts, 1)] AND status = 'failed';
    UPDATE public.automation_flow_task_runs SET status = 'skipped'
     WHERE rule_id = parts[1]::uuid
       AND period_key = array_to_string(parts[2:array_length(parts, 1) - 1], ':')
       AND target = parts[array_length(parts, 1)];
  END IF;
  UPDATE public.automation_event_outbox
     SET status = 'pending', attempts = 0, available_at = now(), last_error = NULL
   WHERE dedupe_key = p_correlation OR dedupe_key = substr(p_correlation, 7)
      OR (array_length(parts, 1) >= 3
          AND dedupe_key = substr(array_to_string(parts[2:array_length(parts, 1) - 1], ':'), 7));
  RETURN jsonb_build_object('released_claims', n, 'correlation_id', p_correlation);
END $$;

-- LINK-07: dispatcher reads the recorded core failure (above).
CREATE OR REPLACE FUNCTION public.automation_emit_dispatch(p_source text, p_event text, p_subject jsonb, p_dedupe text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  f public.automation_flows; subj jsonb := coalesce(p_subject, '{}'::jsonb);
  v_target text; v_period_key text; flows_n int := 0; fired_n int := 0; actions_n int := 0; n int;
  errs jsonb := '[]'::jsonb; tower_gate jsonb; ev text; lr_res jsonb;
  prior_emit text := coalesce(current_setting('app.automation_emit', true), '');
  prior_depth text := coalesce(current_setting('app.automation_emit_depth', true), '');
  prior_corr text := coalesce(current_setting('app.automation_correlation', true), '');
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
  PERFORM set_config('app.automation_emit_depth',
    (coalesce(nullif(current_setting('app.automation_emit_depth', true), ''), '0')::int + 1)::text, true);
  PERFORM set_config('app.automation_emit', '1', true);
  PERFORM set_config('app.automation_correlation',
    coalesce(nullif(subj ->> 'correlation_id', ''), prior_corr), true);
  -- LINK-03: queued open-draft approvals execute here, in the drain,
  -- never in the approver's transaction. A rule failure returns in
  -- errors so the drain retries and finally dead-letters the event.
  IF p_source = 'link_rules' AND p_event = 'link_rule_approval' THEN
    BEGIN
      lr_res := public.link_rule_open_drafts((subj ->> 'source_entity_id')::uuid);
      PERFORM set_config('app.automation_emit', prior_emit, true);
      PERFORM set_config('app.automation_emit_depth', prior_depth, true);
      PERFORM set_config('app.automation_correlation', prior_corr, true);
      RETURN jsonb_build_object('status', 'ok', 'source', p_source, 'event', p_event,
        'flows', 1, 'fired', CASE WHEN coalesce((lr_res ->> 'opened')::int, 0) > 0 THEN 1 ELSE 0 END,
        'actions', coalesce((lr_res ->> 'opened')::int, 0),
        'errors', coalesce(lr_res -> 'errors', '[]'::jsonb), 'link_rules', lr_res);
    EXCEPTION WHEN OTHERS THEN
      PERFORM set_config('app.automation_emit', prior_emit, true);
      PERFORM set_config('app.automation_emit_depth', prior_depth, true);
      PERFORM set_config('app.automation_correlation', prior_corr, true);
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
      IF n > 0 THEN fired_n := fired_n + 1; actions_n := actions_n + n;
      ELSIF n < 0 THEN
        -- LINK-07: core failure recorded on the fire row (status
        -- failed) and returned here so the drain retries/deads the
        -- event; raising would roll the record back with it.
        errs := errs || jsonb_build_object('flow', f.code, 'error',
          coalesce((SELECT x.error FROM public.automation_flow_fires x
                     WHERE x.rule_id = f.id AND x.period_key = v_period_key
                       AND x.status = 'failed'
                     ORDER BY x.fired_at DESC LIMIT 1), 'core action failed'));
      END IF;
    EXCEPTION WHEN OTHERS THEN
      errs := errs || jsonb_build_object('flow', f.code, 'error', left(SQLERRM, 500));
    END;
  END LOOP;
  IF flows_n > 0 AND NOT EXISTS (SELECT 1 FROM public.audit_log al WHERE al.action = 'automation_event_emit' AND al.after ->> 'occurrence' = v_period_key AND al.after ->> 'target' = v_target) THEN
    PERFORM public.automation_audit_write('automation_event_emit', 'automation_flow', NULL, NULL,
      jsonb_build_object('source', p_source, 'event', ev, 'target', v_target, 'occurrence', v_period_key, 'flows', flows_n, 'fired', fired_n, 'actions', actions_n, 'errors', errs),
      'orchestration event intake');
  END IF;
  -- LINK-05: restore the caller's flag/depth/correlation exactly.
  PERFORM set_config('app.automation_emit', prior_emit, true);
  PERFORM set_config('app.automation_emit_depth', prior_depth, true);
  PERFORM set_config('app.automation_correlation', prior_corr, true);
  RETURN jsonb_build_object('status', 'ok', 'source', p_source, 'event', p_event, 'target', v_target,
                            'flows', flows_n, 'fired', fired_n, 'actions', actions_n, 'errors', errs);
END $$;


DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
      'automation_emit_dispatch(text,text,jsonb,text)',
      'automation_core_execute(uuid,text,text,uuid,jsonb)',
      'automation_flow_task_actions(uuid,text,text)',
      'automation_flow_fire(uuid,text,text,jsonb)',
      'automation_run_log_json(integer)',
      'automation_run_retry(text,text)'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
  IF to_regprocedure('public.automation_core_claim_trg()') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      ALTER FUNCTION public.automation_core_claim_trg() OWNER TO sham_definer;
    END IF;
    REVOKE ALL ON FUNCTION public.automation_core_claim_trg() FROM PUBLIC;
  END IF;
END $$;
