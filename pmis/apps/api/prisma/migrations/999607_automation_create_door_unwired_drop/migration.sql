-- 999607_automation_create_door_unwired_drop: AUTO-07/AUTO-21 tail on
-- feat/batch1c-automation-core (#4539).
--   * AUTO-07: the create action no longer inserts register_records
--     directly. automation_create_draft() is the one automation draft
--     door: register definition and site-scope checks, reg_clean_data +
--     reg_merge_data (the cleaned path automation_flow_pm_draft uses),
--     levels_required from the definition, entry holder as ball holder,
--     reg_step('create') and reg_audit. fa_new_draft was verified absent
--     on main 6da8fde545bb (018_registers_core, 4297, 99977 searched
--     2026-12-28); reg_save_record requires a signed-in entry holder and
--     cannot serve a job-fired rule, so it is not faked here.
--     automation_core_execute is redefined whole (999607 sorts after
--     12830) with only the create branch changed to call the door.
--   * AUTO-21: the four unwired 8105 action functions
--     (automation_assign, automation_transition,
--     automation_create_record, automation_webhook_queue) and the dead
--     automation.actions setting are dropped by automation_tail_bind().
--     Byte order would let a later-sorting 8105 recreate them on a fresh
--     install, so the bind also runs from the API boot
--     (AutomationFlowsService.onModuleInit) and at the end of this
--     migration on upgrade installs. The unified run log gains guarded
--     automation_runs / escalation_events branches (absent on main;
--     generic projection, no invented columns).
-- Mirror: db/sql/999607_automation_create_door_unwired_drop.sql
-- (byte-identical). No stored body is patched by text anchor.
SELECT set_config('app.region_ids', '*', true);

-- ------------------------------------------------- one draft door (07)
CREATE OR REPLACE FUNCTION public.automation_create_draft(
  p_register_key text, p_record_type text, p_site_id uuid, p_region_id integer,
  p_fields jsonb, p_custom jsonb, p_created_by uuid, p_owner uuid)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d record; clean jsonb; rid uuid; levels int; who uuid;
BEGIN
  SELECT * INTO d FROM public.register_definitions dd
   WHERE dd.register_key = p_register_key AND dd.is_active;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'create register % is not an active register', p_register_key;
  END IF;
  IF coalesce((to_jsonb(d) ->> 'site_scoped')::boolean, false) THEN
    IF p_site_id IS NULL THEN
      RAISE EXCEPTION 'create register % is site-scoped and needs a site', p_register_key;
    END IF;
    IF to_regprocedure('public.reg_scope_ok(text,uuid)') IS NOT NULL
       AND NOT public.reg_scope_ok(p_register_key, p_site_id) THEN
      RAISE EXCEPTION 'create register % scope says N/A for this site', p_register_key;
    END IF;
    IF coalesce((to_jsonb(d) ->> 'multiple_per_site')::boolean, true) IS NOT TRUE
       AND EXISTS (SELECT 1 FROM public.register_records x
                    WHERE x.register_key = p_register_key AND x.site_id = p_site_id
                      AND x.version_no = 1 AND x.state <> 'voided') THEN
      RAISE EXCEPTION 'create register % already has a record for this site', p_register_key;
    END IF;
  END IF;
  IF p_record_type IS NOT NULL
     AND NOT (p_record_type = ANY (coalesce((SELECT array_agg(e) FROM jsonb_array_elements_text(to_jsonb(d) -> 'record_types') e), ARRAY[]::text[]))) THEN
    RAISE EXCEPTION 'create record_type % is not a type of %', p_record_type, p_register_key;
  END IF;
  clean := CASE WHEN to_regprocedure('public.reg_clean_data(text,jsonb)') IS NOT NULL
                THEN public.reg_clean_data(p_register_key, coalesce(p_fields, '{}'::jsonb))
                ELSE coalesce(p_fields, '{}'::jsonb) END;
  levels := coalesce(nullif(to_jsonb(d) ->> 'approval_levels', '')::int,
                     nullif(to_jsonb(d) ->> 'levels_required', '')::int, 2);
  who := coalesce(p_created_by,
                  CASE WHEN to_regprocedure('public.system_user_id()') IS NOT NULL
                       THEN public.system_user_id() END);
  INSERT INTO public.register_records
    (entity_id, register_key, record_type, site_id, region_id, is_global, is_current,
     state, current_level, levels_required, created_by, ball_in_court_user_id,
     data, custom, source, level_opened_at)
  VALUES (gen_random_uuid(), p_register_key, p_record_type, p_site_id, p_region_id,
          p_site_id IS NULL, true, 'entry', 1, levels, who, p_owner,
          CASE WHEN to_regprocedure('public.reg_merge_data(jsonb,jsonb)') IS NOT NULL
               THEN public.reg_merge_data('{}'::jsonb, clean) ELSE clean END,
          coalesce(p_custom, '{}'::jsonb), 'automation', now())
  RETURNING id INTO rid;
  IF to_regprocedure('public.reg_step(uuid,integer,text,uuid,text,text,text,boolean,boolean)') IS NOT NULL THEN
    PERFORM public.reg_step(rid, 1, 'create', who, NULL, NULL, 'entry', false, false);
  END IF;
  IF to_regprocedure('public.reg_audit(text,uuid,jsonb,jsonb,text)') IS NOT NULL
     AND to_regprocedure('public.reg_snap(uuid)') IS NOT NULL THEN
    PERFORM public.reg_audit('register_record_create', rid, NULL, public.reg_snap(rid), NULL);
  END IF;
  RETURN rid;
END $$;

-- ------------------------------------------- core executor via the door
CREATE OR REPLACE FUNCTION public.automation_core_execute(
  p_rule uuid, p_period text, p_target text, p_record uuid, p_subject jsonb)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r record; rec public.register_records%ROWTYPE; a jsonb; total int := 0; n int; new_id uuid;
  fields jsonb; k text; v jsonb; who uuid; to_st text; subj jsonb := coalesce(p_subject, '{}'::jsonb);
  region int; lbl text; mod text; reg text; u record; d record; did uuid; lt record; pend record; h record;
BEGIN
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
      -- holder of the target register/region, provenance in custom.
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
                      AND x.custom -> 'automation' ->> 'flow_id' = p_rule::text) THEN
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
            'source_entity_id', rec.entity_id::text)),
          r.created_by, who);
        n := 1;
      END IF;
    ELSIF a ->> 'type' = 'comment' AND rec.id IS NOT NULL AND rec.region_id IS NOT NULL THEN
      INSERT INTO public.comments (region_id, entity_type, entity_id, author_id, body)
      VALUES (rec.region_id, 'register_record', rec.entity_id, r.created_by, btrim(a ->> 'text'))
      RETURNING id INTO new_id;
      n := 1;
    ELSIF a ->> 'type' = 'webhook' AND public.outbound_enabled_now() THEN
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
  RETURN total;
END $$;

-- ------------------------------------------------- unwired drop (21)
CREATE OR REPLACE FUNCTION public.automation_tail_bind() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f record; dropped jsonb := '[]'::jsonb; n int;
BEGIN
  FOR f IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
     WHERE ns.nspname = 'public'
       AND p.proname IN ('automation_assign', 'automation_transition',
                         'automation_create_record', 'automation_webhook_queue')
  LOOP
    EXECUTE format('DROP FUNCTION IF EXISTS public.%I(%s)', f.proname, f.args);
    dropped := dropped || jsonb_build_object('function', f.proname, 'args', f.args);
  END LOOP;
  IF to_regclass('public.settings') IS NOT NULL THEN
    DELETE FROM public.settings WHERE key = 'automation.actions';
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n > 0 THEN dropped := dropped || '"setting:automation.actions"'::jsonb; END IF;
  END IF;
  RETURN jsonb_build_object('dropped', dropped);
END $$;

-- ------------------------------------------------- unified log (21)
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
               'period_key', f.period_key, 'target', f.target, 'status', 'done',
               'correlation_id', f.rule_id::text || ':' || f.period_key || ':' || f.target,
               'at', f.fired_at) AS x, f.fired_at AS at
        FROM public.automation_flow_fires f
        LEFT JOIN public.automation_flows r ON r.id = f.rule_id
      UNION ALL
      SELECT jsonb_build_object('kind', 'core_run', 'rule_id', c.rule_id, 'code', r.code,
               'period_key', c.period_key, 'target', c.target, 'status', c.status,
               'actions_done', c.actions_done, 'correlation_id', c.correlation_id,
               'at', c.created_at), c.created_at
        FROM public.automation_core_runs c
        LEFT JOIN public.automation_flows r ON r.id = c.rule_id
      UNION ALL
      SELECT jsonb_build_object('kind', 'skip', 'rule_id', s.rule_id, 'code', r.code,
               'period_key', s.period_key, 'target', s.target, 'status', 'skipped',
               'reason', s.reason, 'detail', s.detail,
               'correlation_id', s.rule_id::text || ':' || s.period_key || ':' || s.target,
               'at', s.created_at), s.created_at
        FROM public.automation_flow_skips s
        LEFT JOIN public.automation_flows r ON r.id = s.rule_id
      UNION ALL
      SELECT jsonb_build_object('kind', 'outbox', 'source', o.source, 'event', o.event,
               'period_key', o.dedupe_key, 'target', o.subject ->> 'record_id',
               'status', o.status, 'attempts', o.attempts, 'detail', o.last_error,
               'correlation_id', o.dedupe_key, 'at', o.created_at), o.created_at
        FROM public.automation_event_outbox o
      ORDER BY at DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) u), '[]'::jsonb),
    'skipped_conditions', (SELECT count(*) FROM public.automation_flow_skips WHERE reason = 'conditions'),
    'legacy_runs', extra);
END $$;

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
      'automation_create_draft(text,text,uuid,integer,jsonb,jsonb,uuid,uuid)',
      'automation_tail_bind()',
      'automation_run_log_json(integer)'] LOOP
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

-- automation_tail_bind deletes the automation.actions setting as its owner
-- (sham_definer); the definer roles hold SELECT/INSERT/UPDATE on settings
-- from earlier migrations but never DELETE, so a fresh install died here
-- with permission denied for table settings. Grant the one missing right.
DO $$ DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['sham_definer','pmis_definer'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r)
       AND to_regclass('public.settings') IS NOT NULL THEN
      EXECUTE format('GRANT SELECT, DELETE ON public.settings TO %I', r);
    END IF;
  END LOOP;
END $$;

-- Upgrade installs drop now; fresh installs drop at API boot.
SELECT public.automation_tail_bind();

-- data_reset classification (union repair): every table this carrier creates
-- has a decision in data_reset_plan() and docs/ops/data-reset.md, patched in
-- place (0361/99965 pattern), never redefined from an old base. Delete tables
-- take the first places in data_reset_core's delete order (children first).
DO $$
DECLARE def text; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['automation_chain_pack_state'] LOOP
    def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
    IF position('''' || t || '''' IN def) = 0 THEN
      IF position('''automation_flows''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: automation_flows anchor was not found'; END IF;
      def := replace(def, '''automation_flows''', '''automation_flows'', ''' || t || '''');
      EXECUTE def;
    END IF;
  END LOOP;
  FOREACH t IN ARRAY ARRAY['automation_flow_skips','automation_core_runs'] LOOP
    def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
    IF position('''' || t || '''' IN def) = 0 THEN
      IF position('''automation_flow_fires''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: automation_flow_fires anchor was not found'; END IF;
      def := replace(def, '''automation_flow_fires''', '''automation_flow_fires'', ''' || t || '''');
      EXECUTE def;
    END IF;
  END LOOP;
END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.automation_flow_skips TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.automation_core_runs TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.automation_chain_pack_state TO sham_reset_owner'; END IF; END $$;
