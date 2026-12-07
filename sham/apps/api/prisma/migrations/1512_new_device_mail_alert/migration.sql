-- 1512: when the new-device code mail cannot be queued, the sign-in still goes through (0292, unchanged), and now an audit row is written and every active
-- System Admin gets an in-app notice. Additive: one new function, no table, no setting, no permission and no default changes.
--
-- auth_device_mail_alert(p_user) runs inside the sign-in transaction, whose signed context names the signing-in user (as me_notify_admins of 0143 does), so a
-- caller can only report on itself. It writes one audit_log row (new_device_mail_failed) and one in-app notice per active System Admin. The notice reuses the
-- existing kind assignment_request (as 0873 does), so no notification kind is added. A System Admin who already has an unread notice for the same account
-- from the last hour gets no second one. Returns the number of System Admins notified.
CREATE OR REPLACE FUNCTION auth_device_mail_alert(p_user uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE u public.users%ROWTYPE; adm uuid; n int := 0; who text;
BEGIN
  IF p_user IS NULL OR public.app_ctx_user() IS DISTINCT FROM p_user THEN
    RAISE EXCEPTION 'no signed-in user' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO u FROM public.users WHERE id = p_user;
  IF NOT FOUND OR u.deleted_at IS NOT NULL THEN RETURN 0; END IF;
  who := u.display_name || coalesce(' (' || btrim(u.employee_id) || ')', '');
  FOR adm IN SELECT DISTINCT x.id FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
             JOIN public.users x ON x.id = gm.user_id AND x.status = 'active' AND x.deleted_at IS NULL ORDER BY x.id LOOP
    IF NOT EXISTS (SELECT 1 FROM public.notifications o WHERE o.user_id = adm AND o.kind = 'assignment_request' AND o.link = '/admin/users/' || p_user::text
                   AND o.read_at IS NULL AND o.created_at > now() - interval '1 hour') THEN
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
      VALUES (adm, 'in_app', 'assignment_request', 'New-device code not sent',
        left(who || ' signed in from a new browser, but the sign-in code could not be mailed. The sign-in was allowed. Check the mail server.', 2000), '/admin/users/' || p_user::text);
      n := n + 1;
    END IF;
  END LOOP;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, actor_id)
  VALUES ('new_device_mail_failed', 'user', p_user::text, jsonb_build_object('admins_notified', n, 'sign_in_allowed', true), p_user);
  RETURN n;
END $$;

DO $$
BEGIN
  ALTER FUNCTION auth_device_mail_alert(uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION auth_device_mail_alert(uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION auth_device_mail_alert(uuid) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION auth_device_mail_alert(uuid) TO pmis_app;
  END IF;
END $$;
