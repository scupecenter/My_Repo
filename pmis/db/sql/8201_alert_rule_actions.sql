-- 8201_alert_rule_actions (GAP2-01, automation that executes): an alert rule can now DO something when it fires, in addition to the in-app notification.
-- Mirror: db/sql/8201_alert_rule_actions.sql (kept identical to prisma/migrations/8201_alert_rule_actions/migration.sql).
--
-- WHAT. alert_rules.actions is a closed list of actions that run once per fire (rule, period, target), at the same moment as the notification and under the same
-- dedupe journal (alert_rule_fires), so a repeated run adds nothing. The list is empty by default: a rule without actions behaves exactly as before.
--   email    one mail per recipient of the rule audience, in the recipient's language, through the existing mail queue (mail_send_to_user: active users with a valid
--            address, the hourly per-recipient cap and the outbox log apply). The mail is skipped when the kind alert_rule is already listed in
--            mail.notification_kinds, so nobody gets the same alert twice.
--   webhook  one delivery per active outbound destination that lists the event alert_rule (Settings, Integrations, Outbound). The existing outbound engine owns
--            sending, signing, retries, the dead list, the master switch and the export lock; nothing is queued while sending is off.
-- The outbound destination events get one more kind, alert_rule (not offered to chat destinations).
-- Actions never change a record, state, owner, permission or grant. They only notify through the two channels the system already has.
-- alert_rule_fires.actions records which actions ran for each fire (LOG, already in the data reset plan with alert_rule_fires). No new table.

ALTER TABLE public.alert_rules ADD COLUMN IF NOT EXISTS actions jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.alert_rules DROP CONSTRAINT IF EXISTS alert_rules_actions_array;
ALTER TABLE public.alert_rules ADD CONSTRAINT alert_rules_actions_array CHECK (jsonb_typeof(actions) = 'array' AND jsonb_array_length(actions) <= 2);
ALTER TABLE public.alert_rule_fires ADD COLUMN IF NOT EXISTS actions text[] NOT NULL DEFAULT '{}';

CREATE OR REPLACE FUNCTION alert_rule_actions_errs(p_actions jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
DECLARE errs jsonb := '[]'::jsonb; a jsonb; seen text[] := '{}'; t text;
BEGIN
  IF p_actions IS NULL THEN RETURN errs; END IF;
  IF jsonb_typeof(p_actions) <> 'array' OR jsonb_array_length(p_actions) > 2 THEN
    RETURN jsonb_build_array(jsonb_build_object('path', '/actions', 'code', 'invalid', 'message', 'actions is a list of at most 2 actions.'));
  END IF;
  FOR a IN SELECT * FROM jsonb_array_elements(p_actions) LOOP
    t := CASE WHEN jsonb_typeof(a) = 'object' THEN a ->> 'type' END;
    IF jsonb_typeof(a) <> 'object' OR a - 'type' <> '{}'::jsonb OR t IS NULL OR t NOT IN ('email', 'webhook') THEN
      errs := errs || jsonb_build_object('path', '/actions', 'code', 'invalid', 'message', 'Each action is {"type":"email"} or {"type":"webhook"}.');
    ELSIF t = ANY (seen) THEN
      errs := errs || jsonb_build_object('path', '/actions', 'code', 'invalid', 'message', 'Each action is listed once.');
    ELSE
      seen := seen || t;
    END IF;
  END LOOP;
  RETURN errs;
END $$;

CREATE OR REPLACE FUNCTION outbound_event_kinds() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY['task_assigned', 'task_rejected', 'reassigned', 'assignment_request', 'followed_change', 'site_draft_assigned', 'site_draft_approved',
               'site_draft_returned', 'absence_alert', 'import_batch', 'record_created', 'record_status_changed', 'record_approved', 'record_deleted',
               'approval_due', 'sla_escalation', 'alert_rule']::text[]
$$;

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
  IF r.actions @> '[{"type":"email"}]'::jsonb THEN
    BEGIN
      kinds := public.log_setting('mail.notification_kinds', '[]'::jsonb);
      IF NOT (jsonb_typeof(kinds) = 'array' AND kinds ? 'alert_rule') THEN
        FOR m IN SELECT * FROM jsonb_array_elements(made) LOOP
          PERFORM public.mail_send_to_user('alert_rule.action', (m ->> 'user_id')::uuid,
            '[PMIS] ' || regexp_replace(left(m ->> 'title', 180), '[\r\n]+', ' ', 'g'),
            (m ->> 'title') || E'\n\n' || coalesce((m ->> 'body') || E'\n\n', '') || CASE WHEN m ->> 'link' IS NOT NULL THEN 'Open: {{app_url}}' || (m ->> 'link') || E'\n\n' ELSE '' END
              || 'GSDN Workspace. You receive this because an automation rule is set to email its audience.',
            'alertrule:' || p_rule_id::text || ':' || p_period || ':' || p_target || ':' || (m ->> 'user_id'), false);
        END LOOP;
      END IF;
      done := array_append(done, 'email');
    EXCEPTION WHEN OTHERS THEN
      PERFORM public.log_system_write('warn', 'mail', 'alert rule email not queued', jsonb_build_object('rule_id', p_rule_id, 'error', left(SQLERRM, 200)), NULL, NULL);
    END;
  END IF;
  IF r.actions @> '[{"type":"webhook"}]'::jsonb THEN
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
  ALTER FUNCTION alert_rule_notify(uuid, text, text, integer, jsonb, jsonb, text, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION alert_rule_notify(uuid, text, text, integer, jsonb, jsonb, text, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION alert_rule_notify(uuid, text, text, integer, jsonb, jsonb, text, text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION alert_rule_actions_errs(jsonb) TO pmis_app;
    GRANT EXECUTE ON FUNCTION alert_rule_notify(uuid, text, text, integer, jsonb, jsonb, text, text) TO pmis_app;
  END IF;
END $$;
