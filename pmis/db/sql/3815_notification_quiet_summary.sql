-- 3815_notification_quiet_summary (was 1009; FINAL-T5 (c), contract 0.15.1011): the quiet-time summary and the channel digest. Spec: docs/plans/specs/final-t5-digest-quiet-hours-escalation.md (#1478).
-- Mirror: db/sql/1983_notification_quiet_summary.sql (kept byte-identical). Needs the channel path of 3813 and 3814 (N-063; were 1005 and 1006).
--
-- SETTING. `notifications.quiet_summary` is {"version": 0, "quiet_summary": false, "channel_digest": false}: both off by default, one guarded door (System Admin, reason, If-Match, audited).
-- QUIET-TIME SUMMARY. Quiet time (0583: snooze or do-not-disturb) already holds a person's channel deliveries (1005: held_since). When quiet time has ended and a person has 2 or more held
--   notices to their own number (1006), the hourly tick merges them: those deliveries are marked blocked (never sent one by one), and ONE in-app notice (kind quiet_summary, the count by type,
--   link to the bell) is written, which also goes to the person's own channels through the same checks as the other recipient deliveries (channel on, to_recipient on, a valid number, no opt-out,
--   quiet time again). Mandatory kinds are never held, so never merged. The original notices stay readable in the bell. Shared destinations are not touched (a held delivery with a destination stays).
-- CHANNEL DIGEST. With channel_digest on, the daily and weekly digest notices (0714, 0166) of the last 36 hours also go to the person's own channels, once, by the same checks.
-- The summary also covers a person with no channel: the bell notices that arrived in their quiet time (2 or more, mandatory kinds never counted, originals unchanged).
-- Both are skipped while the notification policy is off. Nothing here changes a record, a permission or a grant; no mail.

INSERT INTO settings (key, value, description, updated_at)
VALUES ('notifications.quiet_summary', '{"version": 0, "quiet_summary": false, "channel_digest": false}'::jsonb,
        'FINAL-T5 (c): the quiet-time summary of held channel deliveries and the channel copy of the digests. Both off by default.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION notif_quiet_summary_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT value INTO v FROM public.settings WHERE key = 'notifications.quiet_summary';
  RETURN jsonb_build_object('version', coalesce((v ->> 'version')::integer, 0),
    'quiet_summary', coalesce((v ->> 'quiet_summary')::boolean, false), 'channel_digest', coalesce((v ->> 'channel_digest')::boolean, false));
END $$;

CREATE OR REPLACE FUNCTION notif_quiet_summary_set(p_cfg jsonb, p_version integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE bef jsonb; q boolean; d boolean;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_cfg) <> 'object' THEN RAISE EXCEPTION 'the settings must be an object' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.settings (key, value, description, updated_at) VALUES ('notifications.quiet_summary', '{"version": 0, "quiet_summary": false, "channel_digest": false}'::jsonb, 'FINAL-T5 (c)', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'notifications.quiet_summary' FOR UPDATE;
  bef := public.notif_quiet_summary_get();
  IF p_version IS NOT NULL AND p_version <> (bef ->> 'version')::integer THEN RAISE EXCEPTION 'precondition_failed' USING ERRCODE = '40001'; END IF;
  q := CASE WHEN jsonb_typeof(p_cfg -> 'quiet_summary') = 'boolean' THEN (p_cfg ->> 'quiet_summary')::boolean ELSE (bef ->> 'quiet_summary')::boolean END;
  d := CASE WHEN jsonb_typeof(p_cfg -> 'channel_digest') = 'boolean' THEN (p_cfg ->> 'channel_digest')::boolean ELSE (bef ->> 'channel_digest')::boolean END;
  UPDATE public.settings SET value = jsonb_build_object('version', (bef ->> 'version')::integer + 1, 'quiet_summary', q, 'channel_digest', d), updated_at = now() WHERE key = 'notifications.quiet_summary';
  PERFORM public.log_audit_write('notification_quiet_summary_update', 'setting', 'notifications.quiet_summary', bef, public.notif_quiet_summary_get(), p_reason);
  RETURN public.notif_quiet_summary_get();
END $$;

-- One delivery per own channel for a notice of a person (the checks of outbound_on_notification_recipient, 1006, without the kind list). Nothing when the master switch is off.
CREATE OR REPLACE FUNCTION notif_enqueue_own_channels(p_notification uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nt record; ch text; pl jsonb; optout text[]; c integer; n integer := 0;
BEGIN
  IF NOT public.outbound_enabled_now() THEN RETURN 0; END IF;
  SELECT * INTO nt FROM public.notifications WHERE id = p_notification;
  IF nt.id IS NULL OR public.outbound_user_number(nt.user_id) IS NULL THEN RETURN 0; END IF;
  SELECT x.channel_optout INTO optout FROM public.notification_user_prefs x WHERE x.user_id = nt.user_id;
  pl := jsonb_build_object('event', nt.kind, 'title', left(nt.title, 300), 'notification_id', nt.id, 'task_id', nt.task_id, 'link', nt.link, 'at', nt.created_at);
  FOR ch IN SELECT c0.channel FROM public.outbound_channels c0 WHERE c0.enabled AND c0.to_recipient AND c0.channel IN ('whatsapp', 'sms') LOOP
    IF optout IS NOT NULL AND ch = ANY (optout) THEN CONTINUE; END IF;
    INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload, channel, recipient_id)
    VALUES (NULL, nt.kind, nt.id, pl, ch, nt.user_id) ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS c = ROW_COUNT;
    n := n + c;
  END LOOP;
  RETURN n;
END $$;

-- The hourly step. Returns the number of summaries and channel digests written.
CREATE OR REPLACE FUNCTION notif_quiet_tick(p_now timestamptz DEFAULT now()) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; u record; nid uuid; n integer := 0; v_body text; v_total integer; nt record;
BEGIN
  IF coalesce((public.notif_policy_view(public.notif_policy_raw()) ->> 'enabled')::boolean, false) IS NOT TRUE THEN RETURN 0; END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'notifications.quiet_summary';
  IF cfg IS NULL THEN RETURN 0; END IF;
  IF coalesce((cfg ->> 'quiet_summary')::boolean, false) AND public.outbound_enabled_now() THEN
    FOR u IN
      SELECT l.recipient_id AS user_id, count(DISTINCT l.notification_id)::integer AS held_n
      FROM public.outbound_deliveries l
      JOIN public.users x ON x.id = l.recipient_id AND x.status = 'active' AND x.deleted_at IS NULL AND NOT x.is_break_glass
      WHERE l.status = 'queued' AND l.held_since IS NOT NULL AND l.destination_id IS NULL AND l.channel IS NOT NULL AND l.recipient_id IS NOT NULL
        AND NOT public.notif_kind_mandatory(l.event) AND NOT public.notif_user_quiet(l.recipient_id, p_now)
      GROUP BY l.recipient_id HAVING count(DISTINCT l.notification_id) >= 2
    LOOP
      -- the count by type, over the notices (one per notice, however many channels held it)
      SELECT string_agg(coalesce(cat.label, k.event) || ': ' || k.c::text, ', ' ORDER BY k.c DESC, k.event), sum(k.c)::integer INTO v_body, v_total
      FROM (SELECT l.event, count(DISTINCT l.notification_id) AS c FROM public.outbound_deliveries l
             WHERE l.recipient_id = u.user_id AND l.status = 'queued' AND l.held_since IS NOT NULL AND l.destination_id IS NULL AND l.channel IS NOT NULL
               AND NOT public.notif_kind_mandatory(l.event) GROUP BY l.event) k
      LEFT JOIN LATERAL (SELECT t ->> 'label_en' AS label FROM jsonb_array_elements(public.notif_catalogue()) t WHERE t ->> 'kind' = k.event LIMIT 1) cat ON true;
      UPDATE public.outbound_deliveries l SET status = 'blocked', held_since = NULL, last_error = 'merged into the quiet-time summary'
       WHERE l.recipient_id = u.user_id AND l.status = 'queued' AND l.held_since IS NOT NULL AND l.destination_id IS NULL AND l.channel IS NOT NULL AND NOT public.notif_kind_mandatory(l.event);
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
      VALUES (u.user_id, 'in_app', 'quiet_summary', 'While you were away: ' || v_total::text, v_body || '. Open the bell to read them.', '/notifications', 'sites')
      RETURNING id INTO nid;
      n := n + 1;
      PERFORM public.notif_enqueue_own_channels(nid);
    END LOOP;
  END IF;
  -- Bell notices of a person who has no channel: the same summary for the unread, non-mandatory notices that arrived during the person's own quiet time (snooze or do-not-disturb, checked at
  -- the notice's own time) since their last quiet_summary (else 7 days), 2 or more. A person who got a summary above has the cursor moved to it, so nothing is counted twice.
  IF coalesce((cfg ->> 'quiet_summary')::boolean, false) THEN
    FOR u IN SELECT p.user_id FROM public.notification_user_prefs p JOIN public.users x ON x.id = p.user_id
              WHERE x.status = 'active' AND x.deleted_at IS NULL AND NOT x.is_break_glass ORDER BY p.user_id
    LOOP
      IF public.notif_user_quiet(u.user_id, p_now) THEN CONTINUE; END IF;
      SELECT count(*)::integer, string_agg(coalesce(k.label, k.kind) || ': ' || k.c::text, ', ' ORDER BY k.c DESC, k.kind) INTO v_total, v_body
      FROM (SELECT h.kind, count(*) AS c, (SELECT t ->> 'label_en' FROM jsonb_array_elements(public.notif_catalogue()) t WHERE t ->> 'kind' = h.kind LIMIT 1) AS label
              FROM public.notifications h
             WHERE h.user_id = u.user_id AND h.channel = 'in_app' AND h.read_at IS NULL AND h.kind NOT IN ('quiet_summary', 'escalation_notice') AND NOT public.notif_kind_mandatory(h.kind)
               AND h.created_at > coalesce((SELECT max(q.created_at) FROM public.notifications q WHERE q.user_id = u.user_id AND q.kind = 'quiet_summary'), p_now - interval '7 days')
               AND h.created_at <= p_now AND public.notif_user_quiet(u.user_id, h.created_at)
             GROUP BY h.kind) k;
      IF coalesce(v_total, 0) < 2 THEN CONTINUE; END IF;
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
      VALUES (u.user_id, 'in_app', 'quiet_summary', 'While you were away: ' || v_total::text, v_body || '. Open the bell to read them.', '/notifications', 'sites');
      n := n + 1;
    END LOOP;
  END IF;
  IF coalesce((cfg ->> 'channel_digest')::boolean, false) AND public.outbound_enabled_now() THEN
    FOR nt IN SELECT x.id FROM public.notifications x
               WHERE x.kind IN ('daily_digest', 'weekly_digest') AND x.created_at >= p_now - interval '36 hours'
                 AND NOT EXISTS (SELECT 1 FROM public.outbound_deliveries l WHERE l.notification_id = x.id AND l.destination_id IS NULL)
    LOOP
      n := n + public.notif_enqueue_own_channels(nt.id);
    END LOOP;
  END IF;
  RETURN n;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['notif_quiet_summary_get()', 'notif_quiet_summary_set(jsonb,integer,text)', 'notif_enqueue_own_channels(uuid)', 'notif_quiet_tick(timestamptz)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  GRANT SELECT ON settings, notifications, users, notification_user_prefs, outbound_channels TO pmis_definer;
  GRANT INSERT ON notifications TO pmis_definer;
  GRANT SELECT, INSERT, UPDATE ON outbound_deliveries TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION notif_quiet_summary_get(), notif_quiet_summary_set(jsonb, integer, text) TO pmis_app;
  END IF;
END $$;


-- The in-app quiet summary also reaches the mail path, so 'quiet_summary' joins mail_kind_catalogue() (the settings screen test
-- requires every kind a migration writes to be in the catalogue). Patched in place like 1070 (idempotent, anchor checked:
-- raises when the end of the kind list is not found). Additive; SAFE TO REPEAT.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.mail_kind_catalogue()'::regprocedure);
  IF position('''quiet_summary''' IN def) = 0 THEN
    IF def !~ E'\\n\\s*\\]\\) WITH ORDINALITY' THEN RAISE EXCEPTION 'mail_kind_catalogue: the end of the kind list was not found'; END IF;
    def := regexp_replace(def, E'(\\n\\s*)\\]\\) WITH ORDINALITY', E',\\1  ''quiet_summary''\\1]) WITH ORDINALITY');
    EXECUTE def;
  END IF;
END $$;
