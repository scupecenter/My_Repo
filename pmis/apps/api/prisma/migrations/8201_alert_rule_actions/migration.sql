-- 8201_alert_rule_actions (GAP2-01, automation that executes): an alert rule can now DO something (Report2 Opp2: assign/transition/create/fill/webhook/email, settings-gated OFF by default; Opp3 templates OFF) when it fires, in addition to the in-app notification.
-- Mirror: db/sql/8201_alert_rule_actions.sql (kept identical to prisma/migrations/8201_alert_rule_actions/migration.sql).
--
-- WHAT. alert_rules.actions is a closed list of actions that run once per fire (rule, period, target), at the same moment as the notification and under the same
-- dedupe journal (alert_rule_fires), so a repeated run adds nothing. The list is empty by default and every action type is OFF in settings automation.rule_actions until an admin enables it (master + per type, audited): a rule without actions, or with actions while the settings are off, behaves exactly as before (notification only). assign {user_id} sets the target record holder; transition {to_state entry|review} moves a non-terminal target record (never approved/voided) — 'review' is the workflow level kind, the stored record state is 'in_review' (014); create {register_key, record_type?, fields?} opens one entry draft with source 'automation'; fill {field, value} sets one non-derived field of the target record. Each executed action is audited (automation_action).
--   email    one mail per recipient of the rule audience, in the recipient's language, through the existing mail queue (mail_send_to_user: active users with a valid
--            address, the hourly per-recipient cap and the outbox log apply). The mail is skipped when the kind alert_rule is already listed in
--            mail.notification_kinds, so nobody gets the same alert twice.
--   webhook  one delivery per active outbound destination that lists the event alert_rule (Settings, Integrations, Outbound). The existing outbound engine owns
--            sending, signing, retries, the dead list, the master switch and the export lock; nothing is queued while sending is off.
-- The outbound destination events get one more kind, alert_rule (not offered to chat destinations).
-- No action changes a permission or grant, approves or voids a record, or deletes anything.
-- alert_rule_fires.actions records which actions ran for each fire (LOG, already in the data reset plan with alert_rule_fires). No new table.

ALTER TABLE public.alert_rules ADD COLUMN IF NOT EXISTS actions jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.alert_rules DROP CONSTRAINT IF EXISTS alert_rules_actions_array;
ALTER TABLE public.alert_rules ADD CONSTRAINT alert_rules_actions_array CHECK (jsonb_typeof(actions) = 'array' AND jsonb_array_length(actions) <= 6);
ALTER TABLE public.alert_rule_fires ADD COLUMN IF NOT EXISTS actions text[] NOT NULL DEFAULT '{}';

INSERT INTO settings (key, value, description, updated_at) VALUES
  ('automation.rule_actions', '{"enabled": false, "assign": false, "transition": false, "create": false, "fill": false, "email": false, "webhook": false, "version": 0}'::jsonb,
   'Report2 Opp2: master and per-type switches for alert rule actions. All OFF by default.', now())
ON CONFLICT (key) DO NOTHING;

-- The create action opens a record with source 'automation': a third legitimate provenance next to 'manual' and 'template' (018 register_records_source_check).
ALTER TABLE public.register_records DROP CONSTRAINT IF EXISTS register_records_source_check;
ALTER TABLE public.register_records ADD CONSTRAINT register_records_source_check CHECK (source IN ('manual', 'template', 'automation'));

CREATE OR REPLACE FUNCTION automation_action_enabled(p_type text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT (value ->> 'enabled')::boolean AND coalesce((value ->> p_type)::boolean, false)
                   FROM public.settings WHERE key = 'automation.rule_actions'), false)
$$;

CREATE OR REPLACE FUNCTION automation_action_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN coalesce((SELECT value FROM public.settings WHERE key = 'automation.rule_actions'),
    '{"enabled": false, "assign": false, "transition": false, "create": false, "fill": false, "email": false, "webhook": false, "version": 0}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION admin_set_automation_action_settings(p_cfg jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb; after jsonb; k text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'a reason is required' USING ERRCODE = 'check_violation'; END IF;
  IF jsonb_typeof(p_cfg) <> 'object' THEN RAISE EXCEPTION 'action settings is an object' USING ERRCODE = 'check_violation'; END IF;
  FOREACH k IN ARRAY ARRAY['enabled','assign','transition','create','fill','email','webhook'] LOOP
    IF jsonb_typeof(p_cfg -> k) IS DISTINCT FROM 'boolean' THEN
      RAISE EXCEPTION 'action setting % is true or false', k USING ERRCODE = 'check_violation'; END IF;
  END LOOP;
  IF p_cfg - 'enabled' - 'assign' - 'transition' - 'create' - 'fill' - 'email' - 'webhook' <> '{}'::jsonb THEN
    RAISE EXCEPTION 'unknown action setting' USING ERRCODE = 'check_violation'; END IF;
  SELECT value INTO before FROM public.settings WHERE key = 'automation.rule_actions' FOR UPDATE;
  after := p_cfg || jsonb_build_object('version', coalesce((before ->> 'version')::int, 0) + 1);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('automation.rule_actions', after, 'Report2 Opp2: master and per-type switches for alert rule actions. All OFF by default.', now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
  PERFORM public.log_audit_write('automation_action_settings_update', 'setting', 'automation.rule_actions', before, after, btrim(p_reason));
  RETURN after;
END $$;


CREATE OR REPLACE FUNCTION alert_rule_actions_errs(p_actions jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
DECLARE errs jsonb := '[]'::jsonb; a jsonb; seen text[] := '{}'; t text; allowed text[];
BEGIN
  IF p_actions IS NULL THEN RETURN errs; END IF;
  IF jsonb_typeof(p_actions) <> 'array' OR jsonb_array_length(p_actions) > 6 THEN
    RETURN jsonb_build_array(jsonb_build_object('path', '/actions', 'code', 'invalid', 'message', 'actions is a list of at most 6 actions.'));
  END IF;
  FOR a IN SELECT * FROM jsonb_array_elements(p_actions) LOOP
    t := CASE WHEN jsonb_typeof(a) = 'object' THEN a ->> 'type' END;
    allowed := CASE t
      WHEN 'email' THEN ARRAY['type'] WHEN 'webhook' THEN ARRAY['type']
      WHEN 'assign' THEN ARRAY['type','user_id']
      WHEN 'transition' THEN ARRAY['type','to_state']
      WHEN 'create' THEN ARRAY['type','register_key','record_type','fields']
      WHEN 'fill' THEN ARRAY['type','field','value']
      ELSE NULL END;
    IF allowed IS NULL OR a - allowed <> '{}'::jsonb THEN
      errs := errs || jsonb_build_object('path', '/actions', 'code', 'invalid', 'message', 'Each action is email, webhook, assign {user_id}, transition {to_state}, create {register_key, record_type?, fields?} or fill {field, value}.');
    ELSIF t = ANY (seen) THEN
      errs := errs || jsonb_build_object('path', '/actions', 'code', 'invalid', 'message', 'Each action is listed once.');
    ELSE
      seen := seen || t;
      IF t = 'assign' AND coalesce(a ->> 'user_id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
        errs := errs || jsonb_build_object('path', '/actions', 'code', 'invalid', 'message', 'assign user_id is a user id.'); END IF;
      IF t = 'transition' AND coalesce(a ->> 'to_state', '') NOT IN ('entry', 'review') THEN
        errs := errs || jsonb_build_object('path', '/actions', 'code', 'invalid', 'message', 'transition to_state is entry or review (never approved or voided).'); END IF;
      IF t = 'create' AND (coalesce(a ->> 'register_key', '') !~ '^[a-z][a-z0-9_]{1,60}$'
          OR (a ? 'fields' AND jsonb_typeof(a -> 'fields') <> 'object')
          OR (a ? 'record_type' AND jsonb_typeof(a -> 'record_type') <> 'string')) THEN
        errs := errs || jsonb_build_object('path', '/actions', 'code', 'invalid', 'message', 'create register_key is a register key; fields is an object.'); END IF;
      IF t = 'fill' AND (coalesce(a ->> 'field', '') !~ '^[a-z][a-z0-9_]{1,60}$' OR NOT (a ? 'value')) THEN
        errs := errs || jsonb_build_object('path', '/actions', 'code', 'invalid', 'message', 'fill field is a field code and value is required.'); END IF;
    END IF;
  END LOOP;
  RETURN errs;
END $$;

-- Record actions (assign/transition/create/fill), each settings-gated and audited; a failure never blocks the notification.
CREATE OR REPLACE FUNCTION automation_run_record_actions(p_rule_id uuid, p_rule_code text, p_actions jsonb, p_period text, p_target text)
RETURNS text[] LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a jsonb; t text; done text[] := '{}'; rec public.register_records; n integer; new_id uuid; to_st text;
BEGIN
  IF p_target ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
    SELECT * INTO rec FROM public.register_records WHERE id = p_target::uuid AND is_current;
  END IF;
  FOR a IN SELECT * FROM jsonb_array_elements(coalesce(p_actions, '[]'::jsonb)) LOOP
    t := a ->> 'type';
    CONTINUE WHEN t NOT IN ('assign','transition','create','fill') OR NOT public.automation_action_enabled(t);
    BEGIN
      n := 0; new_id := NULL;
      IF t = 'assign' AND rec.id IS NOT NULL THEN
        UPDATE public.register_records SET ball_in_court_user_id = (a ->> 'user_id')::uuid, updated_at = now()
         WHERE id = rec.id AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = (a ->> 'user_id')::uuid AND u.status = 'active' AND u.deleted_at IS NULL);
        GET DIAGNOSTICS n = ROW_COUNT;
      ELSIF t = 'transition' AND rec.id IS NOT NULL THEN
        -- 'review' is the workflow level kind; the stored record state is 'in_review' (014, register_records_state_check)
        to_st := CASE WHEN a ->> 'to_state' = 'review' THEN 'in_review' ELSE a ->> 'to_state' END;
        UPDATE public.register_records SET state = to_st, level_opened_at = now(), updated_at = now()
         WHERE id = rec.id AND state IN ('entry','in_review') AND state <> to_st AND voided_at IS NULL;
        GET DIAGNOSTICS n = ROW_COUNT;
      ELSIF t = 'fill' AND rec.id IS NOT NULL THEN
        UPDATE public.register_records SET data = coalesce(data, '{}'::jsonb) || jsonb_build_object(a ->> 'field', a -> 'value'),
               version = version + 1, updated_at = now()
         WHERE id = rec.id AND EXISTS (SELECT 1 FROM public.register_fields f
           WHERE f.register_key = rec.register_key AND f.code = a ->> 'field' AND f.is_active AND NOT f.derived);
        GET DIAGNOSTICS n = ROW_COUNT;
      ELSIF t = 'create' THEN
        IF EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = a ->> 'register_key' AND d.is_active)
           AND NOT EXISTS (SELECT 1 FROM jsonb_object_keys(coalesce(a -> 'fields', '{}'::jsonb)) k
             WHERE NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = a ->> 'register_key' AND f.code = k AND f.is_active AND NOT f.derived)) THEN
          INSERT INTO public.register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, created_by, data, source)
          VALUES (gen_random_uuid(), a ->> 'register_key', nullif(a ->> 'record_type', ''), rec.site_id, rec.region_id,
                  rec.site_id IS NULL, true, 'entry', NULL, coalesce(a -> 'fields', '{}'::jsonb), 'automation')
          RETURNING id INTO new_id;
          n := 1;
        END IF;
      END IF;
      IF n > 0 THEN
        done := array_append(done, t);
        PERFORM public.log_audit_write('automation_action', 'alert_rule', p_rule_id::text, NULL,
          jsonb_build_object('type', t, 'period', p_period, 'target', p_target, 'created_record_id', new_id),
          left('automatic, rule ' || p_rule_code, 2000));
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public.log_system_write('warn', 'automation', 'alert rule record action failed',
        jsonb_build_object('rule_id', p_rule_id, 'type', t, 'error', left(SQLERRM, 200)), NULL, NULL);
    END;
  END LOOP;
  RETURN done;
END $$;

-- outbound_event_kinds() is patched in place (the 1575 pattern): alert_rule is appended to the list the database already has, so the kinds of 1575, 1601 and 8108 survive.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.outbound_event_kinds()'::regprocedure);
  IF position('''alert_rule''' IN def) = 0 THEN
    IF position(']::text[]' IN def) = 0 THEN RAISE EXCEPTION 'outbound_event_kinds(): the end of the list was not found'; END IF;
    EXECUTE replace(def, ']::text[]', ', ''alert_rule'']::text[]');
  END IF;
END $$;

-- The per-recipient notification trigger must not deliver alert_rule: the webhook action sends ONE delivery per fire, not one per recipient.
DO $$
DECLARE def text; old text;
BEGIN
  def := pg_get_functiondef('public.outbound_on_notification()'::regprocedure);
  IF position('NEW.kind = ''alert_rule''' IN def) = 0 THEN
    old := def;
    def := replace(def, 'IF NEW.kind <> ALL (public.outbound_event_kinds()) THEN RETURN NEW; END IF;', 'IF NEW.kind <> ALL (public.outbound_event_kinds()) OR NEW.kind = ''alert_rule'' THEN RETURN NEW; END IF;');
    IF def = old THEN RAISE EXCEPTION 'outbound_on_notification: anchor not found'; END IF;
    EXECUTE def;
  END IF;
END $$;

-- The fire. Same contract as before (the notifications written, 0 for a repeat or a rule that is off); the actions run only on the first fire of a target.
CREATE OR REPLACE FUNCTION alert_rule_notify(p_rule_id uuid, p_period text, p_target text, p_region integer, p_title jsonb, p_body jsonb, p_link text, p_module text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.alert_rules; n integer := 0; made jsonb; done text[] := '{}'; m jsonb; d record; did uuid; pl jsonb; kinds jsonb;
BEGIN
  -- door: the application role may run this only inside the signed alert_rules job (the same proof as client_error_purge, 9364). app_ctx_legacy() is true
  -- for migrations, seeds and a superuser session, never for a login role that is a member of pmis_app.
  IF NOT public.app_ctx_legacy()
     AND (public.app_ctx() ->> 'via' IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS DISTINCT FROM 'alert_rules') THEN
    RAISE EXCEPTION 'wf:action_forbidden:{"detail":"Alert rule notifications run only inside the alert rules job."}';
  END IF;
  SELECT * INTO r FROM public.alert_rules x WHERE x.id = p_rule_id AND x.enabled;
  IF NOT FOUND THEN RETURN 0; END IF;
  INSERT INTO public.alert_rule_fires (rule_id, period_key, target) VALUES (p_rule_id, p_period, p_target) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN 0; END IF;
  WITH ins AS (
    INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
    SELECT u.user_id, 'in_app', 'alert_rule',
           coalesce(nullif(p_title ->> u.loc, ''), p_title ->> 'en'),
           coalesce(nullif(p_body ->> u.loc, ''), p_body ->> 'en'),
           p_link, p_module
    FROM (
      SELECT x.user_id, CASE WHEN x.locale = 'ar' THEN 'ar' ELSE 'en' END AS loc
      FROM (
        -- the System Admins group members
        SELECT gm.user_id, ux.locale FROM public.group_members gm
          JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
          JOIN public.users ux ON ux.id = gm.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass
        WHERE r.audience ->> 'type' = 'system_admin'
        UNION
        -- the active users whose current assignments cover the module; an item region narrows the reach as in weekly_digest_notify
        SELECT a.user_id, ux.locale FROM public.user_role_assignments a
          JOIN public.users ux ON ux.id = a.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass
        WHERE r.audience ->> 'type' = 'module'
          AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())
          AND (a.all_modules OR EXISTS (SELECT 1 FROM public.user_role_assignment_modules m WHERE m.assignment_id = a.id AND m.module_key = r.audience ->> 'module'))
          AND (p_region IS NULL OR a.all_regions OR EXISTS (SELECT 1 FROM public.user_role_assignment_regions y WHERE y.assignment_id = a.id AND y.region_id = p_region))
      ) x
    ) u
    RETURNING user_id, title, body, link
  )
  SELECT coalesce(jsonb_agg(to_jsonb(ins)), '[]'::jsonb) INTO made FROM ins;
  n := jsonb_array_length(made);

  -- The actions. A failure of one never blocks the notification or the other action (the fire is already journaled).
  IF r.actions @> '[{"type":"email"}]'::jsonb AND public.automation_action_enabled('email') THEN
    BEGIN
      kinds := public.log_setting('mail.notification_kinds', '[]'::jsonb);
      IF NOT (jsonb_typeof(kinds) = 'array' AND kinds ? 'alert_rule') THEN
        FOR m IN SELECT * FROM jsonb_array_elements(made) LOOP
          PERFORM public.mail_send_to_user('alert_rule.action', (m ->> 'user_id')::uuid,
            '[PMIS] ' || regexp_replace(left(m ->> 'title', 180), '[\r\n]+', ' ', 'g'),
            (m ->> 'title') || E'\n\n' || coalesce((m ->> 'body') || E'\n\n', '') || CASE WHEN m ->> 'link' IS NOT NULL THEN 'Open: {{app_url}}' || (m ->> 'link') || E'\n\n' ELSE '' END
              || 'Sham PMIS. You receive this because an automation rule is set to email its audience.',
            'alertrule:' || p_rule_id::text || ':' || p_period || ':' || p_target || ':' || (m ->> 'user_id'), false);
        END LOOP;
      END IF;
      done := array_append(done, 'email');
    EXCEPTION WHEN OTHERS THEN
      PERFORM public.log_system_write('warn', 'mail', 'alert rule email not queued', jsonb_build_object('rule_id', p_rule_id, 'error', left(SQLERRM, 200)), NULL, NULL);
    END;
  END IF;
  IF r.actions @> '[{"type":"webhook"}]'::jsonb AND public.automation_action_enabled('webhook') THEN
    BEGIN
      IF public.outbound_enabled_now() THEN
        pl := jsonb_build_object('event', 'alert_rule', 'rule_code', r.code, 'kind', r.kind, 'period', p_period, 'target', p_target,
                                 'title', left(coalesce(p_title ->> 'en', ''), 300), 'link', p_link, 'at', clock_timestamp());
        FOR d IN SELECT * FROM public.outbound_destinations WHERE active AND archived_at IS NULL AND 'alert_rule' = ANY (events) LOOP
          did := NULL;
          INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload) VALUES (d.id, 'alert_rule', gen_random_uuid(), pl) RETURNING id INTO did;
          IF d.kind = 'email' THEN
            PERFORM public.mail_enqueue_internal('outbound.event', d.target, NULL, left('alert_rule: ' || r.code, 200),
              coalesce(p_title ->> 'en', r.code) || coalesce(E'\n' || p_link, ''), 'outbound:' || did::text, false, jsonb_build_object('outbound_delivery', did));
            UPDATE public.outbound_deliveries SET status = 'sent', attempts = 1, sent_at = now() WHERE id = did;
          END IF;
        END LOOP;
        done := array_append(done, 'webhook');
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public.log_system_write('warn', 'outbound', 'alert rule webhook not queued', jsonb_build_object('rule_id', p_rule_id, 'error', left(SQLERRM, 200)), NULL, NULL);
    END;
  END IF;
  done := done || public.automation_run_record_actions(r.id, r.code, r.actions, p_period, p_target);
  IF cardinality(done) > 0 THEN
    UPDATE public.alert_rule_fires f SET actions = done WHERE f.rule_id = p_rule_id AND f.period_key = p_period AND f.target = p_target;
  END IF;
  RETURN n;
END $$;

-- The rule list and the save door carry the actions (patched in place: these two are accumulating functions).
DO $$
DECLARE def text; old text;
BEGIN
  def := pg_get_functiondef('public.alert_rules_json()'::regprocedure);
  IF position('''actions''' IN def) = 0 THEN
    IF position('''locked'', r.locked,' IN def) = 0 THEN RAISE EXCEPTION 'alert_rules_json: anchor not found'; END IF;
    EXECUTE replace(def, '''locked'', r.locked,', '''locked'', r.locked, ''actions'', r.actions,');
  END IF;

  def := pg_get_functiondef('public.admin_alert_rule_save(jsonb,text,uuid,integer)'::regprocedure);
  IF position('actions' IN def) = 0 THEN
    old := def;
    def := replace(def, 'errs := errs || public.alert_rule_params_errs(p_rule ->> ''kind'', coalesce(p_rule -> ''params'', ''{}''::jsonb));',
      'errs := errs || public.alert_rule_params_errs(p_rule ->> ''kind'', coalesce(p_rule -> ''params'', ''{}''::jsonb));' || E'\n  errs := errs || public.alert_rule_actions_errs(p_rule -> ''actions'');');
    IF def = old THEN RAISE EXCEPTION 'admin_alert_rule_save: params anchor not found'; END IF;
    old := def;
    def := replace(def, 'OR p_rule ->> ''link'' IS DISTINCT FROM cur.link', 'OR p_rule ->> ''link'' IS DISTINCT FROM cur.link OR coalesce(p_rule -> ''actions'', cur.actions) IS DISTINCT FROM cur.actions');
    IF def = old THEN RAISE EXCEPTION 'admin_alert_rule_save: lock anchor not found'; END IF;
    old := def;
    def := replace(def, '(code, kind, params, audience, title_en,', '(code, kind, params, audience, actions, title_en,');
    IF def = old THEN RAISE EXCEPTION 'admin_alert_rule_save: insert columns anchor not found'; END IF;
    old := def;
    def := replace(def, '''{}''::jsonb), a,', '''{}''::jsonb), a, coalesce(p_rule -> ''actions'', ''[]''::jsonb),');
    IF def = old THEN RAISE EXCEPTION 'admin_alert_rule_save: insert values anchor not found'; END IF;
    old := def;
    def := replace(def, 'audience = a,', 'audience = a, actions = coalesce(p_rule -> ''actions'', x.actions),');
    IF def = old THEN RAISE EXCEPTION 'admin_alert_rule_save: update anchor not found'; END IF;
    EXECUTE def;
  END IF;
END $$;

DO $$
BEGIN
  ALTER FUNCTION alert_rule_actions_errs(jsonb) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION alert_rule_actions_errs(jsonb) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION alert_rule_actions_errs(jsonb) TO pmis_definer;
  ALTER FUNCTION automation_action_enabled(text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION automation_action_enabled(text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION automation_action_enabled(text) TO pmis_definer;
  ALTER FUNCTION automation_action_settings_json() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION automation_action_settings_json() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION automation_action_settings_json() TO pmis_definer;
  ALTER FUNCTION admin_set_automation_action_settings(jsonb, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION admin_set_automation_action_settings(jsonb, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION admin_set_automation_action_settings(jsonb, text) TO pmis_definer;
  ALTER FUNCTION automation_run_record_actions(uuid, text, jsonb, text, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION automation_run_record_actions(uuid, text, jsonb, text, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION automation_run_record_actions(uuid, text, jsonb, text, text) TO pmis_definer;
  ALTER FUNCTION alert_rule_notify(uuid, text, text, integer, jsonb, jsonb, text, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION alert_rule_notify(uuid, text, text, integer, jsonb, jsonb, text, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION alert_rule_notify(uuid, text, text, integer, jsonb, jsonb, text, text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION alert_rule_actions_errs(jsonb) TO pmis_app;
    GRANT EXECUTE ON FUNCTION automation_action_enabled(text), automation_action_settings_json(),
      admin_set_automation_action_settings(jsonb, text), automation_run_record_actions(uuid, text, jsonb, text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION alert_rule_notify(uuid, text, text, integer, jsonb, jsonb, text, text) TO pmis_app;
  END IF;
END $$;
