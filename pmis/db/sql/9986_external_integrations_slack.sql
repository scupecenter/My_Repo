-- 9986_external_integrations_slack: Slack as an external integration kind (off by default).
-- Mirror: db/sql/9986_external_integrations_slack.sql (kept identical to prisma/migrations/9986_external_integrations_slack/migration.sql).
--
-- WHAT THIS CHANGES. Slack joins the external integrations (migration 4296) as kind 'slack'.
--   * Settings: 'slack' joins the kind list (display order 7). A System Admin enables it in
--     Settings > Security > Integrations with its config (channel, workspace name, notify_on event
--     catalogue, message_format, optional API base URL) and its secret. The secret is one JSON envelope,
--     stored encrypted and never returned: {"webhook_url": "<the Slack incoming-webhook URL>",
--     "bot_token": "<optional: xoxb-… for chat.postMessage>", "signing_secret": "<optional: the Events
--     API signing secret>"}. The webhook URL is the credential, so it is never stored in config.
--     Enabling needs the channel (service check) and the secret (existing ext_setting_save rule).
--     The Settings card enters webhook_url / bot_token / signing_secret in separate password
--     fields; a partial rotation merges over the sealed envelope in the service, so replacing
--     one credential never drops the others (clear_secret wipes the whole envelope).
--   * Links: slack_messages rows link to the rest of the system through entity_type + local_id (the same
--     vocabulary as sync_links: task, record, site, contractor, invoice, document). No foreign key to the
--     local tables, so a deleted local record never blocks the message log.
--   * Relations: dedup_key UNIQUE (a redelivery is a duplicate, never processed twice); external_id holds
--     the Slack message ts when one is returned; channel is the configured channel.
--   * Triggers: outbound, POST /settings/integrations/external/slack/notify (admin/automation, event_type
--     must be in the configured notify_on catalogue, reason required, audited) posts Block Kit (or plain
--     text) to the admin's incoming-webhook URL, or calls chat.postMessage when a bot token is configured;
--     inbound, POST /integrations/slack/events (public, X-Slack-Signature v0 HMAC over
--     'v0:<timestamp>:<raw body>' with the signing secret, timestamp at most 300 seconds old; the
--     url_verification challenge is answered; 401 without a configured signing secret or on a bad or stale
--     signature) records the event as the signed job slack_inbound.
--   * Input: outbound takes the notify body + stored config + decrypted secret envelope; inbound takes the
--     Slack Events API JSON payload. Output: outbound posts to the Slack incoming-webhook URL or the Slack
--     API through the API's pinnedFetch (SSRF/DNS-rebinding blocked, redirects never followed);
--     inbound writes a slack_messages row (direction inbound).
--   * Connection test: slack_message_create allows event_type 'connection_test' while the kind is
--     configured but still off (write right + reason still required), so an admin proves the
--     stored data before activation and again after it; every other outbound event and the
--     inbound door still require the kind to be enabled.
--   * The existing Alerts > Outbound chat destination (migration 5066) is NOT changed: it posts
--     notification titles only. This kind is the full Slack integration (channel messages, bot API, events).
-- Additive and safe to repeat, in any order with the other external-integration-kind migrations (9619-9622):
-- the settings-kind CHECK is rebuilt additively from the kinds already present in the live constraint plus
-- 'slack', and ext_settings_json() / ext_setting_save() are patched from pg_get_functiondef() (9611 style),
-- so no kind added by another migration is ever dropped.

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
  entity_type  text CHECK (entity_type IN ('task', 'record', 'site', 'contractor', 'invoice', 'document')),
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

-- Explicit (static) RLS enable+force: 9986 sorts after the 9979 blanket force, so this
-- table cannot rely on it; the dynamic loop below repeats it idempotently.
ALTER TABLE public.slack_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.slack_messages FORCE ROW LEVEL SECURITY;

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

CREATE OR REPLACE FUNCTION public.slack_message_json(p public.slack_messages) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'direction', p.direction, 'channel', p.channel,
    'workspace_name', p.workspace_name, 'entity_type', p.entity_type, 'local_id', p.local_id,
    'external_id', p.external_id, 'event_type', p.event_type, 'title', p.title, 'text', p.text,
    'status', p.status, 'note', p.note, 'created_at', p.created_at, 'processed_at', p.processed_at)
$$;

-- Server-only outbound record (System Admin): the API then posts to Slack and marks the result.
-- A connection_test row is allowed while configured-but-off (test before activation); any real
-- notification still requires the kind to be enabled. Write right and reason always apply.
CREATE OR REPLACE FUNCTION public.slack_message_create(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.slack_messages%ROWTYPE;
BEGIN
  IF COALESCE(NULLIF(btrim(p_json->>'event_type'), ''), 'notify') <> 'connection_test' THEN
    PERFORM public.ext_require_enabled('slack');
  END IF;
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
          COALESCE(p_json->>'title', ''), COALESCE(p_json->>'text', ''),
          btrim(p_json->>'dedup_key'), COALESCE(p_json->'payload', '{}'::jsonb))
  RETURNING * INTO row;
  PERFORM public.ext_audit('slack_message_create', 'slack_message', row.id::text, NULL,
    jsonb_build_object('channel', row.channel, 'event_type', row.event_type,
                       'entity_type', row.entity_type, 'local_id', row.local_id), btrim(p_reason));
  RETURN public.slack_message_json(row);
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

-- Server-only inbound door: the API verified the Slack signature first. A redelivery is a duplicate, never
-- processed twice; an event naming a local record that does not exist is recorded, never lost.
CREATE OR REPLACE FUNCTION public.slack_event_inbound(p_json jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  ev public.slack_messages%ROWTYPE;
  v_entity text := NULLIF(p_json->>'entity_type', '');
  v_local text := NULLIF(btrim(COALESCE(p_json->>'local_id', '')), '');
  v_found boolean := false;
  v_note text;
BEGIN
  -- Door rule: a public inbound door runs only as its signed job; the API verifies the webhook signature before calling.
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
  FOREACH f IN ARRAY ARRAY['slack_message_json(slack_messages)', 'slack_message_create(jsonb,text)',
      'slack_message_mark(uuid,text,text,text)', 'slack_event_inbound(jsonb)', 'slack_messages_json()'] LOOP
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
      slack_message_mark(uuid, text, text, text), slack_event_inbound(jsonb), slack_messages_json()
      TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('external_integrations_slack_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'external_integrations_slack',
          'tables', jsonb_build_array('slack_messages')),
        'External integration kind slack (migration 9986).');
