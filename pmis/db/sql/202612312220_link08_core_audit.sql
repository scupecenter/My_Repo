-- LINK-08: core engine actions leave an audit row.
-- automation_core_execute called the audit door only if a
-- six-argument log_audit_write existed; the real function has ten
-- arguments, so the check was always false and no automation_action
-- row was written. It now calls automation_audit_write (actor or
-- signed job), one row per executed action including task actions,
-- with the job name stamped when run by a job.
-- Mirror: db/sql/202612312220_link08_core_audit.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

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
      -- LINK-08: one audit row per executed core action through the
      -- job-aware door (the old six-argument log_audit_write check was
      -- always false, so core actions left no audit row at all).
      PERFORM public.automation_audit_write('automation_action', 'automation_flow', p_rule::text, NULL,
        jsonb_build_object('type', a ->> 'type', 'period', p_period, 'target', p_target,
                           'created_record_id', new_id, 'core', true,
                           'job_name', nullif(public.app_ctx_get('job_name'), ''),
                           'correlation_id', subj ->> 'correlation_id'),
        left('automatic, rule ' || r.code, 2000));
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
    IF coalesce((task_res ->> 'done')::int, 0) > 0 THEN
      PERFORM public.automation_audit_write('automation_action', 'automation_flow', p_rule::text, NULL,
        jsonb_build_object('type', 'task_actions', 'period', p_period, 'target', p_target,
                           'done', (task_res ->> 'done')::int, 'core', true,
                           'job_name', nullif(public.app_ctx_get('job_name'), ''),
                           'correlation_id', subj ->> 'correlation_id'),
        left('automatic, rule ' || r.code, 2000));
    END IF;
  END;
  RETURN total;
END $$;

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['automation_core_execute(uuid,text,text,uuid,jsonb)'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;
