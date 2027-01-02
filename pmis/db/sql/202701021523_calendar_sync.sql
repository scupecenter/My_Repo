-- 202701021523_calendar_sync: two-way calendar sync with Google and Outlook (N-087, contract 0.15.1620). Mirror: db/sql/202701021523_calendar_sync.sql (kept identical to prisma/migrations/202701021523_calendar_sync/migration.sql).
-- Additive: one setting, four tables, functions. No existing table, permission or default changes. OFF by default.
--   * Setting calendar.sync {enabled false, poll_minutes 15, push true, pull true, pull_days 60}. Changed only by admin_set_calendar_sync (admin.settings, a reason, audited).
--   * calendar_sync_apps: the OAuth client of each provider, entered by an admin. The client secret is stored encrypted (AES-256-GCM by the API); the table has no grant for the app role.
--   * calendar_sync_accounts: one row per person and provider. The refresh token is encrypted. Row level security: a person sees only their own row, and the app role may read only the columns that hold no secret.
--     Disconnect sets status revoked and wipes the token; the row stays.
--   * calendar_sync_links: which task is which provider event (bookkeeping, never deleted; a removed link gets removed_at).
--   * calendar_external_events: the person's own provider events for the next days, read only in the workspace calendar. Owner only.
--   * Workspace wins: a provider-side edit of a pushed event is overwritten by the next push. Inbound events never create or change a task.
--   * The worker doors (claim, work, apply) work only inside the job context calendar_sync. Nothing here is a public route.
-- Function rules: SECURITY DEFINER, search_path = pg_catalog, public, pg_temp, EXECUTE revoked from PUBLIC, owned by sham_definer.
SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO sham_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('calendar.sync', '{"enabled": false, "poll_minutes": 15, "push": true, "pull": true, "pull_days": 60}'::jsonb,
        'Two-way calendar sync with Google and Outlook (1620): off by default. Changed only through admin_set_calendar_sync.', now())
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS calendar_sync_apps (
  provider          text PRIMARY KEY CHECK (provider IN ('google', 'microsoft')),
  client_id         text NOT NULL CHECK (char_length(btrim(client_id)) BETWEEN 3 AND 300),
  client_secret_enc text NOT NULL,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  updated_by        uuid
);

CREATE TABLE IF NOT EXISTS calendar_sync_accounts (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL REFERENCES users (id),
  provider          text NOT NULL CHECK (provider IN ('google', 'microsoft')),
  label             text CHECK (label IS NULL OR char_length(label) <= 200),
  refresh_token_enc text,
  calendar_ext_id   text,
  status            text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'needs_reconnect', 'revoked')),
  connected_at      timestamptz NOT NULL DEFAULT now(),
  last_attempt_at   timestamptz,
  last_sync_at      timestamptz,
  last_error        text CHECK (last_error IS NULL OR char_length(last_error) <= 300),
  UNIQUE (user_id, provider),
  CHECK (status <> 'active' OR refresh_token_enc IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS calendar_sync_links (
  account_id   uuid NOT NULL REFERENCES calendar_sync_accounts (id),
  task_id      uuid NOT NULL,
  external_id  text NOT NULL,
  content_hash text NOT NULL,
  removed_at   timestamptz,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, task_id)
);

CREATE TABLE IF NOT EXISTS calendar_external_events (
  account_id  uuid NOT NULL REFERENCES calendar_sync_accounts (id),
  user_id     uuid NOT NULL REFERENCES users (id),
  external_id text NOT NULL,
  title       text NOT NULL CHECK (char_length(title) <= 300),
  starts_on   date NOT NULL,
  ends_on     date NOT NULL,
  seen_at     timestamptz NOT NULL DEFAULT now(),
  gone_at     timestamptz,
  PRIMARY KEY (account_id, external_id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['calendar_sync_apps', 'calendar_sync_accounts', 'calendar_sync_links', 'calendar_external_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I OWNER TO sham_definer', t);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
  END LOOP;
END $$;
DROP POLICY IF EXISTS rls_select ON calendar_sync_accounts;
CREATE POLICY rls_select ON calendar_sync_accounts FOR SELECT USING (user_id = app_actor());
DROP POLICY IF EXISTS rls_select ON calendar_external_events;
CREATE POLICY rls_select ON calendar_external_events FOR SELECT USING (user_id = app_actor());

-- Definer-only: no table privilege for the app role (app_grants.sql repeats the REVOKE on every deploy); the API reads through the calendar_sync functions.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['calendar_sync_apps', 'calendar_sync_accounts', 'calendar_sync_links', 'calendar_external_events'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'sham_app')) THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM %s', t,
        (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'sham_app')));
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Settings and the admin doors
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION calendar_sync_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT '{"enabled": false, "poll_minutes": 15, "push": true, "pull": true, "pull_days": 60}'::jsonb
         || coalesce((SELECT value FROM public.settings WHERE key = 'calendar.sync'), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION calendar_sync_enabled_now() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((public.calendar_sync_cfg() ->> 'enabled'), 'false') = 'true' AND NOT public.security_lock_active('disable_export')
$$;

CREATE OR REPLACE FUNCTION calendar_sync_state_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s record; c jsonb := public.calendar_sync_cfg();
BEGIN
  SELECT updated_at, updated_by INTO s FROM public.settings WHERE key = 'calendar.sync';
  RETURN jsonb_build_object(
    'enabled', (c ->> 'enabled') = 'true',
    'locked', public.security_lock_active('disable_export'),
    'poll_minutes', (c ->> 'poll_minutes')::int, 'push', (c ->> 'push') = 'true', 'pull', (c ->> 'pull') = 'true', 'pull_days', (c ->> 'pull_days')::int,
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'apps', jsonb_build_array(
      jsonb_build_object('provider', 'google', 'configured', EXISTS (SELECT 1 FROM public.calendar_sync_apps WHERE provider = 'google'),
        'client_id', (SELECT client_id FROM public.calendar_sync_apps WHERE provider = 'google')),
      jsonb_build_object('provider', 'microsoft', 'configured', EXISTS (SELECT 1 FROM public.calendar_sync_apps WHERE provider = 'microsoft'),
        'client_id', (SELECT client_id FROM public.calendar_sync_apps WHERE provider = 'microsoft'))));
END $$;

CREATE OR REPLACE FUNCTION admin_calendar_sync_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN public.calendar_sync_state_json();
END $$;

CREATE OR REPLACE FUNCTION admin_set_calendar_sync(p_enabled boolean, p_poll_minutes integer, p_push boolean, p_pull boolean, p_pull_days integer, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; before jsonb; after jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL OR p_push IS NULL OR p_pull IS NULL OR p_poll_minutes IS NULL OR p_poll_minutes NOT BETWEEN 5 AND 1440 OR p_pull_days IS NULL OR p_pull_days NOT BETWEEN 1 AND 365 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/poll_minutes', 'out_of_range', 'Poll 5 to 1440 minutes, pull 1 to 365 days.'))));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('calendar.sync', '{"enabled": false, "poll_minutes": 15, "push": true, "pull": true, "pull_days": 60}'::jsonb, 'Two-way calendar sync (1620).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'calendar.sync' FOR UPDATE;
  cur := public.calendar_sync_state_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.calendar_sync_cfg();
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_enabled, 'poll_minutes', p_poll_minutes, 'push', p_push, 'pull', p_pull, 'pull_days', p_pull_days),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'calendar.sync';
  after := public.calendar_sync_cfg();
  PERFORM public.log_audit_write('calendar_sync_update', 'setting', 'calendar.sync', before, after, btrim(p_reason));
  RETURN public.calendar_sync_state_json();
END $$;

-- p_secret_enc is made by the API (AES-256-GCM). It is never returned and never written to the audit row.
CREATE OR REPLACE FUNCTION admin_set_calendar_sync_app(p_provider text, p_client_id text, p_secret_enc text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE had boolean;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_provider IS NULL OR p_provider NOT IN ('google', 'microsoft') OR p_client_id IS NULL OR char_length(btrim(p_client_id)) < 3 OR p_secret_enc IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/client_id', 'required', 'A client id and a client secret.'))));
  END IF;
  had := EXISTS (SELECT 1 FROM public.calendar_sync_apps WHERE provider = p_provider);
  INSERT INTO public.calendar_sync_apps (provider, client_id, client_secret_enc, updated_at, updated_by)
  VALUES (p_provider, btrim(p_client_id), p_secret_enc, now(), public.app_actor())
  ON CONFLICT (provider) DO UPDATE SET client_id = EXCLUDED.client_id, client_secret_enc = EXCLUDED.client_secret_enc, updated_at = now(), updated_by = EXCLUDED.updated_by;
  PERFORM public.log_audit_write('calendar_sync_app_save', 'calendar_sync_app', p_provider, jsonb_build_object('configured', had), jsonb_build_object('configured', true, 'client_id', btrim(p_client_id)), btrim(p_reason));
  RETURN public.calendar_sync_state_json();
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- A person's own doors
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION calendar_sync_my_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_actor uuid := public.app_actor();
BEGIN
  IF v_actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'enabled', public.calendar_sync_enabled_now(),
    'providers', jsonb_build_array(
      jsonb_build_object('provider', 'google', 'configured', EXISTS (SELECT 1 FROM public.calendar_sync_apps WHERE provider = 'google')),
      jsonb_build_object('provider', 'microsoft', 'configured', EXISTS (SELECT 1 FROM public.calendar_sync_apps WHERE provider = 'microsoft'))),
    'accounts', coalesce((SELECT jsonb_agg(jsonb_build_object('provider', a.provider, 'label', a.label, 'status', a.status, 'connected_at', a.connected_at,
        'last_sync_at', a.last_sync_at, 'last_error', a.last_error) ORDER BY a.provider)
        FROM public.calendar_sync_accounts a WHERE a.user_id = v_actor AND a.status <> 'revoked'), '[]'::jsonb));
END $$;

-- The OAuth client the connect flow needs. Only while the sync is on. The secret comes back encrypted (the API holds the key).
CREATE OR REPLACE FUNCTION calendar_sync_app_get(p_provider text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.calendar_sync_apps;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.calendar_sync_enabled_now() THEN RETURN NULL; END IF;
  SELECT * INTO r FROM public.calendar_sync_apps WHERE provider = p_provider;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('client_id', r.client_id, 'client_secret_enc', r.client_secret_enc);
END $$;

CREATE OR REPLACE FUNCTION calendar_sync_account_save(p_provider text, p_label text, p_refresh_enc text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_actor uuid := public.app_actor();
BEGIN
  IF v_actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.calendar_sync_enabled_now() THEN PERFORM public.wf_err('conflict'); END IF;
  IF p_provider IS NULL OR p_provider NOT IN ('google', 'microsoft') OR p_refresh_enc IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/provider', 'invalid', 'google or microsoft.'))));
  END IF;
  INSERT INTO public.calendar_sync_accounts (user_id, provider, label, refresh_token_enc, status, connected_at, last_error, last_sync_at, last_attempt_at, calendar_ext_id)
  VALUES (v_actor, p_provider, left(p_label, 200), p_refresh_enc, 'active', now(), NULL, NULL, NULL, NULL)
  ON CONFLICT (user_id, provider) DO UPDATE SET label = EXCLUDED.label, refresh_token_enc = EXCLUDED.refresh_token_enc, status = 'active', connected_at = now(),
    last_error = NULL, last_sync_at = NULL, last_attempt_at = NULL;
  PERFORM public.log_audit_write('calendar_sync_connect', 'calendar_sync_account', p_provider, NULL, jsonb_build_object('provider', p_provider), 'The person connected their own calendar.');
  RETURN public.calendar_sync_my_state();
END $$;

-- Disconnect: the token is wiped and the row stays (status revoked). Events already in the provider calendar are left alone.
CREATE OR REPLACE FUNCTION calendar_sync_account_remove(p_provider text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_actor uuid := public.app_actor(); v_n integer;
BEGIN
  IF v_actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.calendar_sync_accounts SET status = 'revoked', refresh_token_enc = NULL WHERE user_id = v_actor AND provider = p_provider AND status <> 'revoked';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  UPDATE public.calendar_external_events SET gone_at = coalesce(gone_at, now())
   WHERE user_id = v_actor AND account_id IN (SELECT id FROM public.calendar_sync_accounts WHERE user_id = v_actor AND provider = p_provider);
  IF v_n > 0 THEN
    PERFORM public.log_audit_write('calendar_sync_disconnect', 'calendar_sync_account', p_provider, jsonb_build_object('provider', p_provider), NULL, 'The person disconnected their own calendar.');
  END IF;
  RETURN public.calendar_sync_my_state();
END $$;

-- The person's own provider events in a date range (read only overlay).
CREATE OR REPLACE FUNCTION calendar_sync_my_events(p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_actor uuid := public.app_actor();
BEGIN
  IF v_actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.calendar_sync_enabled_now() THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', e.external_id, 'title', e.title, 'starts_on', e.starts_on, 'ends_on', e.ends_on, 'provider', a.provider)
      ORDER BY e.starts_on, e.external_id)
    FROM public.calendar_external_events e JOIN public.calendar_sync_accounts a ON a.id = e.account_id
   WHERE e.user_id = v_actor AND e.gone_at IS NULL AND a.status = 'active'
     AND e.ends_on >= coalesce(p_from, current_date - 31) AND e.starts_on <= coalesce(p_to, current_date + 62)), '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- The worker doors: only inside the job context calendar_sync
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION calendar_sync_job_only() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: signed job context. The sync job is the only caller: app_ctx_get('job_name') reads the signed context (set by app_begin), not a plain session setting a caller could set itself.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'calendar_sync' THEN RAISE EXCEPTION 'calendar sync job only' USING ERRCODE = 'insufficient_privilege'; END IF;
END $$;

CREATE OR REPLACE FUNCTION calendar_sync_claim(p_limit integer)
RETURNS TABLE (o_account_id uuid, o_user_id uuid, o_provider text, o_refresh_enc text, o_calendar_ext_id text, o_client_id text, o_client_secret_enc text, o_push boolean, o_pull boolean, o_pull_days integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := public.calendar_sync_cfg(); v_poll int;
BEGIN
  -- grant-gate: signed job context. calendar_sync_job_only() raises unless the signed context names job calendar_sync.
  PERFORM public.calendar_sync_job_only();
  IF NOT public.calendar_sync_enabled_now() THEN RETURN; END IF;
  v_poll := (c ->> 'poll_minutes')::int;
  RETURN QUERY
  WITH due AS (
    SELECT a.id FROM public.calendar_sync_accounts a
      JOIN public.users u ON u.id = a.user_id AND u.deleted_at IS NULL AND u.purged_at IS NULL AND u.status::text = 'active'
      JOIN public.calendar_sync_apps p ON p.provider = a.provider
     WHERE a.status = 'active' AND a.refresh_token_enc IS NOT NULL
       AND coalesce(a.last_attempt_at, '-infinity'::timestamptz) <= now() - make_interval(mins => v_poll)
     ORDER BY coalesce(a.last_attempt_at, '-infinity'::timestamptz) LIMIT least(greatest(coalesce(p_limit, 5), 1), 20) FOR UPDATE OF a SKIP LOCKED)
  UPDATE public.calendar_sync_accounts a SET last_attempt_at = now()
    FROM due, public.calendar_sync_apps p
   WHERE a.id = due.id AND p.provider = a.provider
  RETURNING a.id, a.user_id, a.provider, a.refresh_token_enc, a.calendar_ext_id, p.client_id, p.client_secret_enc,
            (c ->> 'push') = 'true', (c ->> 'pull') = 'true', (c ->> 'pull_days')::int;
END $$;

-- What is to be pushed for one account: the person's own open tasks with a planned date (as in the personal feed) and the links already made.
CREATE OR REPLACE FUNCTION calendar_sync_work(p_account uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_user uuid;
BEGIN
  PERFORM public.calendar_sync_job_only();
  SELECT user_id INTO v_user FROM public.calendar_sync_accounts WHERE id = p_account AND status = 'active';
  IF v_user IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'tasks', coalesce((SELECT jsonb_agg(q) FROM (
        SELECT x.id AS task_id, x.planned_date::text AS date, left(s.site_code || ' ' || td.name_en, 200) AS title,
               md5(x.planned_date::text || '|' || s.site_code || ' ' || td.name_en) AS hash
          FROM public.task_instances x
          JOIN public.sites s ON s.id = x.site_id
          JOIN public.task_definitions td ON td.id = x.task_def_id
         WHERE x.ball_in_court_user_id = v_user AND x.planned_date IS NOT NULL AND x.state::text IN ('open', 'entry', 'in_review', 'in_approval')
         ORDER BY x.planned_date, x.id LIMIT 500) q), '[]'::jsonb),
    'links', coalesce((SELECT jsonb_agg(jsonb_build_object('task_id', l.task_id, 'external_id', l.external_id, 'hash', l.content_hash))
        FROM public.calendar_sync_links l WHERE l.account_id = p_account AND l.removed_at IS NULL), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION calendar_sync_apply(p_account uuid, p_calendar text, p_pushed jsonb, p_removed jsonb, p_events jsonb, p_pulled boolean,
  p_status text, p_error text, p_refresh_enc text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_user uuid; x jsonb; v_ids text[] := ARRAY[]::text[];
BEGIN
  -- grant-gate: signed job context. calendar_sync_job_only() raises unless the signed context names job calendar_sync.
  PERFORM public.calendar_sync_job_only();
  SELECT user_id INTO v_user FROM public.calendar_sync_accounts WHERE id = p_account;
  IF v_user IS NULL THEN RETURN; END IF;
  FOR x IN SELECT * FROM jsonb_array_elements(coalesce(p_pushed, '[]'::jsonb)) LOOP
    INSERT INTO public.calendar_sync_links (account_id, task_id, external_id, content_hash, removed_at, updated_at)
    VALUES (p_account, (x ->> 'task_id')::uuid, x ->> 'external_id', x ->> 'hash', NULL, now())
    ON CONFLICT (account_id, task_id) DO UPDATE SET external_id = EXCLUDED.external_id, content_hash = EXCLUDED.content_hash, removed_at = NULL, updated_at = now();
  END LOOP;
  UPDATE public.calendar_sync_links SET removed_at = now(), updated_at = now()
   WHERE account_id = p_account AND removed_at IS NULL AND task_id IN (SELECT (e #>> '{}')::uuid FROM jsonb_array_elements(coalesce(p_removed, '[]'::jsonb)) e);
  FOR x IN SELECT * FROM jsonb_array_elements(coalesce(p_events, '[]'::jsonb)) LOOP
    v_ids := v_ids || (x ->> 'external_id');
    INSERT INTO public.calendar_external_events (account_id, user_id, external_id, title, starts_on, ends_on, seen_at, gone_at)
    VALUES (p_account, v_user, x ->> 'external_id', left(coalesce(x ->> 'title', ''), 300), (x ->> 'starts_on')::date, (x ->> 'ends_on')::date, now(), NULL)
    ON CONFLICT (account_id, external_id) DO UPDATE SET title = EXCLUDED.title, starts_on = EXCLUDED.starts_on, ends_on = EXCLUDED.ends_on, seen_at = now(), gone_at = NULL;
  END LOOP;
  IF p_pulled THEN
    UPDATE public.calendar_external_events SET gone_at = now() WHERE account_id = p_account AND gone_at IS NULL AND NOT (external_id = ANY (v_ids));
  END IF;
  UPDATE public.calendar_sync_accounts SET
      calendar_ext_id = coalesce(p_calendar, calendar_ext_id),
      refresh_token_enc = CASE WHEN status = 'active' THEN coalesce(p_refresh_enc, refresh_token_enc) ELSE refresh_token_enc END,
      status = CASE WHEN status = 'active' AND p_status = 'needs_reconnect' THEN 'needs_reconnect' ELSE status END,
      last_sync_at = CASE WHEN p_error IS NULL THEN now() ELSE last_sync_at END,
      last_error = left(p_error, 300)
   WHERE id = p_account;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['calendar_sync_cfg()', 'calendar_sync_enabled_now()', 'calendar_sync_state_json()', 'admin_calendar_sync_state()',
      'admin_set_calendar_sync(boolean,integer,boolean,boolean,integer,text,integer)', 'admin_set_calendar_sync_app(text,text,text,text)',
      'calendar_sync_my_state()', 'calendar_sync_app_get(text)', 'calendar_sync_account_save(text,text,text)', 'calendar_sync_account_remove(text)',
      'calendar_sync_my_events(date,date)', 'calendar_sync_job_only()', 'calendar_sync_claim(integer)', 'calendar_sync_work(uuid)',
      'calendar_sync_apply(uuid,text,jsonb,jsonb,jsonb,boolean,text,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION admin_calendar_sync_state(), admin_set_calendar_sync(boolean, integer, boolean, boolean, integer, text, integer),
      admin_set_calendar_sync_app(text, text, text, text), calendar_sync_my_state(), calendar_sync_app_get(text), calendar_sync_account_save(text, text, text),
      calendar_sync_account_remove(text), calendar_sync_my_events(date, date), calendar_sync_claim(integer), calendar_sync_work(uuid),
      calendar_sync_apply(uuid, text, jsonb, jsonb, jsonb, boolean, text, text, text) TO sham_app;
  END IF;
END $$;

-- Data reset coverage: all four tables are KEEP (the stored function text is patched in place, idempotent).
DO $$
DECLARE def text; marker text := '''local_credentials'',';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('calendar_sync_accounts' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no local_credentials row to patch'; END IF;
    EXECUTE replace(def, marker, marker || ' ''calendar_sync_apps'', ''calendar_sync_accounts'', ''calendar_sync_links'', ''calendar_external_events'',');
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    EXECUTE 'GRANT SELECT, UPDATE ON public.calendar_sync_apps, public.calendar_sync_accounts, public.calendar_sync_links, public.calendar_external_events TO pmis_reset_owner';
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('calendar_sync_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'calendar.sync', 'enabled', false, 'tables', jsonb_build_array('calendar_sync_apps', 'calendar_sync_accounts', 'calendar_sync_links', 'calendar_external_events')),
        'Two-way calendar sync (migration 1620): off by default, no secret in the database in clear.');
