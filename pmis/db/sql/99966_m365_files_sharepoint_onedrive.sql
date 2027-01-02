-- 99966_m365_files_sharepoint_onedrive: SharePoint and OneDrive as external integration kinds (off by default).
-- Mirror: db/sql/99966_m365_files_sharepoint_onedrive.sql (kept identical to
-- prisma/migrations/99966_m365_files_sharepoint_onedrive/migration.sql).
--
-- WHAT THIS CHANGES. SharePoint and OneDrive join the external integrations (migration 4296) as kinds
-- 'sharepoint' (display order 22) and 'onedrive' (display order 23), after Teams (9619), Slack (9986), Zoom (99988) and Google Meet (99989).
--   * Settings: a System Admin enables each kind in Settings > Integrations with its full config
--     (tenant_id, client_id, auth_mode client_credentials|delegated_refresh, cloud
--     global|gcc|gcc_high|dod|china, site_hostname + site_path for SharePoint, drive_id or
--     user_principal_name for OneDrive, root_folder, decision_folder, auto_link_on_decision,
--     sharing_scope, sharing_type, max_upload_mb, file_events) and its secret. The secret is one
--     JSON envelope, stored encrypted and never returned: {"client_secret": "..."} for app-only
--     Microsoft Graph access, plus "refresh_token" for delegated access. Activation only: after
--     the admin enters the data and flips the toggle, everything works with no code or env change.
--   * Files: list/get/create-folder/upload (small + upload-session chunks)/download/copy/move/
--     rename/delete through Microsoft Graph, recorded in m365_file_events.
--   * Permissions and sharing: list permissions, invite people, create sharing links (scope/type
--     defaults from settings), delete a permission.
--   * Decision document link: m365_file_links links a drive item to a system record
--     (decision/document/task/record/site/contractor/invoice). A decision can be uploaded as a
--     document into the configured decision folder and linked back; when the admin enables
--     auto_link_on_decision, a trigger on connect_meeting_decisions queues every new decision in
--     m365_decision_queue for the API to upload and link (POST .../decisions/queue/process).
--   * Libraries and default folders (point 22): the admin picks a document library from the
--     site/owner drive list (stored as drive_id), and a project/record/register gets its
--     default folder chain from the Settings templates, linked back to the entity.
--   * Two-way synchronization (point 22): m365_sync_state remembers what the last pass saw;
--     direction, conflict policy, interval and delete propagation are Settings rules, and a
--     live upload/download round-trip test proves the library from the screen.
--   * Connection test: m365_connection_tests records each admin test (ok/detail/who/when).
--   * RLS: every table is closed to the app role by grants AND forced row-level security
--     (9178 pattern); writes run only through the audited SECURITY DEFINER doors below, which
--     require the integration enabled and the integration write right. The decision queue is
--     written by its trigger (definer) and marked only through its door.
-- Additive and safe to repeat, in any order with the other external-integration-kind migrations:
-- the settings-kind CHECK is rebuilt additively from the kinds already present plus the two new
-- kinds, and ext_settings_json() / ext_setting_save() are patched from pg_get_functiondef()
-- (9611/9619 style), so no kind added by another migration is ever dropped.

-- The settings-kind CHECK, rebuilt additively: every kind already allowed stays allowed.
DO $$
DECLARE
  old_def text;
  kinds text[] := ARRAY['scim', 'esign', 'erp', 'jira', 'release'];
  c record;
  m text[];
BEGIN
  SELECT pg_get_constraintdef(oid) INTO old_def FROM pg_constraint
   WHERE conrelid = 'public.ext_integration_settings'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%scim%' LIMIT 1;
  IF old_def IS NOT NULL THEN
    FOR m IN SELECT regexp_matches(old_def, '''([a-z_]+)''', 'g') LOOP
      IF NOT (m[1] = ANY(kinds)) THEN kinds := kinds || m[1]; END IF;
    END LOOP;
    FOR c IN SELECT conname FROM pg_constraint
     WHERE conrelid = 'public.ext_integration_settings'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%scim%' LOOP
      EXECUTE format('ALTER TABLE public.ext_integration_settings DROP CONSTRAINT %I', c.conname);
    END LOOP;
  END IF;
  IF NOT ('sharepoint' = ANY(kinds)) THEN kinds := array_append(kinds, 'sharepoint'); END IF;
  IF NOT ('onedrive' = ANY(kinds)) THEN kinds := array_append(kinds, 'onedrive'); END IF;
  EXECUTE format('ALTER TABLE public.ext_integration_settings ADD CONSTRAINT ext_integration_settings_kind_check CHECK (kind IN (%s))',
    (SELECT string_agg(quote_literal(k), ', ') FROM unnest(kinds) AS k));
END $$;

-- ext_settings_json(): add ('sharepoint', 22) and ('onedrive', 23) after slack (7), zoom (20) and google_meet (21).
DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.ext_settings_json()'::regprocedure);
  IF position('''sharepoint''' IN d) = 0 THEN
    IF position('(''teams'', 6)' IN d) > 0 THEN
      EXECUTE replace(d, '(''teams'', 6)', '(''teams'', 6), (''sharepoint'', 22), (''onedrive'', 23)');
    ELSIF position('(''release'', 5)' IN d) > 0 THEN
      EXECUTE replace(d, '(''release'', 5)', '(''release'', 5), (''sharepoint'', 22), (''onedrive'', 23)');
    ELSE
      RAISE EXCEPTION 'ext_settings_json: no known kind entry to patch';
    END IF;
  END IF;
END $$;

-- ext_setting_save(): accept the two kinds (patched from the live definition, 9619 style).
DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.ext_setting_save(text,boolean,jsonb,text,boolean,text)'::regprocedure);
  IF position('''sharepoint''' IN d) = 0 THEN
    IF position('''scim'', ''esign''' IN d) = 0 THEN
      RAISE EXCEPTION 'ext_setting_save: the kind list to patch was not found';
    END IF;
    EXECUTE replace(d, '''scim'', ''esign''', '''sharepoint'', ''onedrive'', ''scim'', ''esign''');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.m365_file_links (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        text NOT NULL CHECK (kind IN ('sharepoint', 'onedrive')),
  drive_id    text,
  item_id     text NOT NULL CHECK (char_length(btrim(item_id)) BETWEEN 1 AND 512),
  name        text NOT NULL DEFAULT '' CHECK (char_length(name) <= 512),
  web_url     text CHECK (web_url IS NULL OR char_length(web_url) <= 2000),
  entity_type text NOT NULL CHECK (entity_type IN ('decision', 'document', 'task', 'record', 'site', 'contractor', 'invoice', 'project', 'register')),
  local_id    text NOT NULL CHECK (char_length(btrim(local_id)) BETWEEN 1 AND 200),
  relation    text NOT NULL DEFAULT 'document' CHECK (char_length(btrim(relation)) BETWEEN 1 AND 60),
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, item_id, entity_type, local_id)
);
CREATE INDEX IF NOT EXISTS m365_file_links_entity_idx ON public.m365_file_links (entity_type, local_id);
CREATE INDEX IF NOT EXISTS m365_file_links_kind_idx ON public.m365_file_links (kind, created_at DESC);

CREATE TABLE IF NOT EXISTS public.m365_file_events (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind       text NOT NULL CHECK (kind IN ('sharepoint', 'onedrive')),
  operation  text NOT NULL CHECK (char_length(btrim(operation)) BETWEEN 1 AND 60),
  status     text NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'failed')),
  item_id    text CHECK (item_id IS NULL OR char_length(item_id) <= 512),
  drive_id   text CHECK (drive_id IS NULL OR char_length(drive_id) <= 512),
  detail     jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detail) = 'object'),
  error      text CHECK (error IS NULL OR char_length(error) <= 1000),
  actor_id   uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS m365_file_events_kind_idx ON public.m365_file_events (kind, created_at DESC);

CREATE TABLE IF NOT EXISTS public.m365_connection_tests (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind       text NOT NULL CHECK (kind IN ('sharepoint', 'onedrive')),
  ok         boolean NOT NULL,
  detail     jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detail) = 'object'),
  tested_by  uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS m365_connection_tests_kind_idx ON public.m365_connection_tests (kind, created_at DESC);

CREATE TABLE IF NOT EXISTS public.m365_decision_queue (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind         text NOT NULL CHECK (kind IN ('sharepoint', 'onedrive')),
  decision_id  uuid NOT NULL REFERENCES public.connect_meeting_decisions(id) ON UPDATE CASCADE ON DELETE CASCADE,
  meeting_id   uuid NOT NULL,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'failed')),
  attempts     integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  note         text,
  link_id      uuid REFERENCES public.m365_file_links(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  UNIQUE (kind, decision_id)
);
CREATE INDEX IF NOT EXISTS m365_decision_queue_pending_idx
  ON public.m365_decision_queue (kind, status, created_at);

-- Interactive OAuth state: single-use, hashed, expiring. The admin starts the flow in
-- Settings, Microsoft redirects back with code+state, the API consumes the state once
-- and stores the refresh token in the encrypted secret envelope.
CREATE TABLE IF NOT EXISTS public.m365_oauth_states (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind       text NOT NULL CHECK (kind IN ('sharepoint', 'onedrive')),
  state_hash text NOT NULL UNIQUE CHECK (char_length(state_hash) = 64),
  created_by uuid,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Two-way synchronization state (point 22): what the last sync saw per library item, so the
-- next pass can tell a remote change from a local change from a true conflict. Written only
-- through the audited doors below; the admin rules (direction, conflict policy, interval,
-- delete propagation, folder templates) live in the kind config in Settings.
CREATE TABLE IF NOT EXISTS public.m365_sync_state (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        text NOT NULL CHECK (kind IN ('sharepoint', 'onedrive')),
  drive_id    text,
  item_id     text NOT NULL CHECK (char_length(btrim(item_id)) BETWEEN 1 AND 512),
  name        text NOT NULL DEFAULT '' CHECK (char_length(name) <= 512),
  path        text NOT NULL DEFAULT '' CHECK (char_length(path) <= 1000),
  size        bigint CHECK (size IS NULL OR size >= 0),
  etag        text CHECK (etag IS NULL OR char_length(etag) <= 512),
  modified_at timestamptz,
  synced_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, item_id)
);
CREATE INDEX IF NOT EXISTS m365_sync_state_kind_idx ON public.m365_sync_state (kind, synced_at DESC);

-- Guarded writes (4296 pattern) for the link/event/test tables. The decision queue is written
-- by its trigger below, so it is closed by RLS/grants only, never by the admin-path guard.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['m365_file_links', 'm365_file_events', 'm365_connection_tests', 'm365_oauth_states', 'm365_sync_state'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS b_%s_guarded ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER b_%s_guarded BEFORE INSERT OR UPDATE OR DELETE ON public.%I '
      'FOR EACH ROW EXECUTE FUNCTION public.ext_guarded()', t, t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['m365_file_links', 'm365_file_events', 'm365_connection_tests', 'm365_decision_queue', 'm365_oauth_states', 'm365_sync_state'] LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
    EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO pmis_reset_owner', t);
  END LOOP;
END $$;

-- Row-level security (9178 pattern): closed to the app role by grants AND by RLS.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['m365_file_links', 'm365_file_events', 'm365_connection_tests', 'm365_decision_queue', 'm365_oauth_states', 'm365_sync_state'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_definer ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_definer ON public.%I TO pmis_definer, pmis_identity_owner, pmis_reset_owner USING (true) WITH CHECK (true)', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM %s', t,
        (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
    END IF;
  END LOOP;
END $$;

-- Explicit ENABLE/FORCE per table: the static RLS coverage guard reads literal ALTER TABLE
-- statements (a bare EXECUTE-format loop marks ENABLE only). Idempotent; same end state as above.
ALTER TABLE public.m365_file_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.m365_file_links FORCE ROW LEVEL SECURITY;
ALTER TABLE public.m365_file_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.m365_file_events FORCE ROW LEVEL SECURITY;
ALTER TABLE public.m365_connection_tests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.m365_connection_tests FORCE ROW LEVEL SECURITY;
ALTER TABLE public.m365_decision_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.m365_decision_queue FORCE ROW LEVEL SECURITY;
ALTER TABLE public.m365_oauth_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.m365_oauth_states FORCE ROW LEVEL SECURITY;
ALTER TABLE public.m365_sync_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.m365_sync_state FORCE ROW LEVEL SECURITY;

-- Trigger: a new meeting decision queues a decision-document upload for every enabled
-- SharePoint/OneDrive kind whose admin turned auto_link_on_decision on. Off kinds queue nothing.
CREATE OR REPLACE FUNCTION public.m365_decision_enqueue() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO public.m365_decision_queue (kind, decision_id, meeting_id)
  SELECT s.kind, NEW.id, NEW.meeting_id
    FROM public.ext_integration_settings s
   WHERE s.kind IN ('sharepoint', 'onedrive')
     AND s.enabled
     AND COALESCE((s.config->>'auto_link_on_decision')::boolean, false)
  ON CONFLICT (kind, decision_id) DO NOTHING;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS a_m365_decision_enqueue ON public.connect_meeting_decisions;
CREATE TRIGGER a_m365_decision_enqueue AFTER INSERT ON public.connect_meeting_decisions
  FOR EACH ROW EXECUTE FUNCTION public.m365_decision_enqueue();

CREATE OR REPLACE FUNCTION public.m365_file_link_json(p public.m365_file_links) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'kind', p.kind, 'drive_id', p.drive_id, 'item_id', p.item_id,
    'name', p.name, 'web_url', p.web_url, 'entity_type', p.entity_type, 'local_id', p.local_id,
    'relation', p.relation, 'created_by', p.created_by, 'created_at', p.created_at, 'updated_at', p.updated_at)
$$;

CREATE OR REPLACE FUNCTION public.m365_require_kind(p_kind text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_kind NOT IN ('sharepoint', 'onedrive') THEN PERFORM public.wf_err('not_found'); END IF;
END $$;

-- The scheduled m365_files job (no person) may run the queue doors; everyone else needs
-- the integration write right. Dedup identity for a decision document is (kind, decision_id)
-- in the queue and (kind, item_id, entity_type, local_id) in links: one document per decision
-- per kind, reprocessing replaces the same file, never duplicates it.
CREATE OR REPLACE FUNCTION public.m365_require_write_or_job() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') = 'm365_files' THEN RETURN; END IF;
  PERFORM public.ext_require_write();
END $$;

-- Server-only door for the signed m365_files job: the API reads config + encrypted secret
-- to process the decision queue automatically after activation (no manual process button).
CREATE OR REPLACE FUNCTION public.m365_job_setting(p_kind text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'm365_files' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed m365_files job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.m365_require_kind(p_kind);
  RETURN (SELECT jsonb_build_object('kind', p_kind, 'enabled', public.ext_enabled(p_kind),
    'config', COALESCE(s.config, '{}'::jsonb), 'secret_enc', s.secret_enc)
  FROM (SELECT 1) one LEFT JOIN public.ext_integration_settings s ON s.kind = p_kind);
END $$;

CREATE OR REPLACE FUNCTION public.m365_oauth_state_create(p_kind text, p_state_hash text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.m365_oauth_states%ROWTYPE;
BEGIN
  PERFORM public.m365_require_kind(p_kind);
  PERFORM public.ext_require_write();
  PERFORM public.calc_require_reason(p_reason);
  DELETE FROM public.m365_oauth_states WHERE expires_at < now() OR used_at IS NOT NULL;
  INSERT INTO public.m365_oauth_states (kind, state_hash, created_by, expires_at)
  VALUES (p_kind, p_state_hash, public.app_actor(), now() + interval '10 minutes')
  RETURNING * INTO row;
  PERFORM public.ext_audit('m365_oauth_start', 'ext_integration_setting', p_kind, NULL,
    jsonb_build_object('expires_at', row.expires_at), btrim(p_reason));
  RETURN jsonb_build_object('kind', p_kind, 'expires_at', row.expires_at);
END $$;

CREATE OR REPLACE FUNCTION public.m365_oauth_state_consume(p_kind text, p_state_hash text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.m365_oauth_states%ROWTYPE;
BEGIN
  PERFORM public.m365_require_kind(p_kind);
  PERFORM public.ext_require_write();
  UPDATE public.m365_oauth_states SET used_at = now()
   WHERE kind = p_kind AND state_hash = p_state_hash AND used_at IS NULL AND expires_at > now()
   RETURNING * INTO row;
  IF NOT FOUND THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'The OAuth state is unknown, expired or already used. Start the connection again.'));
  END IF;
  RETURN jsonb_build_object('kind', p_kind, 'consumed', true);
END $$;

-- Server-only link save: the API fetched the item from Graph first; re-linking updates, never duplicates.
CREATE OR REPLACE FUNCTION public.m365_file_link_save(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.m365_file_links%ROWTYPE;
BEGIN
  PERFORM public.m365_require_kind(p_json->>'kind');
  PERFORM public.ext_require_enabled(p_json->>'kind');
  PERFORM public.m365_require_write_or_job();
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.m365_file_links (kind, drive_id, item_id, name, web_url, entity_type, local_id, relation, created_by)
  VALUES (p_json->>'kind', NULLIF(p_json->>'drive_id', ''), btrim(p_json->>'item_id'),
          COALESCE(p_json->>'name', ''), NULLIF(p_json->>'web_url', ''),
          p_json->>'entity_type', btrim(p_json->>'local_id'),
          COALESCE(NULLIF(btrim(p_json->>'relation'), ''), 'document'), public.app_actor())
  ON CONFLICT (kind, item_id, entity_type, local_id) DO UPDATE
     SET drive_id = EXCLUDED.drive_id, name = EXCLUDED.name, web_url = EXCLUDED.web_url,
         relation = EXCLUDED.relation, updated_at = now()
  RETURNING * INTO row;
  PERFORM public.ext_audit('m365_file_link_save', 'm365_file_link', row.id::text, NULL,
    jsonb_build_object('kind', row.kind, 'entity_type', row.entity_type, 'local_id', row.local_id,
                       'item_id', row.item_id, 'name', row.name), btrim(p_reason));
  RETURN public.m365_file_link_json(row);
END $$;

CREATE OR REPLACE FUNCTION public.m365_file_links_json(p_kind text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.m365_require_kind(p_kind);
  PERFORM public.ext_require_read();
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(public.m365_file_link_json(l) ORDER BY l.created_at DESC)
    FROM (SELECT * FROM public.m365_file_links WHERE kind = p_kind ORDER BY created_at DESC LIMIT 200) l),
    '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.m365_file_link_delete(p_kind text, p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.m365_file_links%ROWTYPE;
BEGIN
  PERFORM public.m365_require_kind(p_kind);
  PERFORM public.ext_require_write();
  PERFORM public.calc_require_reason(p_reason);
  DELETE FROM public.m365_file_links WHERE id = p_id AND kind = p_kind RETURNING * INTO row;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_audit('m365_file_link_delete', 'm365_file_link', row.id::text,
    public.m365_file_link_json(row), NULL, btrim(p_reason));
  RETURN jsonb_build_object('deleted', true, 'id', row.id);
END $$;

-- Server-only operation log: one row per Graph file/permission/sharing operation.
CREATE OR REPLACE FUNCTION public.m365_file_event_record(p_json jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.m365_file_events%ROWTYPE;
BEGIN
  PERFORM public.m365_require_kind(p_json->>'kind');
  PERFORM public.m365_require_write_or_job();
  INSERT INTO public.m365_file_events (kind, operation, status, item_id, drive_id, detail, error, actor_id)
  VALUES (p_json->>'kind', btrim(p_json->>'operation'),
          CASE WHEN p_json->>'status' = 'failed' THEN 'failed' ELSE 'ok' END,
          NULLIF(p_json->>'item_id', ''), NULLIF(p_json->>'drive_id', ''),
          COALESCE(p_json->'detail', '{}'::jsonb), NULLIF(p_json->>'error', ''), public.app_actor())
  RETURNING * INTO row;
  RETURN jsonb_build_object('id', row.id, 'kind', row.kind, 'operation', row.operation, 'status', row.status);
END $$;

CREATE OR REPLACE FUNCTION public.m365_file_events_json(p_kind text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.m365_require_kind(p_kind);
  PERFORM public.ext_require_read();
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'operation', e.operation,
      'status', e.status, 'item_id', e.item_id, 'drive_id', e.drive_id, 'detail', e.detail,
      'error', e.error, 'created_at', e.created_at) ORDER BY e.created_at DESC)
    FROM (SELECT * FROM public.m365_file_events WHERE kind = p_kind ORDER BY created_at DESC LIMIT 200) e),
    '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.m365_sync_state_json(p_kind text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.m365_require_kind(p_kind);
  PERFORM public.m365_require_write_or_job();
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('item_id', x.item_id, 'drive_id', x.drive_id, 'name', x.name,
      'path', x.path, 'size', x.size, 'etag', x.etag, 'modified_at', x.modified_at,
      'synced_at', x.synced_at) ORDER BY x.path)
    FROM (SELECT * FROM public.m365_sync_state WHERE kind = p_kind ORDER BY path LIMIT 1000) x),
    '[]'::jsonb));
END $$;

-- Server-only sync state save: the API scanned the library first; re-syncing updates, never duplicates.
CREATE OR REPLACE FUNCTION public.m365_sync_state_save(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.m365_sync_state%ROWTYPE;
BEGIN
  PERFORM public.m365_require_kind(p_json->>'kind');
  PERFORM public.ext_require_enabled(p_json->>'kind');
  PERFORM public.m365_require_write_or_job();
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.m365_sync_state (kind, drive_id, item_id, name, path, size, etag, modified_at, synced_at)
  VALUES (p_json->>'kind', NULLIF(p_json->>'drive_id', ''), btrim(p_json->>'item_id'),
          COALESCE(p_json->>'name', ''), COALESCE(p_json->>'path', ''),
          NULLIF(p_json->>'size', '')::bigint, NULLIF(p_json->>'etag', ''),
          NULLIF(p_json->>'modified_at', '')::timestamptz, now())
  ON CONFLICT (kind, item_id) DO UPDATE
     SET drive_id = EXCLUDED.drive_id, name = EXCLUDED.name, path = EXCLUDED.path,
         size = EXCLUDED.size, etag = EXCLUDED.etag, modified_at = EXCLUDED.modified_at,
         synced_at = now()
  RETURNING * INTO row;
  RETURN jsonb_build_object('id', row.id, 'kind', row.kind, 'item_id', row.item_id, 'synced_at', row.synced_at);
END $$;

CREATE OR REPLACE FUNCTION public.m365_sync_state_delete(p_kind text, p_item_id text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.m365_require_kind(p_kind);
  PERFORM public.m365_require_write_or_job();
  PERFORM public.calc_require_reason(p_reason);
  DELETE FROM public.m365_sync_state WHERE kind = p_kind AND item_id = btrim(p_item_id);
  RETURN jsonb_build_object('deleted', true, 'kind', p_kind, 'item_id', btrim(p_item_id));
END $$;

-- Connection test result (admin): recorded whether it passed or failed, with the reason audited.
CREATE OR REPLACE FUNCTION public.m365_connection_test_record(p_kind text, p_ok boolean, p_detail jsonb, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.m365_connection_tests%ROWTYPE;
BEGIN
  PERFORM public.m365_require_kind(p_kind);
  PERFORM public.ext_require_write();
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.m365_connection_tests (kind, ok, detail, tested_by)
  VALUES (p_kind, p_ok, COALESCE(p_detail, '{}'::jsonb), public.app_actor())
  RETURNING * INTO row;
  PERFORM public.ext_audit('m365_connection_test', 'ext_integration_setting', p_kind, NULL,
    jsonb_build_object('ok', p_ok, 'detail', row.detail), btrim(p_reason));
  RETURN jsonb_build_object('kind', p_kind, 'ok', row.ok, 'detail', row.detail, 'tested_at', row.created_at);
END $$;

CREATE OR REPLACE FUNCTION public.m365_connection_status_json(p_kind text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.m365_connection_tests%ROWTYPE;
BEGIN
  PERFORM public.m365_require_kind(p_kind);
  PERFORM public.ext_require_read();
  SELECT * INTO row FROM public.m365_connection_tests WHERE kind = p_kind ORDER BY created_at DESC LIMIT 1;
  RETURN jsonb_build_object('kind', p_kind, 'enabled', public.ext_enabled(p_kind),
    'last_test', CASE WHEN row.id IS NULL THEN NULL ELSE
      jsonb_build_object('ok', row.ok, 'detail', row.detail, 'tested_at', row.created_at) END);
END $$;

-- The decision the API turns into a document (write right required; the document leaves the system).
CREATE OR REPLACE FUNCTION public.m365_decision_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.connect_meeting_decisions%ROWTYPE;
BEGIN
  PERFORM public.m365_require_write_or_job();
  SELECT * INTO row FROM public.connect_meeting_decisions WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('id', row.id, 'meeting_id', row.meeting_id, 'position', row.position,
    'body', row.body, 'task_id', row.task_id, 'created_by', row.created_by, 'created_at', row.created_at);
END $$;

CREATE OR REPLACE FUNCTION public.m365_decision_queue_json(p_kind text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.m365_require_kind(p_kind);
  PERFORM public.ext_require_enabled(p_kind);
  PERFORM public.m365_require_write_or_job();
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', q.id, 'decision_id', q.decision_id,
      'meeting_id', q.meeting_id, 'status', q.status, 'created_at', q.created_at) ORDER BY q.created_at)
    FROM (SELECT * FROM public.m365_decision_queue
           WHERE kind = p_kind AND status IN ('pending', 'failed') AND attempts < 5 ORDER BY created_at LIMIT 100) q),
    '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.m365_decision_queue_mark(p_id uuid, p_status text, p_note text, p_link_id uuid)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.m365_decision_queue%ROWTYPE;
BEGIN
  PERFORM public.m365_require_write_or_job();
  IF p_status NOT IN ('done', 'failed') THEN PERFORM public.wf_err('validation_failed'); END IF;
  UPDATE public.m365_decision_queue
     SET status = p_status, note = left(p_note, 1000), link_id = p_link_id, processed_at = now(),
         attempts = attempts + 1
   WHERE id = p_id RETURNING * INTO row;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_audit('m365_decision_queue_mark', 'm365_decision_queue', row.id::text, NULL,
    jsonb_build_object('kind', row.kind, 'decision_id', row.decision_id, 'status', row.status),
    'Decision document queue result.');
  RETURN jsonb_build_object('id', row.id, 'status', row.status);
END $$;

-- Data reset: KEEP (integration configuration, file links and operation history are organisation records).
DO $$
DECLARE def text; marker text := '''api_tokens'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('m365_file_links' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no api_tokens row to patch'; END IF;
    EXECUTE replace(def, marker, marker
      || '''m365_file_links'', ''m365_file_events'', ''m365_connection_tests'', ''m365_decision_queue'', ''m365_oauth_states'', ''m365_sync_state'', ');
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['m365_decision_enqueue()', 'm365_file_link_json(m365_file_links)',
      'm365_require_kind(text)', 'm365_file_link_save(jsonb,text)', 'm365_file_links_json(text)',
      'm365_file_link_delete(text,uuid,text)', 'm365_file_event_record(jsonb)', 'm365_file_events_json(text)',
      'm365_connection_test_record(text,boolean,jsonb,text)', 'm365_connection_status_json(text)',
      'm365_decision_get(uuid)', 'm365_decision_queue_json(text)',
      'm365_decision_queue_mark(uuid,text,text,uuid)', 'm365_require_write_or_job()',
      'm365_job_setting(text)', 'm365_oauth_state_create(text,text,text)',
      'm365_oauth_state_consume(text,text)', 'm365_sync_state_json(text)',
      'm365_sync_state_save(jsonb,text)', 'm365_sync_state_delete(text,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  GRANT EXECUTE ON FUNCTION ext_enabled(text), ext_require_enabled(text), ext_require_read(), ext_require_write(),
    ext_audit(text, text, text, jsonb, jsonb, text), wf_err(text, jsonb) TO pmis_definer;
  GRANT EXECUTE ON FUNCTION app_has_permission(uuid, text, "PermissionAction"),
    app_actor_is_admin(text, "PermissionAction", integer[]), calc_require_admin(text, boolean),
    calc_require_reason(text), wf_err(text, jsonb) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION m365_file_link_save(jsonb, text), m365_file_links_json(text),
      m365_file_link_delete(text, uuid, text), m365_file_event_record(jsonb), m365_file_events_json(text),
      m365_connection_test_record(text, boolean, jsonb, text), m365_connection_status_json(text),
      m365_decision_get(uuid), m365_decision_queue_json(text),
      m365_decision_queue_mark(uuid, text, text, uuid),
      m365_job_setting(text), m365_oauth_state_create(text, text, text),
      m365_oauth_state_consume(text, text), m365_sync_state_json(text),
      m365_sync_state_save(jsonb, text), m365_sync_state_delete(text, text, text)
      TO pmis_app;
  END IF;
END $$;

-- Scheduled decision-queue pass: seeded ON (the kind toggle + auto_link_on_decision are the
-- activation decision; an admin can still switch this loop off in Logs > Job runs).
INSERT INTO public.job_registry (code, label_en, label_ar, cadence) VALUES
  ('m365_files', 'SharePoint/OneDrive decision documents', 'وثائق قرارات SharePoint/OneDrive', 'hourly')
ON CONFLICT (code) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('m365_files_sharepoint_onedrive_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'm365_files_sharepoint_onedrive',
          'tables', jsonb_build_array('m365_file_links', 'm365_file_events',
                                      'm365_connection_tests', 'm365_decision_queue', 'm365_oauth_states', 'm365_sync_state')),
        'External integration kinds sharepoint and onedrive (migration 9984).');
