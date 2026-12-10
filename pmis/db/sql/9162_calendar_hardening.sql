-- 9162: calendar sync hardening (findings P-M4 and P-M5 on the 4252 calendar sync; contract 0.15.9156).
--
-- P-M4 (OAuth state). The state was an HMAC of (user, provider, nonce): no expiry, no single use, no binding to the browser that started it.
-- Now the state is 32 random bytes; only its SHA-256 is stored (calendar_oauth_states), with the SHA-256 of a second random value that rides
-- in an HttpOnly cookie of the browser that started the flow (the binding). The callback takes the state once: it is marked used on the first
-- look, whatever the outcome, and it is good for 10 minutes. A state without the matching cookie, an expired one, a used one or an unknown
-- one all answer the same. No signing key is involved any more, so the context key is no longer used for this.
-- P-M5 (owner checks). calendar_link_upsert, calendar_link_delete, calendar_connection_mark, calendar_connection_tokens, calendar_sync_tasks
-- and calendar_links_json were SECURITY DEFINER and executable by pmis_app with no owner check: any session that could reach the database
-- role could read another person's encrypted tokens or rewrite their links. Each now needs a signed-in actor (app_actor(); the sync worker
-- sets the owner's id before it touches a connection) and works only on that person's own connection and tasks.
-- Also fixed here, found while reading these functions for P-M5: calendar_sync_tasks joined t.task_definition_id and workflow_stages, which do not exist (the columns are task_instances.task_def_id and stage_definitions), so it failed on every call; calendar_connection_save had a local variable named `id`, like the column (an ambiguous
-- reference), and a callback for a first connection passed a fresh id that the function then refused as not found. A fresh id is now accepted
-- when no connection has it; an id that belongs to another person still answers not found.
-- New: one table (calendar_oauth_states), two functions (calendar_oauth_state_start, calendar_oauth_state_take). No permission key, no role,
-- no change to RLS. Both functions are granted to pmis_app like the rest of the family; the table is not.

CREATE TABLE IF NOT EXISTS public.calendar_oauth_states (
  state_hash text PRIMARY KEY CHECK (state_hash ~ '^[0-9a-f]{64}$'),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('google', 'outlook')),
  binding_hash text NOT NULL CHECK (binding_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);

CREATE INDEX IF NOT EXISTS calendar_oauth_states_user_idx ON public.calendar_oauth_states (user_id, created_at DESC);

ALTER TABLE public.calendar_oauth_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_oauth_states FORCE ROW LEVEL SECURITY;  -- no policy: closed to every non-owner role; only the definer functions below (BYPASSRLS owner) read or write it
REVOKE ALL ON public.calendar_oauth_states FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.calendar_oauth_states TO pmis_definer;

-- Start of a connect flow: needs a signed-in actor. Keeps at most 5 open states per person.
CREATE OR REPLACE FUNCTION calendar_oauth_state_start(p_state_hash text, p_binding_hash text, p_provider text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_provider IS NULL OR p_provider NOT IN ('google', 'outlook') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/provider', 'invalid', 'google or outlook.')));
  END IF;
  IF p_state_hash IS NULL OR p_state_hash !~ '^[0-9a-f]{64}$' OR p_binding_hash IS NULL OR p_binding_hash !~ '^[0-9a-f]{64}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/state', 'invalid', 'A SHA-256 hex value.')));
  END IF;
  DELETE FROM public.calendar_oauth_states WHERE expires_at < clock_timestamp() - interval '1 day';
  DELETE FROM public.calendar_oauth_states
   WHERE user_id = me AND (used_at IS NOT NULL OR expires_at < clock_timestamp());
  DELETE FROM public.calendar_oauth_states
   WHERE user_id = me AND state_hash IN (SELECT s.state_hash FROM public.calendar_oauth_states s WHERE s.user_id = me ORDER BY s.created_at DESC OFFSET 4);
  INSERT INTO public.calendar_oauth_states (state_hash, user_id, provider, binding_hash, expires_at)
  VALUES (p_state_hash, me, p_provider, p_binding_hash, clock_timestamp() + interval '10 minutes');
END $$;

-- The public callback: no actor. Takes the state once. Answers the person and provider, or NULL (unknown, used, expired, wrong browser).
CREATE OR REPLACE FUNCTION calendar_oauth_state_take(p_state_hash text, p_binding_hash text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.calendar_oauth_states%ROWTYPE;
BEGIN
  -- grant-gate: credential match. The state token is the proof: it is single-use, short-lived and bound to the
  -- browser (binding_hash); every mismatch answers NULL, so a wrong guess neither confirms nor changes anything.
  -- The OAuth callback is public by design (no actor, no job) - the door rule's credential-match form.

  IF p_state_hash IS NULL OR p_state_hash !~ '^[0-9a-f]{64}$' THEN RETURN NULL; END IF;
  UPDATE public.calendar_oauth_states SET used_at = clock_timestamp()
   WHERE state_hash = p_state_hash AND used_at IS NULL RETURNING * INTO r;
  IF r.state_hash IS NULL THEN RETURN NULL; END IF;
  IF r.expires_at <= clock_timestamp() THEN RETURN NULL; END IF;
  IF p_binding_hash IS NULL OR r.binding_hash <> p_binding_hash THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('user_id', r.user_id, 'provider', r.provider);
END $$;

-- Create or update the caller's connection (4252 body; the variable is v_id, and a fresh id is accepted when no connection has it).
CREATE OR REPLACE FUNCTION calendar_connection_save(p_item jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); k text; v_id uuid; old public.calendar_connections%ROWTYPE; nw public.calendar_connections%ROWTYPE;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_item IS NULL OR jsonb_typeof(p_item) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_item) LOOP
    IF k NOT IN ('id', 'provider', 'calendar_id', 'display_name', 'access_token_enc', 'refresh_token_enc', 'token_expires_at', 'sync_token', 'enabled') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/' || left(k, 40), 'unknown_key', 'Unknown key.')));
    END IF;
  END LOOP;
  IF (p_item ->> 'provider') NOT IN ('google', 'outlook') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/provider', 'invalid', 'google or outlook.')));
  END IF;
  IF btrim(coalesce(p_item ->> 'calendar_id', '')) = '' OR char_length(p_item ->> 'calendar_id') > 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/calendar_id', 'invalid', 'The calendar id of the provider.')));
  END IF;
  IF p_item ->> 'id' IS NOT NULL THEN
    IF (p_item ->> 'id') !~ '^[0-9a-fA-F-]{36}$' THEN PERFORM public.wf_err('not_found'); END IF;
    v_id := (p_item ->> 'id')::uuid;
    SELECT * INTO old FROM public.calendar_connections c WHERE c.id = v_id FOR UPDATE;
    IF old.id IS NOT NULL AND old.user_id <> me THEN PERFORM public.wf_err('not_found'); END IF;
  ELSE
    v_id := gen_random_uuid();
  END IF;
  IF EXISTS (SELECT 1 FROM public.calendar_connections c
             WHERE c.user_id = me AND c.provider = p_item ->> 'provider' AND c.calendar_id = p_item ->> 'calendar_id' AND c.id <> v_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/calendar_id', 'invalid', 'This calendar is already connected.')));
  END IF;
  INSERT INTO public.calendar_connections (id, user_id, provider, calendar_id, display_name, access_token_enc, refresh_token_enc, token_expires_at, sync_token, enabled)
  VALUES (v_id, me, p_item ->> 'provider', p_item ->> 'calendar_id', left(coalesce(p_item ->> 'display_name', ''), 200),
    coalesce(p_item ->> 'access_token_enc', ''), coalesce(p_item ->> 'refresh_token_enc', ''),
    CASE WHEN p_item ? 'token_expires_at' THEN (p_item ->> 'token_expires_at')::timestamptz ELSE NULL END,
    CASE WHEN p_item ? 'sync_token' THEN p_item ->> 'sync_token' ELSE NULL END,
    coalesce((p_item ->> 'enabled')::boolean, false))
  ON CONFLICT (id) DO UPDATE SET display_name = CASE WHEN p_item ? 'display_name' THEN EXCLUDED.display_name ELSE calendar_connections.display_name END,
    access_token_enc = CASE WHEN EXCLUDED.access_token_enc <> '' THEN EXCLUDED.access_token_enc ELSE calendar_connections.access_token_enc END,
    refresh_token_enc = CASE WHEN EXCLUDED.refresh_token_enc <> '' THEN EXCLUDED.refresh_token_enc ELSE calendar_connections.refresh_token_enc END,
    token_expires_at = EXCLUDED.token_expires_at, sync_token = EXCLUDED.sync_token, enabled = EXCLUDED.enabled, updated_at = clock_timestamp()
    WHERE calendar_connections.user_id = me
  RETURNING * INTO nw;
  IF nw.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('id', nw.id, 'provider', nw.provider, 'calendar_id', nw.calendar_id, 'display_name', nw.display_name,
    'enabled', nw.enabled, 'last_sync_at', nw.last_sync_at, 'last_error', nw.last_error);
END $$;

-- The tokens of one of the caller's own connections (the sync worker runs as the owner). Not the caller's: NULL, as for a missing id.
CREATE OR REPLACE FUNCTION calendar_connection_tokens(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); c public.calendar_connections%ROWTYPE;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO c FROM public.calendar_connections x WHERE x.id = p_id AND x.user_id = me;
  IF c.id IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id', c.id, 'user_id', c.user_id, 'provider', c.provider, 'calendar_id', c.calendar_id,
    'access_token_enc', c.access_token_enc, 'refresh_token_enc', c.refresh_token_enc, 'token_expires_at', c.token_expires_at,
    'sync_token', c.sync_token, 'enabled', c.enabled);
END $$;

-- The open tasks of the caller that the sync pushes. Another person's id is refused.
CREATE OR REPLACE FUNCTION calendar_sync_tasks(p_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL OR p_user_id IS DISTINCT FROM me THEN RAISE EXCEPTION 'not the signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', t.id, 'site_code', s.site_code, 'task_code', td.code, 'name_en', td.name_en, 'stage_code', st.code,
      'state', t.state, 'planned_date', t.planned_date, 'updated_at', t.updated_at)
      ORDER BY t.planned_date NULLS LAST, t.updated_at)
    FROM public.task_instances t
    JOIN public.sites s ON s.id = t.site_id
    JOIN public.task_definitions td ON td.id = t.task_def_id
    JOIN public.stage_definitions st ON st.id = td.stage_id
    WHERE t.ball_in_court_user_id = me AND t.state IN ('open', 'entry', 'in_review', 'in_approval')), '[]'::jsonb);
END $$;

-- The links of one of the caller's own connections (none for anyone else's).
CREATE OR REPLACE FUNCTION calendar_links_json(p_connection_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', l.id, 'task_id', l.task_id, 'external_event_id', l.external_event_id,
      'external_updated_at', l.external_updated_at, 'local_updated_at', l.local_updated_at, 'etag', l.etag)
      ORDER BY l.updated_at)
    FROM public.calendar_task_links l
    JOIN public.calendar_connections c ON c.id = l.connection_id AND c.user_id = me
    WHERE l.connection_id = p_connection_id), '[]'::jsonb);
END $$;

-- Writes a link on one of the caller's own connections, for one of the caller's own tasks. Anything else writes nothing and answers NULL.
CREATE OR REPLACE FUNCTION calendar_link_upsert(p_connection_id uuid, p_task_id uuid, p_external_event_id text, p_external_updated_at timestamptz, p_local_updated_at timestamptz, p_etag text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); v_link uuid;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.calendar_connections c WHERE c.id = p_connection_id AND c.user_id = me)
     OR NOT EXISTS (SELECT 1 FROM public.task_instances t WHERE t.id = p_task_id AND t.ball_in_court_user_id = me) THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.calendar_task_links (connection_id, task_id, external_event_id, external_updated_at, local_updated_at, etag)
  VALUES (p_connection_id, p_task_id, p_external_event_id, p_external_updated_at, p_local_updated_at, p_etag)
  ON CONFLICT (connection_id, task_id) DO UPDATE SET external_event_id = EXCLUDED.external_event_id,
    external_updated_at = EXCLUDED.external_updated_at, local_updated_at = EXCLUDED.local_updated_at, etag = EXCLUDED.etag, updated_at = clock_timestamp()
  RETURNING calendar_task_links.id INTO v_link;
  RETURN v_link;
END $$;

CREATE OR REPLACE FUNCTION calendar_link_delete(p_connection_id uuid, p_task_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  DELETE FROM public.calendar_task_links l
   USING public.calendar_connections c
   WHERE l.connection_id = p_connection_id AND l.task_id = p_task_id AND c.id = l.connection_id AND c.user_id = me;
END $$;

CREATE OR REPLACE FUNCTION calendar_connection_mark(p_id uuid, p_sync_token text, p_error text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.calendar_connections SET sync_token = CASE WHEN p_sync_token IS NULL THEN sync_token ELSE p_sync_token END,
    last_sync_at = clock_timestamp(), last_error = left(p_error, 500), updated_at = clock_timestamp()
   WHERE id = p_id AND user_id = me;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['calendar_oauth_state_start(text,text,text)', 'calendar_oauth_state_take(text,text)', 'calendar_connection_save(jsonb)',
    'calendar_connection_tokens(uuid)', 'calendar_sync_tasks(uuid)', 'calendar_links_json(uuid)',
    'calendar_link_upsert(uuid,uuid,text,timestamptz,timestamptz,text)', 'calendar_link_delete(uuid,uuid)',
    'calendar_connection_mark(uuid,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION calendar_oauth_state_start(text, text, text), calendar_oauth_state_take(text, text) TO pmis_app;
  END IF;
END $$;

-- The reset owner reads the calendar tables on a database reset: the connections and states (SELECT, UPDATE; it re-points
-- sequences and updated_at), and the links SELECT-only (they go with their connection ON DELETE CASCADE).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.calendar_connections, public.calendar_oauth_states TO pmis_reset_owner;
    GRANT SELECT ON public.calendar_task_links TO pmis_reset_owner;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('calendar_sync_hardened', 'workflow', NULL,
        jsonb_build_object('migration', 9162, 'tables', jsonb_build_array('calendar_oauth_states')),
        'Calendar sync: single-use, expiring, browser-bound OAuth state and owner checks on the sync functions (migration 9162, contract 0.15.9156).');
