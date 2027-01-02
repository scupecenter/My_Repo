-- 202701021404_calls_delivery_log (#4267, item 27): call-invitation delivery for Connect calls (8064/99953).
-- Mirror: apps/api/prisma/migrations/202701021404_calls_delivery_log/migration.sql (kept byte-identical).
-- 99956 verified free on main, in the reservations registry and in this tree; sorts after 99955 and
-- before 99957, the 9997 RLS sweep and the 9998 definer patch.
--
-- There is no parallel delivery queue and no second table: starting a call
-- delivers one IDs-only invitation per other participant straight into the
-- central notifications unit (in_app, kind call_incoming, link
-- /connect/calls/<id> -- never a title with a name, a room name, a token or
-- the server secret), which is what wakes web and the Connect Mobile push
-- sender, and records the same fact once on the one automation_event_outbox
-- (dedupe key per call+recipient). Delivery is idempotent: a replay or a
-- second start of the live call creates no second notification. The log the
-- settings screen reads (calls_delivery_log) is those notification rows.

-- Deliver one IDs-only invitation per other participant of the call's
-- conversation, now, in the caller's transaction. Only the one who started
-- the call may deliver its invitations (call_start is the caller); returns
-- how many invitations were newly delivered.
CREATE OR REPLACE FUNCTION public.call_invite_deliver(p_call uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.connect_calls%ROWTYPE; r record; n integer := 0;
BEGIN
  SELECT * INTO c FROM public.connect_calls WHERE id = p_call;
  IF c.id IS NULL THEN RETURN 0; END IF;
  IF public.app_actor() IS DISTINCT FROM c.started_by THEN
    RAISE EXCEPTION 'call_invite_deliver: only the one who started the call delivers its invitations'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  FOR r IN
    WITH recipients AS (
      SELECT mp.user_id AS uid
        FROM public.message_participants mp
       WHERE c.kind IN ('direct', 'channel') AND mp.thread_id = c.ref_id AND mp.left_at IS NULL
      UNION
      SELECT m.created_by FROM public.connect_meetings m WHERE c.kind = 'meeting' AND m.id = c.ref_id
      UNION
      SELECT mp.user_id FROM public.connect_meeting_participants mp
       WHERE c.kind = 'meeting' AND mp.meeting_id = c.ref_id
    )
    SELECT rec.uid FROM recipients rec
      JOIN public.users u ON u.id = rec.uid AND u.deleted_at IS NULL AND u.purged_at IS NULL AND u.status = 'active'
     WHERE rec.uid <> c.started_by
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM public.notifications nt
       WHERE nt.user_id = r.uid AND nt.kind = 'call_incoming'
         AND nt.link = '/connect/calls/' || c.id::text
    ) THEN
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
      VALUES (r.uid, 'in_app', 'call_incoming', 'Incoming call', NULL,
              '/connect/calls/' || c.id::text);
      n := n + 1;
    END IF;
    IF to_regclass('public.automation_event_outbox') IS NOT NULL THEN
      INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
      VALUES ('call-incoming:' || c.id::text || ':' || r.uid::text,
              'connect_calls', 'call_incoming',
              jsonb_build_object('type', 'call_incoming', 'call_id', c.id::text,
                                 'recipient_id', r.uid::text,
                                 'route_id', 'connect/calls/' || c.id::text,
                                 'can_execute', false),
              'connect_calls:call-incoming:' || c.id::text || ':' || r.uid::text)
      ON CONFLICT (dedupe_key) DO NOTHING;
    END IF;
  END LOOP;
  RETURN n;
END $$;

-- The delivery log for the settings screen: the delivered invitation rows
-- (central notifications, kind call_incoming), counts plus the newest rows,
-- IDs only. There is no pending/retry state: delivery happened at start.
CREATE OR REPLACE FUNCTION public.calls_delivery_log(p_limit integer DEFAULT 50, p_cursor text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
          AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions delegate of admin.settings reads the call delivery log.'));
  END IF;
  RETURN (
    WITH invites AS (
      SELECT nt.id, nt.user_id, nt.channel, nt.created_at,
             substring(nt.link FROM '^/connect/calls/([0-9a-fA-F-]{36})$')::uuid AS call_id
        FROM public.notifications nt
       WHERE nt.kind = 'call_incoming'
         AND nt.link ~ '^/connect/calls/[0-9a-fA-F-]{36}$'
    ), page AS (
      SELECT i.*, row_number() OVER (ORDER BY i.created_at DESC, i.id DESC) AS rn
        FROM invites i
       WHERE p_cursor IS NULL OR (i.created_at, i.id) < (split_part(p_cursor, '|', 1)::timestamptz, split_part(p_cursor, '|', 2)::uuid)
       ORDER BY i.created_at DESC, i.id DESC
       LIMIT greatest(1, coalesce(p_limit, 50)) + 1
    )
    SELECT jsonb_build_object(
      'counts', jsonb_build_object('sent', (SELECT count(*)::int FROM invites)),
      'rows', coalesce((SELECT jsonb_agg(row ORDER BY created_at DESC, id DESC) FROM (
          SELECT jsonb_build_object(
                   'id', d.id, 'call_id', d.call_id,
                   'recipient', coalesce(public.wfe_user_ref(d.user_id), 'null'::jsonb),
                   'channel', d.channel, 'status', 'sent', 'attempts', 1,
                   'payload', jsonb_build_object('type', 'call_incoming', 'call_id', d.call_id::text,
                                                 'route_id', 'connect/calls/' || d.call_id::text),
                   'last_error', NULL,
                   'next_attempt_at', NULL, 'created_at', d.created_at, 'sent_at', d.created_at) AS row,
                 d.created_at, d.id
            FROM page d WHERE d.rn <= greatest(1, coalesce(p_limit, 50))) r), '[]'::jsonb),
      'next_cursor', CASE WHEN EXISTS (SELECT 1 FROM page WHERE rn > greatest(1, coalesce(p_limit, 50)))
        THEN (SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '|' || id::text
                FROM page WHERE rn = greatest(1, coalesce(p_limit, 50)))
        ELSE NULL END)
  );
END $$;

-- call_start (99953 body) plus the invitation delivery on a newly started call.
CREATE OR REPLACE FUNCTION public.call_start(p_kind text, p_ref uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb; live uuid; nid uuid; cfg public.connect_calls_config%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  f := public.calls_features();
  IF NOT coalesce((f ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Calls are off.'));
  END IF;
  IF p_kind NOT IN ('direct', 'channel', 'meeting') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'kind is direct, channel or meeting.'));
  END IF;
  IF NOT coalesce((f ->> CASE p_kind WHEN 'direct' THEN 'direct' WHEN 'channel' THEN 'channels' ELSE 'meetings' END)::boolean, false) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Calls are off for this conversation kind.'));
  END IF;
  IF NOT public.call_is_visible(p_kind, p_ref) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such conversation.'));
  END IF;
  SELECT * INTO cfg FROM public.connect_calls_config WHERE id = 1;
  IF cfg.mode <> 'embedded' AND (cfg.url = '' OR cfg.api_key = '' OR cfg.secret_enc IS NULL) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The call server is not configured yet (Settings > Connect > Calls).'));
  END IF;
  SELECT c.id INTO live FROM public.connect_calls c WHERE c.kind = p_kind AND c.ref_id = p_ref AND c.ended_at IS NULL;
  IF live IS NOT NULL THEN RETURN live; END IF;
  INSERT INTO public.connect_calls (kind, ref_id, room, started_by)
  VALUES (p_kind, p_ref, 'call_' || replace(gen_random_uuid()::text, '-', ''), public.app_actor())
  RETURNING id INTO nid;
  PERFORM public.call_invite_deliver(nid);
  PERFORM public.log_audit_write('call_start', 'connect_call', nid::text, NULL,
    jsonb_build_object('kind', p_kind, 'ref_id', p_ref), NULL);
  RETURN nid;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['call_invite_deliver(uuid)',
    'calls_delivery_log(integer,text)', 'call_start(text,uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
  END LOOP;
END $$;
