-- 9487_definer_doors (tighten only): the door rule on two definer functions that are granted to the application role, and a grant-gate reason on a third.
--   1. link_triggers_run (0629) and alert_rule_notify (0342, latest body 3031): a signed-in person or the signed job (via = job with a
--      job_name); a bare session is refused. The real callers sign: JobsService runs link_triggers_run through JobRunsService.run ('link_triggers').
--   2. email_in_receive (0901): grant-gate reason comment; the webhook authenticates by the sha256 token match inside the function.
-- Bodies unchanged apart from the check / the comment; signatures, ownership and grants unchanged.
-- Mirror: db/sql/9487_definer_doors.sql (kept identical to prisma/migrations/9487_definer_doors/migration.sql).

CREATE OR REPLACE FUNCTION link_triggers_run() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t record; r record; n integer; total integer := 0; h record; tr text;
BEGIN
  -- door rule (9487, tighten only): a signed-in person or the signed job (via = job with a job_name); a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'link_triggers_run: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  FOR t IN SELECT x.id, x.register_key, x.field_code, x.target_field, k.target_register FROM public.link_triggers x
           JOIN public.register_links k ON k.register_key = x.register_key AND k.field_code = x.field_code AND k.is_active WHERE x.enabled ORDER BY x.register_key, x.field_code, x.target_field LOOP
    n := 0;
    FOR r IN SELECT * FROM public.link_trigger_pending(t.id) LIMIT 500 LOOP
      INSERT INTO public.link_trigger_proposals (trigger_id, source_record, target_entity, target_record, target_register, target_field, before_value, after_value)
      VALUES (t.id, r.source_record, r.target_entity, r.target_record, r.target_register, t.target_field, r.before_value, r.after_value)
      ON CONFLICT (trigger_id, source_record) DO NOTHING;
      IF FOUND THEN
        n := n + 1;
        FOR h IN SELECT DISTINCT e.user_id FROM public.reg_entry_holders(r.target_register, r.target_region) e LOOP
          IF NOT EXISTS (SELECT 1 FROM public.notifications x WHERE x.user_id = h.user_id AND x.kind = 'alert_rule' AND x.link = '/link-proposals' AND x.read_at IS NULL
                           AND x.title = 'Proposed update from a linked record') THEN
            INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
            VALUES (h.user_id, 'in_app', 'alert_rule', 'Proposed update from a linked record',
                    'A linked record changed. Review the proposed new version of ' || coalesce(r.target_code, r.target_register) || ' (' || t.target_field || ').', '/link-proposals',
                    (SELECT d.module_key FROM public.register_definitions d WHERE d.register_key = r.target_register));
          END IF;
        END LOOP;
      END IF;
    END LOOP;
    IF n > 0 THEN
      INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason, via, job_name)
      VALUES ('link_trigger_run', 'link_trigger', t.id::text, jsonb_build_object('register', t.register_key, 'field', t.field_code, 'target_field', t.target_field, 'proposals', n),
              'Automatic run of a link trigger: proposals only, no record changed', 'job', 'link_triggers');
      total := total + n;
    END IF;
  END LOOP;
  RETURN total;
END $$;

CREATE OR REPLACE FUNCTION alert_rule_notify(p_rule_id uuid, p_period text, p_target text, p_region integer, p_title jsonb, p_body jsonb, p_link text, p_module text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.alert_rules; n integer := 0; u record;
BEGIN
  -- door rule (9487, tighten only): a signed-in person or the signed job (via = job with a job_name); a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'alert_rule_notify: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO r FROM public.alert_rules x WHERE x.id = p_rule_id AND x.enabled;
  IF NOT FOUND THEN RETURN 0; END IF;
  INSERT INTO public.alert_rule_fires (rule_id, period_key, target) VALUES (p_rule_id, p_period, p_target) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN 0; END IF;
  FOR u IN (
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
  ) LOOP
    IF public.notify_one(u.user_id, 'alert_rule', coalesce(nullif(p_title ->> u.loc, ''), p_title ->> 'en'),
                         coalesce(nullif(p_body ->> u.loc, ''), p_body ->> 'en'), p_link, NULL, NULL, p_module) IS NOT NULL THEN
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION email_in_receive(p_token text, p_from text, p_to text, p_subject text, p_body text, p_spf text, p_dkim text, p_message_id text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.email_in_cfg(); sender text := lower(btrim(coalesce(p_from, ''))); nid uuid; dup boolean := false;
BEGIN
  -- grant-gate (9487): the inbound-mail webhook authenticates by the sha256 token match inside this function; there is no signed-in person or job context to check.
  IF NOT (cfg ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('email_in_disabled', jsonb_build_object('detail', 'Inbound mail is disabled.'));
  END IF;
  IF btrim(coalesce(p_token, '')) = '' OR sha256(convert_to(encode(sha256(convert_to(btrim(p_token), 'UTF8')), 'hex'), 'UTF8')) <> sha256(convert_to(coalesce(cfg ->> 'token_hash', ''), 'UTF8')) THEN
    PERFORM public.wf_err('email_in_unauthorized', jsonb_build_object('detail', 'The token does not match.'));
  END IF;
  IF sender = '' OR NOT EXISTS (
       SELECT 1 FROM jsonb_array_elements_text(cfg -> 'allowlist') a
       WHERE sender = a OR (a LIKE '@%' AND sender LIKE '%' || a)) THEN
    PERFORM public.wf_err('email_in_sender_blocked', jsonb_build_object('detail', 'The sender is not on the allowlist.'));
  END IF;
  IF (cfg ->> 'require_auth_results')::boolean
     AND NOT (lower(coalesce(p_spf, '')) = 'pass' AND lower(coalesce(p_dkim, '')) = 'pass') THEN
    PERFORM public.wf_err('email_in_auth_failed', jsonb_build_object('detail', 'SPF and DKIM must both pass.'));
  END IF;
  nid := (SELECT d.id FROM public.email_in_drafts d
          WHERE p_message_id IS NOT NULL AND btrim(p_message_id) <> '' AND d.message_id = left(btrim(p_message_id), 200));
  IF nid IS NOT NULL THEN dup := true; ELSE
    INSERT INTO public.email_in_drafts (message_id, from_addr, to_addr, subject, body_text, spf, dkim)
    VALUES (NULLIF(left(btrim(coalesce(p_message_id, '')), 200), ''),
            left(sender, 320), left(btrim(coalesce(p_to, '')), 320),
            left(btrim(coalesce(p_subject, '')), 300), left(coalesce(p_body, ''), 20000),
            NULLIF(left(lower(btrim(coalesce(p_spf, ''))), 40), ''), NULLIF(left(lower(btrim(coalesce(p_dkim, ''))), 40), ''))
    RETURNING id INTO nid;
    PERFORM public.log_system_write('info', 'email_in', 'inbound mail staged for review',
      jsonb_build_object('draft_id', nid, 'from', sender, 'to', left(btrim(coalesce(p_to, '')), 320),
        'subject', left(btrim(coalesce(p_subject, '')), 300), 'spf', p_spf, 'dkim', p_dkim), NULL, NULL);
  END IF;
  RETURN jsonb_build_object('id', nid, 'dedup', dup);
END $$;
