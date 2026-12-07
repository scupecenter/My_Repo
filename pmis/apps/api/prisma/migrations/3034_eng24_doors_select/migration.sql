-- ENG-24 W4 (2/3): first batch of SELECT/loop doors route through the unified engine.
-- INSERT SELECT over a recipient set becomes notify_emit over array_agg of the same query. Anchors fail loudly.

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
    SELECT DISTINCT gm.user_id, 'in_app'::"NotifyChannel", 'system', 'An email could not be delivered', 'See Mail delivery in the System Log screens.', '/admin/mail', 'admin.system_log'
    FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
    JOIN public.users x ON x.id = gm.user_id AND x.status = 'active';$E24$; repl text := $E24$PERFORM public.notify_emit((SELECT array_agg(DISTINCT gm.user_id) FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
    JOIN public.users x ON x.id = gm.user_id AND x.status = 'active'), 'system', 'An email could not be delivered', 'See Mail delivery in the System Log screens.', '/admin/mail', NULL, NULL, 'admin.system_log');$E24$;
BEGIN
  def := pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'mail_mark' ORDER BY length(pg_get_functiondef(p.oid)) DESC LIMIT 1));
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3034: function mail_mark not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$PERFORM public.notify_emit((SELECT array_agg(DISTINCT gm.user_id) FROM$E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3034: anchor not found in mail_mark';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3034: anchor not unique in mail_mark';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
      VALUES (u, 'in_app', 'security_alert', 'Notification policy: a protected setting changed',
              'Changed by ' || coalesce(who, 'a System Admin') || '. Reason: ' || left(btrim(p_reason), 500), '/admin/settings/alerts');$E24$; repl text := $E24$PERFORM public.notify_emit(ARRAY[u], 'security_alert', 'Notification policy: a protected setting changed',
              'Changed by ' || coalesce(who, 'a System Admin') || '. Reason: ' || left(btrim(p_reason), 500), '/admin/settings/alerts', NULL, NULL, NULL);$E24$;
BEGIN
  def := pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'admin_set_notification_policy' ORDER BY length(pg_get_functiondef(p.oid)) DESC LIMIT 1));
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3034: function admin_set_notification_policy not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$PERFORM public.notify_emit(ARRAY[u], 'security_alert', 'Notification p$E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3034: anchor not found in admin_set_notification_policy';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3034: anchor not unique in admin_set_notification_policy';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
      VALUES (u, 'in_app', 'team_safety_cert', CASE WHEN nth > 1 THEN 'Reminder: ' ELSE '' END || CASE stage WHEN 'expired' THEN 'A team safety certificate has expired' ELSE 'A team safety certificate expires soon' END,
              t.name || ' (' || t.pname || '): the safety certificate ' || CASE stage WHEN 'expired' THEN 'expired on ' ELSE 'expires on ' END || t.exp::text
              || '. Information only: orders and assignments are not blocked (D145b).'
              || CASE WHEN nth > 1 THEN ' Weekly reminder ' || (nth - 1)::text || ': it repeats until the expiry date is renewed (Q330).' ELSE '' END, lnk);$E24$; repl text := $E24$PERFORM public.notify_emit(ARRAY[u], 'team_safety_cert', CASE WHEN nth > 1 THEN 'Reminder: ' ELSE '' END || CASE stage WHEN 'expired' THEN 'A team safety certificate has expired' ELSE 'A team safety certificate expires soon' END,
              t.name || ' (' || t.pname || '): the safety certificate ' || CASE stage WHEN 'expired' THEN 'expired on ' ELSE 'expires on ' END || t.exp::text
              || '. Information only: orders and assignments are not blocked (D145b).'
              || CASE WHEN nth > 1 THEN ' Weekly reminder ' || (nth - 1)::text || ': it repeats until the expiry date is renewed (Q330).' ELSE '' END, lnk, NULL, NULL, NULL);$E24$;
BEGIN
  def := pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'contractors_daily_alerts' ORDER BY length(pg_get_functiondef(p.oid)) DESC LIMIT 1));
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3034: function contractors_daily_alerts not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$PERFORM public.notify_emit(ARRAY[u], 'team_safety_cert', CASE WHEN nth$E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3034: anchor not found in contractors_daily_alerts';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3034: anchor not unique in contractors_daily_alerts';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
        VALUES (u, 'in_app', 'order_team_mismatch', 'A running order no longer matches its team or contract',
                coalesce((SELECT s.site_code FROM public.sites s WHERE s.id = o.site_id), '?') || ' / ' || coalesce(o.scope, '?') || ': ' || (pr ->> 'message')
                || ' See Reports, team / scope mismatch.', '/registers/procurement/records/' || o.record_id::text);$E24$; repl text := $E24$PERFORM public.notify_emit(ARRAY[u], 'order_team_mismatch', 'A running order no longer matches its team or contract',
                coalesce((SELECT s.site_code FROM public.sites s WHERE s.id = o.site_id), '?') || ' / ' || coalesce(o.scope, '?') || ': ' || (pr ->> 'message')
                || ' See Reports, team / scope mismatch.', '/registers/procurement/records/' || o.record_id::text, NULL, NULL, NULL);$E24$;
BEGIN
  def := pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'contractors_daily_alerts' ORDER BY length(pg_get_functiondef(p.oid)) DESC LIMIT 1));
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3034: function contractors_daily_alerts not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$PERFORM public.notify_emit(ARRAY[u], 'order_team_mismatch', 'A running$E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3034: anchor not found in contractors_daily_alerts';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3034: anchor not unique in contractors_daily_alerts';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;
