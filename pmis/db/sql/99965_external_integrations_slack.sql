-- 99965_external_integrations_slack: Slack as an external integration kind (off by default).
-- Mirror: db/sql/99965_external_integrations_slack.sql (kept identical to prisma/migrations/99965_external_integrations_slack/migration.sql).
--
-- WHAT THIS CHANGES. Slack joins the external integrations (migration 4296) as kind 'slack', complete
-- for activation only: a System Admin enters the data in Settings, tests, and flips the toggle.
--   * Settings: 'slack' joins the kind list (display order 7). Config: channel, workspace_name,
--     notify_on (the framework catalogue, including decision_recorded and decision_approved),
--     message_format, optional API base_url, OAuth client id / redirect URI / scopes. The secret is
--     one JSON envelope, stored encrypted and never returned: {"webhook_url", "bot_token?",
--     "signing_secret?", "client_secret?"}. Enabling needs the channel (service check) and the
--     secret (existing ext_setting_save rule, 422 naming the missing field).
--   * OAuth: the admin starts the flow in Settings (signed, expiring, single-use state recorded as a
--     slack_messages row); the public callback exchanges the code and stores the bot token encrypted
--     through the signed slack_oauth job door (slack_oauth_store), which also merges the workspace
--     identity into config and audits. No token is ever returned or logged.
--   * Connection test: every test is recorded (slack_connection_record); the API calls auth.test and
--     checks the configured channel when a bot token exists, and says plainly when only the webhook
--     URL could be checked.
--   * Messages both ways: outbound notify (Block Kit or text; bot chat.postMessage with channel and
--     thread replies, else the incoming webhook), channel list, inbound Events API (v0 signature,
--     url_verification, link_shared unfurl, dedup bound to the signed bytes) and signed interactions
--     (shortcuts and block actions captured in the log with an ephemeral acknowledgement).
--   * Decision link through the one notify framework: decision_recorded / decision_approved are
--     catalogue events of the shared notify point (dedup identity decision:<id>), and a trigger on
--     connect_meeting_decisions queues decision_recorded once when the kind is enabled and the event
--     is in notify_on. The committee bridge calls the same notify point; there is no parallel path.
--   * Queue: queued outbound rows drain automatically (the API scheduler every minute as the signed
--     slack_dispatch job, plus an admin dispatch door); a failure requeues until 3 attempts, then
--     stays failed with its reason. No button press is part of activation.
--   * Links: slack_messages rows link through entity_type + local_id (task, record, site, contractor,
--     invoice, document, decision, meeting). dedup_key UNIQUE; external_id holds the Slack ts.
--   * The Alerts > Outbound chat destination (N-094, this carrier) is NOT changed: it posts
--     notification titles only. This kind is the full Slack integration.
-- Renumbered from 9621 to 99971 on 2026-12-22, then to 99965 on 2026-12-23: #4052 merged the narrower Slack kind as 9986, so
-- this full kind sorts after 9986 and its function definitions are final (before the 9998 definer
-- patch in lexicographic order). Additive and safe to repeat over 9986:
-- the settings-kind CHECK is rebuilt additively from the kinds already present plus 'slack', and
-- ext_settings_json() / ext_setting_save() are patched from pg_get_functiondef() (9611 style), so
-- no kind added by another migration is ever dropped.

-- The settings-kind CHECK, rebuilt additively: every kind already allowed stays allowed, 'slack' is added.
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
  IF NOT ('slack' = ANY(kinds)) THEN kinds := array_append(kinds, 'slack'); END IF;
  EXECUTE format('ALTER TABLE public.ext_integration_settings ADD CONSTRAINT ext_integration_settings_kind_check CHECK (kind IN (%s))',
    (SELECT string_agg(quote_literal(k), ', ') FROM unnest(kinds) AS k));
END $$;

-- ext_settings_json(): add ('slack', 7) to the kind list (patched from the live definition, 9611 style).
DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.ext_settings_json()'::regprocedure);
  IF position('''slack''' IN d) = 0 THEN
    IF position('(''release'', 5)' IN d) = 0 THEN
      RAISE EXCEPTION 'ext_settings_json: the release entry to patch was not found';
    END IF;
    EXECUTE replace(d, '(''release'', 5)', '(''release'', 5), (''slack'', 7)');
  END IF;
END $$;

-- ext_setting_save(): accept 'slack' (patched from the live definition, 9611 style).
DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.ext_setting_save(text,boolean,jsonb,text,boolean,text)'::regprocedure);
  IF position('''slack''' IN d) = 0 THEN
    IF position('''scim'', ''esign''' IN d) = 0 THEN
      RAISE EXCEPTION 'ext_setting_save: the kind list to patch was not found';
    END IF;
    EXECUTE replace(d, '''scim'', ''esign''', '''slack'', ''scim'', ''esign''');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.slack_messages (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  direction    text NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  channel      text NOT NULL CHECK (char_length(btrim(channel)) BETWEEN 1 AND 200),
  workspace_name text,
  entity_type  text CHECK (entity_type IN ('task', 'record', 'site', 'contractor', 'invoice', 'document', 'decision', 'meeting')),
  local_id     text CHECK (local_id IS NULL OR char_length(btrim(local_id)) BETWEEN 1 AND 200),
  external_id  text,
  event_type   text NOT NULL CHECK (char_length(btrim(event_type)) BETWEEN 1 AND 120),
  title        text NOT NULL DEFAULT '' CHECK (char_length(title) <= 300),
  text         text NOT NULL DEFAULT '' CHECK (char_length(text) <= 2000),
  status       text NOT NULL DEFAULT 'queued'
               CHECK (status IN ('queued', 'received', 'processed', 'sent', 'failed', 'conflict')),
  dedup_key    text NOT NULL UNIQUE CHECK (char_length(btrim(dedup_key)) BETWEEN 1 AND 512),
  payload      jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  note         text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);
CREATE INDEX IF NOT EXISTS slack_messages_channel_idx ON public.slack_messages (channel, created_at DESC);
CREATE INDEX IF NOT EXISTS slack_messages_entity_idx ON public.slack_messages (entity_type, local_id);
CREATE INDEX IF NOT EXISTS slack_messages_queue_idx ON public.slack_messages (status, created_at) WHERE direction = 'outbound';

-- 9986 created slack_messages without the decision/meeting entity types; widen the check.
DO $$
BEGIN
  ALTER TABLE public.slack_messages DROP CONSTRAINT IF EXISTS slack_messages_entity_type_check;
  ALTER TABLE public.slack_messages ADD CONSTRAINT slack_messages_entity_type_check
    CHECK (entity_type IN ('task', 'record', 'site', 'contractor', 'invoice', 'document', 'decision', 'meeting'));
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['slack_messages'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS b_%s_guarded ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER b_%s_guarded BEFORE INSERT OR UPDATE OR DELETE ON public.%I '
      'FOR EACH ROW EXECUTE FUNCTION public.ext_guarded()', t, t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
    EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO pmis_reset_owner', t);
  END LOOP;
END $$;

-- Row-level security (9178 pattern): the table is closed to pmis_app by grants AND by RLS.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['slack_messages'] LOOP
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
ALTER TABLE public.slack_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.slack_messages FORCE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.slack_config() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT COALESCE((SELECT s.config FROM public.ext_integration_settings s WHERE s.kind = 'slack'), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION public.slack_message_json(p public.slack_messages) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'direction', p.direction, 'channel', p.channel,
    'workspace_name', p.workspace_name, 'entity_type', p.entity_type, 'local_id', p.local_id,
    'external_id', p.external_id, 'event_type', p.event_type, 'title', p.title, 'text', p.text,
    'status', p.status, 'note', p.note, 'created_at', p.created_at, 'processed_at', p.processed_at)
$$;

-- Server-only outbound record (System Admin): the API then posts to Slack and marks the result.
-- A dedup_key that already exists returns the existing row with duplicate=true and posts nothing
-- twice: one decision event, one identity, one message.
CREATE OR REPLACE FUNCTION public.slack_message_create(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.slack_messages%ROWTYPE;
BEGIN
  PERFORM public.ext_require_enabled('slack');
  PERFORM public.ext_require_write();
  PERFORM public.calc_require_reason(p_reason);
  IF NULLIF(btrim(COALESCE(p_json->>'channel', '')), '') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A channel is required.'));
  END IF;
  IF NULLIF(btrim(COALESCE(p_json->>'dedup_key', '')), '') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A dedup key is required.'));
  END IF;
  INSERT INTO public.slack_messages (direction, channel, workspace_name, entity_type, local_id, event_type,
    title, text, dedup_key, payload)
  VALUES ('outbound', btrim(p_json->>'channel'), NULLIF(btrim(COALESCE(p_json->>'workspace_name', '')), ''),
          NULLIF(p_json->>'entity_type', ''), NULLIF(btrim(COALESCE(p_json->>'local_id', '')), ''),
          COALESCE(NULLIF(btrim(p_json->>'event_type'), ''), 'notify'),
          left(COALESCE(p_json->>'title', ''), 300), left(COALESCE(p_json->>'text', ''), 2000),
          btrim(p_json->>'dedup_key'), COALESCE(p_json->'payload', '{}'::jsonb))
  ON CONFLICT (dedup_key) DO NOTHING RETURNING * INTO row;
  IF row.id IS NULL THEN
    SELECT * INTO row FROM public.slack_messages WHERE dedup_key = btrim(p_json->>'dedup_key');
    RETURN public.slack_message_json(row) || jsonb_build_object('duplicate', true);
  END IF;
  PERFORM public.ext_audit('slack_message_create', 'slack_message', row.id::text, NULL,
    jsonb_build_object('channel', row.channel, 'event_type', row.event_type,
                       'entity_type', row.entity_type, 'local_id', row.local_id), btrim(p_reason));
  RETURN public.slack_message_json(row) || jsonb_build_object('duplicate', false);
END $$;

-- Server-only: records the provider send result (the API made the call with the stored secret).
CREATE OR REPLACE FUNCTION public.slack_message_mark(p_id uuid, p_status text, p_note text, p_external_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.slack_messages%ROWTYPE;
BEGIN
  PERFORM public.ext_require_write();  -- in-DB proof: the signed-in actor may write integrations (admin check inside the database)
  IF p_status NOT IN ('sent', 'failed') THEN PERFORM public.wf_err('validation_failed'); END IF;
  UPDATE public.slack_messages SET status = p_status, note = p_note,
    external_id = COALESCE(NULLIF(btrim(COALESCE(p_external_id, '')), ''), external_id),
    processed_at = now()
   WHERE id = p_id RETURNING * INTO row;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_audit('slack_message_mark', 'slack_message', row.id::text, NULL,
    jsonb_build_object('status', row.status, 'note', p_note), 'Channel chat send result.');
  RETURN public.slack_message_json(row);
END $$;

-- Connection test / OAuth start record (System Admin only): every test is recorded, pass or fail,
-- and an OAuth start records its single-use state nonce as the dedup key.
CREATE OR REPLACE FUNCTION public.slack_connection_record(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.slack_messages%ROWTYPE; cfg jsonb := public.slack_config();
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.slack_messages (direction, channel, workspace_name, event_type, title, text,
    status, dedup_key, payload, note, processed_at)
  VALUES ('outbound', COALESCE(NULLIF(btrim(p_json->>'channel'), ''), NULLIF(cfg->>'channel', ''), 'unknown'),
          NULLIF(cfg->>'workspace_name', ''),
          COALESCE(NULLIF(btrim(p_json->>'event_type'), ''), 'connection_test'),
          left(COALESCE(p_json->>'title', 'Connection test'), 300), '',
          CASE WHEN COALESCE(p_json->>'status', '') IN ('sent', 'failed', 'queued', 'processed')
               THEN p_json->>'status' ELSE 'processed' END,
          COALESCE(NULLIF(btrim(p_json->>'dedup_key'), ''), 'connection_test:' || gen_random_uuid()::text),
          COALESCE(p_json->'detail', '{}'::jsonb), NULLIF(p_json->>'note', ''), now())
  ON CONFLICT (dedup_key) DO NOTHING RETURNING * INTO row;
  IF row.id IS NULL THEN
    SELECT * INTO row FROM public.slack_messages WHERE dedup_key = btrim(p_json->>'dedup_key');
    RETURN public.slack_message_json(row) || jsonb_build_object('duplicate', true);
  END IF;
  PERFORM public.ext_audit('slack_connection_record', 'slack_message', row.id::text, NULL,
    jsonb_build_object('event_type', row.event_type, 'status', row.status), btrim(p_reason));
  RETURN public.slack_message_json(row) || jsonb_build_object('duplicate', false);
END $$;

-- OAuth store (signed slack_oauth job only): the API exchanged the code; the bot token arrives
-- already encrypted inside the new secret envelope. The state nonce must be a queued start row and
-- is consumed here, so a replayed callback stores nothing twice.
CREATE OR REPLACE FUNCTION public.slack_oauth_store(p_json jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.ext_integration_settings%ROWTYPE; start_row public.slack_messages%ROWTYPE;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'slack_oauth' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed slack_oauth job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_require_enabled('slack');
  IF NULLIF(btrim(COALESCE(p_json->>'secret_enc', '')), '') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'An encrypted secret is required.'));
  END IF;
  UPDATE public.slack_messages SET status = 'processed', note = 'OAuth connected.', processed_at = now()
   WHERE dedup_key = 'oauth_state:' || COALESCE(p_json->>'state_nonce', '') AND status = 'queued'
   RETURNING * INTO start_row;
  IF start_row.id IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The OAuth state is unknown or already used.'));
  END IF;
  UPDATE public.ext_integration_settings SET
    secret_enc = p_json->>'secret_enc',
    config = config || jsonb_strip_nulls(jsonb_build_object(
      'workspace_name', NULLIF(btrim(COALESCE(p_json->>'workspace_name', '')), ''),
      'team_id', NULLIF(btrim(COALESCE(p_json->>'team_id', '')), ''),
      'bot_user_id', NULLIF(btrim(COALESCE(p_json->>'bot_user_id', '')), ''))),
    version = version + 1, updated_at = now()
   WHERE kind = 'slack' RETURNING * INTO cur;
  IF cur.kind IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_audit('slack_oauth_store', 'ext_integration_setting', 'slack', NULL,
    jsonb_build_object('workspace_name', cur.config->>'workspace_name', 'team_id', cur.config->>'team_id'),
    'OAuth bot token stored encrypted.');
  RETURN jsonb_build_object('ok', true, 'workspace_name', cur.config->>'workspace_name',
    'team_id', cur.config->>'team_id', 'enabled', cur.enabled);
END $$;

-- Queued outbound rows for the dispatch door: the System Admin button, or the signed
-- slack_dispatch scheduler job (every minute; activation alone is enough). Failed rows retry
-- until 3 attempts (payload.attempts), then stay failed with the reason.
CREATE OR REPLACE FUNCTION public.slack_queued(p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'slack_dispatch' THEN
    PERFORM public.calc_require_admin('admin.settings', true);
  END IF;
  RETURN jsonb_build_object('messages', COALESCE((
    SELECT jsonb_agg(public.slack_message_json(x) || jsonb_build_object('payload', x.payload) ORDER BY x.created_at)
      FROM (SELECT * FROM public.slack_messages WHERE direction = 'outbound'
              AND event_type NOT IN ('connection_test', 'oauth_start')
              AND (status = 'queued'
                   OR (status = 'failed' AND COALESCE((payload->>'attempts')::integer, 0) < 3
                       AND processed_at < now() - interval '1 minute'))
            ORDER BY created_at LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 200))) x), '[]'::jsonb));
END $$;

-- Dispatch mark: a failure requeues until 3 attempts, then stays failed. Signed job or admin.
DROP FUNCTION IF EXISTS public.slack_message_mark_job(uuid, text, text, text);
CREATE OR REPLACE FUNCTION public.slack_message_mark_job(p_id uuid, p_status text, p_note text, p_external_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.slack_messages%ROWTYPE; v_attempts integer;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'slack_dispatch' THEN
    PERFORM public.calc_require_admin('admin.settings', true);
  END IF;
  IF p_status NOT IN ('sent', 'failed') THEN PERFORM public.wf_err('validation_failed'); END IF;
  SELECT COALESCE((payload->>'attempts')::integer, 0) + 1 INTO v_attempts
    FROM public.slack_messages WHERE id = p_id;
  UPDATE public.slack_messages SET
    status = CASE WHEN p_status = 'failed' AND v_attempts < 3 THEN 'queued' ELSE p_status END,
    note = p_note, processed_at = now(),
    external_id = COALESCE(NULLIF(btrim(COALESCE(p_external_id, '')), ''), external_id),
    payload = payload || jsonb_build_object('attempts', v_attempts)
   WHERE id = p_id RETURNING * INTO row;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_audit('slack_message_dispatch', 'slack_message', row.id::text, NULL,
    jsonb_build_object('status', row.status, 'attempts', v_attempts, 'note', p_note),
    'Channel chat dispatch.');
  RETURN public.slack_message_json(row);
END $$;

-- Queue one outbound message from a trigger; never breaks the write that fired it.
CREATE OR REPLACE FUNCTION public.slack_queue_event(p_event text, p_dedup text, p_title text, p_text text,
  p_entity text, p_local text, p_payload jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.slack_config(); notify jsonb := cfg->'notify_on';
BEGIN
  IF NOT public.ext_enabled('slack') THEN RETURN; END IF;
  IF notify IS NOT NULL AND jsonb_typeof(notify) = 'array'
     AND NOT (notify @> jsonb_build_array(p_event)) THEN RETURN; END IF;
  BEGIN
    INSERT INTO public.slack_messages (direction, channel, workspace_name, entity_type, local_id,
      event_type, title, text, status, dedup_key, payload)
    VALUES ('outbound', COALESCE(NULLIF(cfg->>'channel', ''), 'unknown'),
      NULLIF(cfg->>'workspace_name', ''), NULLIF(p_entity, ''), NULLIF(p_local, ''), p_event,
      left(p_title, 300), left(p_text, 2000), 'queued', p_dedup, COALESCE(p_payload, '{}'::jsonb))
    ON CONFLICT (dedup_key) DO NOTHING;
  EXCEPTION WHEN insufficient_privilege THEN
    RETURN; -- the guarded table refused outside its doors; the source write still stands
  END;
END $$;

-- Decision recorded, through the one notify framework: one queued row with the dedup identity
-- decision_recorded:decision:<id>; the scheduler delivers it. The committee bridge raises
-- decision_approved through the same notify point with the same identity shape.
CREATE OR REPLACE FUNCTION public.slack_decision_event() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_title text;
BEGIN
  SELECT title INTO v_title FROM public.connect_meetings WHERE id = NEW.meeting_id;
  PERFORM public.slack_queue_event('decision_recorded', 'decision_recorded:decision:' || NEW.id::text,
    COALESCE(v_title, 'Meeting') || ' — decision ' || NEW.position::text, NEW.body,
    'decision', NEW.id::text,
    jsonb_build_object('decision_id', NEW.id, 'meeting_id', NEW.meeting_id, 'position', NEW.position));
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS slack_decision_event_trg ON public.connect_meeting_decisions;
CREATE TRIGGER slack_decision_event_trg AFTER INSERT ON public.connect_meeting_decisions
  FOR EACH ROW EXECUTE FUNCTION public.slack_decision_event();

-- Server-only inbound door: the API verified the Slack signature first. A redelivery is a duplicate,
-- never processed twice; an event naming a local record that does not exist is recorded, never lost.
CREATE OR REPLACE FUNCTION public.slack_event_inbound(p_json jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  ev public.slack_messages%ROWTYPE;
  v_entity text := NULLIF(p_json->>'entity_type', '');
  v_local text := NULLIF(btrim(COALESCE(p_json->>'local_id', '')), '');
  v_found boolean := false;
  v_note text;
BEGIN
  -- Door rule: a public inbound door runs only as its signed job; the API verifies the signature before calling.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'slack_inbound' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed slack_inbound job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_require_enabled('slack');
  INSERT INTO public.slack_messages (direction, channel, workspace_name, entity_type, local_id, event_type,
    title, text, status, dedup_key, payload)
  VALUES ('inbound', COALESCE(NULLIF(btrim(p_json->>'channel'), ''), 'unknown'),
          NULLIF(btrim(COALESCE(p_json->>'workspace_name', '')), ''), v_entity, v_local,
          COALESCE(NULLIF(btrim(p_json->>'event_type'), ''), 'message'),
          left(COALESCE(p_json->>'title', ''), 300), left(COALESCE(p_json->>'text', ''), 2000),
          'received', btrim(p_json->>'dedup_key'), COALESCE(p_json->'payload', '{}'::jsonb))
  ON CONFLICT (dedup_key) DO NOTHING RETURNING * INTO ev;
  IF ev.id IS NULL THEN RETURN jsonb_build_object('duplicate', true); END IF;
  IF v_entity IS NOT NULL AND v_local IS NOT NULL THEN
    IF v_entity = 'task' THEN
      SELECT EXISTS (SELECT 1 FROM public.task_instances WHERE id::text = v_local) INTO v_found;
    ELSIF v_entity = 'site' THEN
      SELECT EXISTS (SELECT 1 FROM public.sites WHERE id::text = v_local) INTO v_found;
    ELSIF v_entity = 'record' THEN
      SELECT EXISTS (SELECT 1 FROM public.register_records WHERE id::text = v_local) INTO v_found;
    ELSIF v_entity = 'decision' THEN
      SELECT EXISTS (SELECT 1 FROM public.connect_meeting_decisions WHERE id::text = v_local) INTO v_found;
    ELSIF v_entity = 'meeting' THEN
      SELECT EXISTS (SELECT 1 FROM public.connect_meetings WHERE id::text = v_local) INTO v_found;
    ELSE
      v_found := true; -- contractor, invoice, document: no single system table to check; the reference is kept as given
    END IF;
    v_note := CASE WHEN v_found THEN 'linked to ' || v_entity || ' ' || v_local
                   ELSE 'unlinked: no ' || v_entity || ' with id ' || v_local END;
  ELSE
    v_note := 'unlinked: no local record named';
  END IF;
  UPDATE public.slack_messages SET status = 'processed', note = v_note, processed_at = now()
   WHERE id = ev.id RETURNING * INTO ev;
  PERFORM public.ext_audit('slack_event_inbound', 'slack_message', ev.id::text, NULL,
    jsonb_build_object('channel', ev.channel, 'event_type', ev.event_type, 'note', v_note),
    'Inbound channel chat event.');
  RETURN jsonb_build_object('duplicate', false, 'event_id', ev.id, 'status', ev.status, 'note', v_note);
END $$;

CREATE OR REPLACE FUNCTION public.slack_messages_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
       OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(public.slack_message_json(m) ORDER BY m.created_at DESC)
    FROM (SELECT * FROM public.slack_messages ORDER BY created_at DESC LIMIT 200) m), '[]'::jsonb));
END $$;

-- Data reset: KEEP (integration configuration and message history are organisation records and audit history).
DO $$
DECLARE def text; marker text := '''api_tokens'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('slack_messages' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no api_tokens row to patch'; END IF;
    EXECUTE replace(def, marker, marker || '''slack_messages'', ');
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['slack_config()', 'slack_message_json(slack_messages)',
      'slack_message_create(jsonb,text)', 'slack_message_mark(uuid,text,text,text)',
      'slack_connection_record(jsonb,text)', 'slack_oauth_store(jsonb)', 'slack_queued(integer)',
      'slack_message_mark_job(uuid,text,text,text)',
      'slack_queue_event(text,text,text,text,text,text,jsonb)', 'slack_decision_event()',
      'slack_event_inbound(jsonb)', 'slack_messages_json()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  GRANT EXECUTE ON FUNCTION ext_enabled(text), ext_require_enabled(text), ext_audit(text, text, text, jsonb, jsonb, text),
    wf_err(text, jsonb) TO pmis_definer;
  GRANT EXECUTE ON FUNCTION app_has_permission(uuid, text, "PermissionAction"),
    app_actor_is_admin(text, "PermissionAction", integer[]), calc_require_admin(text, boolean),
    calc_require_reason(text), wf_err(text, jsonb) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION slack_message_create(jsonb, text),
      slack_message_mark(uuid, text, text, text), slack_connection_record(jsonb, text),
      slack_oauth_store(jsonb), slack_queued(integer),
      slack_message_mark_job(uuid, text, text, text),
      slack_event_inbound(jsonb), slack_messages_json()
      TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('external_integrations_slack_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'external_integrations_slack',
          'tables', jsonb_build_array('slack_messages')),
        'External integration kind slack (migration 99965).');
