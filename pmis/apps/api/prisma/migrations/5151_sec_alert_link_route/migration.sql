-- 5151_sec_alert_link_route (N1): the security alert link points at the Alerts screen of the System Log, /admin/logs/alerts. Additive. No right, role, grant or table access change.
-- Mirror: db/sql/5151_sec_alert_link_route.sql (kept identical to prisma/migrations/5151_sec_alert_link_route/migration.sql).
--
-- WHY A NEW MIGRATION. Main commit 2db425cd (LNK-4) edited the already applied migrations 0045_logs_core and 0055_p9_logs_mail in place to change the link, which
-- changes their checksums and never reaches a database that applied them. Those edits are reverted to their original text in the same change; this migration is the
-- one way the new route reaches an existing database. A fresh database replays the originals (route /admin/security-alerts) and then this migration.
--
-- WHAT CHANGES. Only sec_alert_raise_at (the function of 0055 that holds both strings; sec_alert_raise only wraps it): the in-app notification link and the link in
-- the alert mail go from /admin/security-alerts?id= to /admin/logs/alerts?id=. Every other line of the function is the text of 0055. Owner, REVOKE FROM PUBLIC and the
-- grant to pmis_definer are stated again exactly as 0055 sets them (idempotent, no new grant). Alerts already raised keep the link they were sent with.

CREATE OR REPLACE FUNCTION sec_alert_raise_at(p_rule text, p_severity text, p_title text, p_detail jsonb, p_dedup text, p_user uuid, p_ip text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE aid uuid; u uuid; minsev text; t_at timestamptz; ttl text := regexp_replace(left(coalesce(p_title, p_rule), 300), '[\r\n]+', ' ', 'g');
BEGIN
  INSERT INTO public.security_alerts (rule, severity, title, detail, dedup_key, user_id, ip)
  VALUES (p_rule, p_severity, ttl, p_detail, p_dedup, p_user, p_ip)
  ON CONFLICT (dedup_key) DO NOTHING RETURNING id, created_at INTO aid, t_at;
  IF aid IS NULL THEN RETURN false; END IF;
  FOR u IN SELECT DISTINCT gm.user_id FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
           JOIN public.users x ON x.id = gm.user_id AND x.status = 'active' LOOP
    INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
    VALUES (u, 'in_app', 'security_alert', ttl, p_rule, '/admin/logs/alerts?id=' || aid::text, 'admin.security_log');
  END LOOP;
  minsev := public.log_setting('security_alerts', '{}'::jsonb) ->> 'email_min_severity';
  IF public.log_severity_rank(minsev) IS NULL THEN minsev := 'low'; END IF;
  IF public.log_severity_rank(p_severity) >= public.log_severity_rank(minsev) THEN
    BEGIN
      PERFORM public.mail_to_system_admins('security_alert', left('[PMIS] ' || upper(p_severity) || ' security alert: ' || ttl, 200),
        'A security alert was raised in GSDN Workspace.' || E'\n' || 'تنبيه أمني في نظام GSDN Workspace.' || E'\n\n'
        || 'Severity: ' || p_severity || E'\n' || 'Rule: ' || p_rule || E'\n' || 'Alert: ' || ttl || E'\n' || 'Raised at: ' || public.log_ts_text(t_at) || ' (UTC)' || E'\n\n'
        || 'Open the alert: {{app_url}}/admin/logs/alerts?id=' || aid::text || E'\n\n'
        || 'This mail holds no log details. Sign in to GSDN Workspace to see them and to acknowledge the alert.',
        'security_alert:' || aid::text,
        jsonb_build_object('alert_id', aid, 'rule', p_rule, 'severity', p_severity, 'mandatory', p_rule IN ('retention_reduced', 'audit_integrity_failure', 'break_glass_used')));
    EXCEPTION WHEN others THEN
      PERFORM public.log_system_write('error', 'mail', 'security alert mail not queued', jsonb_build_object('alert_id', aid, 'error', left(SQLERRM, 200)), NULL, NULL);
    END;
  END IF;
  RETURN true;
END $$;

ALTER FUNCTION sec_alert_raise_at(text, text, text, jsonb, text, uuid, text) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION sec_alert_raise_at(text, text, text, jsonb, text, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sec_alert_raise_at(text, text, text, jsonb, text, uuid, text) TO pmis_definer;
