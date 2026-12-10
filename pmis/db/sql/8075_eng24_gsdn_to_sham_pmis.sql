-- 8075_eng24_gsdn_to_sham_pmis: update the 6 live legacy-workspace-brand strings to 'Sham PMIS' in the function bodies created by 3032_eng24_producers_sched (me_notify_admins, 2) and rewritten by 3033_eng24_doors_values (idm_set_mfa_exempt, 4). The 3032/3033 files stay untouched (immutability); this migration issues the swap as CREATE OR REPLACE of the current live definitions. Later-patch sweep: nothing past 3033 touches these two functions (4919_unified_notifications mentions me_notify_admins only in comments). No API surface change, no openapi label.
-- Mirror: db/sql/8075_eng24_gsdn_to_sham_pmis.sql (kept byte-identical to prisma/migrations/8075_eng24_gsdn_to_sham_pmis/migration.sql).

CREATE OR REPLACE FUNCTION me_notify_admins(p_message text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE uid uuid := public.app_ctx_user(); u public.users%ROWTYPE; msg text; cool int; last_at timestamptz; rid uuid; n int := 0; mailed int := 0; adm uuid; adm_email text; nid uuid;
        who text; v jsonb;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'no signed-in user' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO u FROM public.users WHERE id = uid;
  IF NOT FOUND OR u.deleted_at IS NOT NULL OR u.is_break_glass OR u.status NOT IN ('pending_assignment', 'active') THEN
    RAISE EXCEPTION 'no signed-in user' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- plain text only: control characters (except line breaks) become spaces, no markup at all (Q624)
  msg := nullif(btrim(regexp_replace(replace(coalesce(p_message, ''), E'\r\n', E'\n'), '[\x01-\x09\x0B-\x1F\x7F]', ' ', 'g')), '');
  IF msg IS NOT NULL AND char_length(msg) > 500 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/message', 'code', 'too_long', 'message', 'At most 500 characters.'))));
  END IF;
  IF msg IS NOT NULL AND (msg ~ '[<>]' OR msg ~* '&(#[0-9]+|#x[0-9a-f]+|[a-z]+);') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/message', 'code', 'markup_not_allowed',
      'message', 'Write plain text: the characters < and > and HTML entities are not accepted.'))));
  END IF;
  v := public.log_setting('notify_admins.cooldown_minutes', '60'::jsonb);
  cool := CASE WHEN jsonb_typeof(v) = 'number' AND (v #>> '{}')::numeric BETWEEN 1 AND 1440 THEN (v #>> '{}')::numeric::int ELSE 60 END;
  -- one request at a time per user: two parallel calls of the same person wait for each other here
  PERFORM pg_advisory_xact_lock(hashtextextended('pmis.notify_admins:' || uid::text, 0));
  SELECT max(r.created_at) INTO last_at FROM public.me_admin_requests r WHERE r.user_id = uid;
  IF last_at IS NOT NULL AND last_at > now() - make_interval(mins => cool) THEN
    PERFORM public.wf_err('rate_limited', jsonb_build_object('retry_after', greatest(1, ceil(extract(epoch FROM (last_at + make_interval(mins := cool) - now())))::int)));
  END IF;
  INSERT INTO public.me_admin_requests (user_id, message) VALUES (uid, msg) RETURNING id INTO rid;
  who := u.display_name || coalesce(' (' || btrim(u.employee_id) || ')', '');
  FOR adm, adm_email IN SELECT DISTINCT x.id, x.email FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
             JOIN public.users x ON x.id = gm.user_id AND x.status = 'active' AND x.deleted_at IS NULL WHERE x.id <> uid ORDER BY x.id LOOP
    nid := public.notify_one(adm, 'assignment_request', 'Assignment requested',
      left(who || ' asks for an assignment (status: ' || replace(u.status::text, '_', ' ') || ').' || coalesce(E'\n' || msg, ''), 2000), '/admin/users/' || uid::text);
    n := n + 1;
    -- always mailed; the dedup key is the one of mail_on_notification, so listing the kind in mail.notification_kinds never sends a second mail
    BEGIN
      IF public.mail_address_ok(adm_email) AND public.mail_enqueue_internal('identity.assignment_request', adm_email, adm,
           left('[PMIS] Assignment requested: ' || regexp_replace(u.display_name, '[\r\n]+', ' ', 'g'), 200),
           who || ' asks for an assignment in Sham PMIS (status: ' || replace(u.status::text, '_', ' ') || ').' || coalesce(E'\n\nMessage:\n' || msg, '')
             || E'\n\nOpen: {{app_url}}/admin/users/' || uid::text || E'\n\nSham PMIS.',
           'notification:' || nid::text, false, jsonb_build_object('request_id', rid, 'notification_id', nid)) IS NOT NULL THEN
        mailed := mailed + 1;
      END IF;
    EXCEPTION WHEN others THEN
      PERFORM public.log_system_write('warn', 'mail', 'assignment request mail not queued', jsonb_build_object('request_id', rid, 'error', left(SQLERRM, 200)), uid, NULL);
    END;
  END LOOP;
  UPDATE public.me_admin_requests SET recipients = n WHERE id = rid;
  -- a pending account has no app_actor(), so the row is written here (as idm_set_employee_id does) with the signed user as the actor
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, actor_id)
  VALUES ('admins_notified', 'user', uid::text, jsonb_build_object('request_id', rid, 'recipients', n, 'mails', mailed, 'message_length', coalesce(char_length(msg), 0),
    'status', u.status), uid);
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION idm_set_mfa_exempt(p_user uuid, p_exempt boolean, p_until timestamptz, p_reason text)
RETURNS TABLE (r_action text, r_notification uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.idm_actor('users', 'administer'); o public.user_mfa_exemptions%ROWTYPE; was boolean := false; bef jsonb; aft jsonb;
        rs text := btrim(coalesce(p_reason, '')); act text; nid uuid;
BEGIN
  IF char_length(rs) < 3 OR char_length(rs) > 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'required',
      'message', 'A reason of 3 to 1000 characters is required.'))));
  END IF;
  PERFORM public.idm_need_global('users', 'administer');
  IF p_user = a THEN RAISE EXCEPTION 'mfa exemption: you cannot exempt yourself; another admin does it' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_ctx_stepup(), false) THEN PERFORM public.wf_err('step_up_required'); END IF;
  IF p_exempt IS NULL THEN RAISE EXCEPTION 'exempt is required'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user AND NOT u.is_break_glass AND u.deleted_at IS NULL) THEN RAISE EXCEPTION 'user not found'; END IF;
  -- an admin or a delegate (or someone who was one) is a System Admin's business only
  PERFORM public.idm_assert_user_change_allowed(p_user);

  SELECT * INTO o FROM public.user_mfa_exemptions WHERE user_id = p_user FOR UPDATE;
  IF FOUND THEN was := o.revoked_at IS NULL AND (o.until IS NULL OR o.until > now()); END IF;
  bef := CASE WHEN was THEN jsonb_build_object('exempt', true, 'until', o.until, 'granted_by', o.granted_by) ELSE jsonb_build_object('exempt', false) END;

  IF p_exempt THEN
    IF p_until IS NOT NULL AND p_until <= now() THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/until', 'code', 'must_be_future',
        'message', 'The end date must be in the future (or empty: until revoked).'))));
    END IF;
    INSERT INTO public.user_mfa_exemptions (user_id, until, reason, granted_by, granted_at) VALUES (p_user, p_until, rs, a, now())
      ON CONFLICT (user_id) DO UPDATE SET until = EXCLUDED.until, reason = EXCLUDED.reason, granted_by = EXCLUDED.granted_by, granted_at = EXCLUDED.granted_at,
        revoked_at = NULL, revoked_by = NULL, revoke_reason = NULL;
    act := CASE WHEN was THEN 'mfa_exemption_changed' ELSE 'mfa_exemption_granted' END;
    aft := jsonb_build_object('exempt', true, 'until', p_until, 'granted_by', a);
    nid := gen_random_uuid();
    nid := public.notify_one(p_user, 'mfa_exemption', 'You are exempt from the Sham PMIS MFA requirement', CASE WHEN p_until IS NULL THEN 'An administrator exempted your account from the Sham PMIS MFA requirement until it is revoked.'
           ELSE 'An administrator exempted your account from the Sham PMIS MFA requirement until ' || to_char(p_until AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC.' END
        || ' MFA required by Microsoft 365 is not changed.', '/profile', NULL, NULL, NULL);
  ELSE
    IF NOT was THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This user is not exempt from MFA, so there is nothing to revoke.')); END IF;
    UPDATE public.user_mfa_exemptions SET revoked_at = now(), revoked_by = a, revoke_reason = rs WHERE user_id = p_user;
    act := 'mfa_exemption_revoked';
    aft := jsonb_build_object('exempt', false);
    nid := gen_random_uuid();
    nid := public.notify_one(p_user, 'mfa_exemption', 'Your MFA exemption was revoked', 'An administrator revoked the exemption of your account from the Sham PMIS MFA requirement. Sign-in and step-up follow the normal MFA rule again.', '/profile', NULL, NULL, NULL);
  END IF;
  UPDATE public.users SET updated_at = now() WHERE id = p_user;
  PERFORM public.log_audit_write(act, 'user', p_user::text, bef, aft, rs, NULL, NULL, public.idm_on_behalf(), true);
  r_action := act; r_notification := nid; RETURN NEXT;
END $$;
