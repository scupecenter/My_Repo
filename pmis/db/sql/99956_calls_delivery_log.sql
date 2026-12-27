-- 99956_calls_delivery_log (#4267, item 27): call-invitation delivery for Connect calls (8064/99953).
-- Mirror: db/sql/99956_calls_delivery_log.sql (kept byte-identical).
-- 99956 verified free on main, in the reservations registry and in this tree; sorts after 99955 and
-- before 99957, the 9997 RLS sweep and the 9998 definer patch.
--
-- Starting a call enqueues one delivery row per other participant (dedupe_key UNIQUE, so a replay or a
-- second start of the live call creates nothing twice). The signed calls_delivery job drains due rows
-- into the central notifications unit (in_app, kind call_incoming, IDs-only payload: type, call_id,
-- route_id -- never a title, a room name, a token or the server secret), which is what wakes web and
-- the Connect Mobile push sender. A failed row retries with backoff and dead-letters after 5 attempts;
-- a row whose call ended (or calls were switched off) expires instead of ringing late. The log is
-- read by admin.settings through calls_delivery_log; the table is definer-only with FORCE RLS.

CREATE TABLE public.connect_call_deliveries (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id         uuid NOT NULL REFERENCES public.connect_calls (id),
  recipient_id    uuid NOT NULL REFERENCES public.users (id),
  channel         text NOT NULL DEFAULT 'in_app' CHECK (channel IN ('in_app')),
  dedupe_key      text NOT NULL UNIQUE CHECK (char_length(dedupe_key) BETWEEN 1 AND 200),
  payload         jsonb NOT NULL CHECK (
                    jsonb_typeof(payload) = 'object'
                    AND payload - 'type' - 'call_id' - 'route_id' = '{}'::jsonb
                    AND NOT (payload ?| ARRAY['secret', 'token', 'api_key', 'room', 'title', 'body'])),
  status          text NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'sent', 'retry', 'dead_letter', 'expired')),
  attempts        integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error      text CHECK (last_error IS NULL OR char_length(last_error) <= 500),
  notification_id uuid REFERENCES public.notifications (id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  sent_at         timestamptz
);
CREATE INDEX connect_call_deliveries_call_idx ON public.connect_call_deliveries (call_id);
CREATE INDEX connect_call_deliveries_recipient_idx ON public.connect_call_deliveries (recipient_id);
CREATE INDEX connect_call_deliveries_due_idx ON public.connect_call_deliveries (next_attempt_at)
  WHERE status IN ('pending', 'retry');

ALTER TABLE public.connect_call_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.connect_call_deliveries FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.connect_call_deliveries FOR SELECT USING (public.app_is_seeding());
CREATE POLICY rls_seed_write ON public.connect_call_deliveries FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());

-- Enqueue one IDs-only invitation per other participant of the call's conversation. Idempotent on the
-- dedupe key; returns how many rows were newly queued.
CREATE OR REPLACE FUNCTION public.call_delivery_enqueue(p_call uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.connect_calls%ROWTYPE; n integer;
BEGIN
  SELECT * INTO c FROM public.connect_calls WHERE id = p_call;
  IF c.id IS NULL THEN RETURN 0; END IF;
  WITH recipients AS (
    SELECT mp.user_id AS uid
      FROM public.message_participants mp
     WHERE c.kind IN ('direct', 'channel') AND mp.thread_id = c.ref_id AND mp.left_at IS NULL
    UNION
    SELECT m.created_by FROM public.connect_meetings m WHERE c.kind = 'meeting' AND m.id = c.ref_id
    UNION
    SELECT mp.user_id FROM public.connect_meeting_participants mp
     WHERE c.kind = 'meeting' AND mp.meeting_id = c.ref_id
  ), queued AS (
    INSERT INTO public.connect_call_deliveries (call_id, recipient_id, dedupe_key, payload)
    SELECT c.id, r.uid,
           'call_incoming:' || c.id::text || ':' || r.uid::text || ':in_app',
           jsonb_build_object('type', 'call_incoming', 'call_id', c.id::text,
                              'route_id', 'connect/calls/' || c.id::text)
      FROM recipients r
      JOIN public.users u ON u.id = r.uid AND u.deleted_at IS NULL AND u.purged_at IS NULL AND u.status = 'active'
     WHERE r.uid <> c.started_by
    ON CONFLICT (dedupe_key) DO NOTHING
    RETURNING id
  )
  SELECT count(*)::int INTO n FROM queued;
  RETURN n;
END $$;

-- The drain, for the signed calls_delivery job only. Each due row is delivered in its own
-- subtransaction: success writes the central notification and marks sent; failure records the error,
-- backs off (30 s doubling, capped at 8 min) and dead-letters on the 5th attempt. Rows of an ended
-- call, or while calls.features is off, expire -- a late ring is worse than none.
CREATE OR REPLACE FUNCTION public.call_delivery_drain(p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d public.connect_call_deliveries%ROWTYPE; v_nid uuid; v_live boolean; v_on boolean;
        v_sent int := 0; v_retry int := 0; v_dead int := 0; v_expired int := 0;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'calls_delivery' THEN
    RAISE EXCEPTION 'call_delivery_drain: the signed calls_delivery job context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  v_on := coalesce((SELECT (s.value ->> 'enabled')::boolean FROM public.settings s WHERE s.key = 'calls.features'), false);
  FOR d IN
    SELECT * FROM public.connect_call_deliveries
     WHERE status IN ('pending', 'retry') AND next_attempt_at <= now()
     ORDER BY next_attempt_at, created_at
     LIMIT greatest(1, least(coalesce(p_limit, 50), 200))
     FOR UPDATE SKIP LOCKED
  LOOP
    BEGIN
      SELECT (ended_at IS NULL) INTO v_live FROM public.connect_calls WHERE id = d.call_id;
      IF NOT v_on OR NOT coalesce(v_live, false) THEN
        UPDATE public.connect_call_deliveries
           SET status = 'expired', attempts = attempts + 1, updated_at = now(),
               last_error = CASE WHEN v_on THEN 'the call ended before delivery' ELSE 'calls are off' END
         WHERE id = d.id;
        v_expired := v_expired + 1;
      ELSE
        INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
        VALUES (d.recipient_id, 'in_app', 'call_incoming', 'Incoming call', NULL,
                '/connect/calls/' || d.call_id::text)
        RETURNING id INTO v_nid;
        UPDATE public.connect_call_deliveries
           SET status = 'sent', attempts = attempts + 1, notification_id = v_nid,
               sent_at = now(), updated_at = now(), last_error = NULL
         WHERE id = d.id;
        v_sent := v_sent + 1;
      END IF;
    EXCEPTION WHEN others THEN
      UPDATE public.connect_call_deliveries
         SET attempts = attempts + 1,
             status = CASE WHEN attempts + 1 >= 5 THEN 'dead_letter' ELSE 'retry' END,
             next_attempt_at = now() + make_interval(secs => least(480, 30 * (2 ^ least(attempts, 4)))),
             last_error = left(SQLERRM, 500), updated_at = now()
       WHERE id = d.id;
      IF d.attempts + 1 >= 5 THEN v_dead := v_dead + 1; ELSE v_retry := v_retry + 1; END IF;
    END;
  END LOOP;
  RETURN jsonb_build_object('sent', v_sent, 'retry', v_retry, 'dead_letter', v_dead, 'expired', v_expired);
END $$;

-- The delivery log for the settings screen: counts by status plus the newest rows, IDs only.
CREATE OR REPLACE FUNCTION public.calls_delivery_log(p_limit integer DEFAULT 50, p_cursor text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
          AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions delegate of admin.settings reads the call delivery log.'));
  END IF;
  RETURN (
    WITH page AS (
      SELECT d.*, row_number() OVER (ORDER BY d.created_at DESC, d.id DESC) AS rn
        FROM public.connect_call_deliveries d
       WHERE p_cursor IS NULL OR (d.created_at, d.id) < (split_part(p_cursor, '|', 1)::timestamptz, split_part(p_cursor, '|', 2)::uuid)
       ORDER BY d.created_at DESC, d.id DESC
       LIMIT greatest(1, least(coalesce(p_limit, 50), 200)) + 1
    )
    SELECT jsonb_build_object(
      'counts', coalesce((SELECT jsonb_object_agg(status, n) FROM (
          SELECT status, count(*)::int AS n FROM public.connect_call_deliveries GROUP BY status) s), '{}'::jsonb),
      'rows', coalesce((SELECT jsonb_agg(row ORDER BY created_at DESC, id DESC) FROM (
          SELECT jsonb_build_object(
                   'id', d.id, 'call_id', d.call_id,
                   'recipient', coalesce(public.wfe_user_ref(d.recipient_id), 'null'::jsonb),
                   'channel', d.channel, 'status', d.status, 'attempts', d.attempts,
                   'payload', d.payload, 'last_error', d.last_error,
                   'next_attempt_at', d.next_attempt_at, 'created_at', d.created_at, 'sent_at', d.sent_at) AS row,
                 d.created_at, d.id
            FROM page d WHERE d.rn <= greatest(1, least(coalesce(p_limit, 50), 200))) r), '[]'::jsonb),
      'next_cursor', CASE WHEN EXISTS (SELECT 1 FROM page WHERE rn > greatest(1, least(coalesce(p_limit, 50), 200)))
        THEN (SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '|' || id::text
                FROM page WHERE rn = greatest(1, least(coalesce(p_limit, 50), 200)))
        ELSE NULL END)
  );
END $$;

-- call_start (99953 body) plus the invitation enqueue on a newly started call.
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
  PERFORM public.call_delivery_enqueue(nid);
  PERFORM public.log_audit_write('call_start', 'connect_call', nid::text, NULL,
    jsonb_build_object('kind', p_kind, 'ref_id', p_ref), NULL);
  RETURN nid;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.connect_call_deliveries TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['call_delivery_enqueue(uuid)', 'call_delivery_drain(integer)',
    'calls_delivery_log(integer,text)', 'call_start(text,uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
  END LOOP;
END $$;

-- Data reset plan: the delivery log is KEEP with its call ledger siblings (8064 pattern).
DO $$
DECLARE def text; anchor text := $q$'connect_calls', 'connect_calls_config',$q$; n int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('connect_call_deliveries' IN def) = 0 THEN
    n := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF n <> 1 THEN RAISE EXCEPTION 'data_reset_plan: calls anchor found % times, expected exactly 1', n; END IF;
    def := replace(def, anchor, $q$'connect_calls', 'connect_calls_config', 'connect_call_deliveries',$q$);
    EXECUTE def;
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.connect_call_deliveries TO pmis_reset_owner;
  END IF;
END $$;
