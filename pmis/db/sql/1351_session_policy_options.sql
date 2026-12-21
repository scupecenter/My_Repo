-- 1351: optional concurrent-session cap, browser binding and IP binding (all off by default; ARCH46-31).
-- Existing sessions and existing policy are unchanged until an admin saves options.
DO $$
DECLARE d text;
  anchor text := 'jsonb_build_object(''key'', ''session.idle_hours''';
  entries text := E'jsonb_build_object(''key'', ''session.max_concurrent'', ''group'', ''sessions'', ''unit'', ''entries'', ''default'', 0, ''min'', 0, ''max'', 1000),\n    jsonb_build_object(''key'', ''session.bind_device'', ''group'', ''sessions'', ''unit'', ''entries'', ''default'', 0, ''min'', 0, ''max'', 1),\n    jsonb_build_object(''key'', ''session.bind_ip'', ''group'', ''sessions'', ''unit'', ''entries'', ''default'', 0, ''min'', 0, ''max'', 2),\n    ';
BEGIN
  d := pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure);
  IF position('session.max_concurrent' IN d) > 0 THEN RETURN; END IF;
  IF position(anchor IN d) = 0 THEN RAISE EXCEPTION 'session limits catalogue anchor missing'; END IF;
  EXECUTE replace(d, anchor, entries || anchor);
END $$;

ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS device_bound boolean NOT NULL DEFAULT false;
-- ARCH46-31 IP binding: the mode in force at sign-in (0 off, 1 network /24 or /64, 2 exact address)
-- and the address the session was created from. Existing sessions stay mode 0 (never retro-bound).
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS ip_bound_mode smallint NOT NULL DEFAULT 0
  CHECK (ip_bound_mode BETWEEN 0 AND 2);
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS bound_ip inet;

CREATE OR REPLACE FUNCTION session_policy_on_create() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cap integer; ended record; prev_actor text;
BEGIN
  -- All sign-in methods use this table. Serialize the count and insert per user,
  -- including when limits are off, so concurrent requests cannot overrun a cap.
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.user_id::text, 1351));
  cap := public.ops_limit('session.max_concurrent');
  NEW.device_bound := public.ops_limit('session.bind_device') = 1;
  -- No known address at sign-in means nothing to bind to: the session stays unbound rather than
  -- bound to an address nobody can present again.
  NEW.ip_bound_mode := CASE WHEN NEW.ip IS NULL THEN 0 ELSE public.ops_limit('session.bind_ip') END;
  NEW.bound_ip := CASE WHEN NEW.ip_bound_mode = 0 THEN NULL ELSE NEW.ip END;
  IF cap > 0 THEN
    -- the audit row needs an actor; a sign-in has none yet, so the new session's user acts for this statement only
    prev_actor := coalesce(current_setting('app.user_id', true), '');
    PERFORM set_config('app.user_id', NEW.user_id::text, true);
    FOR ended IN
      UPDATE public.user_sessions s
         SET revoked_at = clock_timestamp(), revoked_by = NEW.user_id,
             revoke_reason = 'session_limit_replaced'
       WHERE s.id IN (
         SELECT sess_old.id FROM public.user_sessions sess_old
          WHERE sess_old.user_id = NEW.user_id AND sess_old.revoked_at IS NULL
            AND sess_old.expires_at > now()
            AND sess_old.last_activity_at > now() - make_interval(hours => public.ops_limit('session.idle_hours'))
          ORDER BY sess_old.created_at DESC, sess_old.id DESC OFFSET (cap - 1)
       )
       RETURNING s.id
    LOOP
      PERFORM public.log_audit_write('session_limit_replaced', 'user_session', ended.id::text,
        NULL, jsonb_build_object('user_id', NEW.user_id, 'replacement_session_id', NEW.id),
        'A new sign-in replaced the oldest live session at the configured cap.');
    END LOOP;
    PERFORM set_config('app.user_id', prev_actor, true);
  END IF;
  RETURN NEW;
END $$;
ALTER FUNCTION session_policy_on_create() OWNER TO pmis_identity_owner;
REVOKE ALL ON FUNCTION session_policy_on_create() FROM PUBLIC;
DROP TRIGGER IF EXISTS session_policy_on_create ON user_sessions;
CREATE TRIGGER session_policy_on_create BEFORE INSERT ON user_sessions FOR EACH ROW EXECUTE FUNCTION session_policy_on_create();
