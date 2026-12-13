-- 9619_external_integrations_teams: Microsoft Teams as an external integration kind (off by default).
-- Mirror: db/sql/9619_external_integrations_teams.sql (kept identical to prisma/migrations/9619_external_integrations_teams/migration.sql).
--
-- WHAT THIS CHANGES. Teams joins the external integrations (migration 4296) as kind 'teams'.
--   * Settings: 'teams' joins the kind list (display order 6). A System Admin enables it in
--     Settings > Security > Integrations with its config (channel, team name, notify_on event catalogue,
--     message_format) and its secret. The secret is one JSON envelope, stored encrypted and never returned:
--     {"webhook_url": "<the Teams incoming-webhook URL>", "security_token": "<optional: the Teams
--     outgoing-webhook security token>"}. The webhook URL is the credential, so it is never stored in config.
--     Enabling needs the channel (service check) and the secret (existing ext_setting_save rule).
--   * Links: teams_messages rows link to the rest of the system through entity_type + local_id (the same
--     vocabulary as sync_links: task, record, site, contractor, invoice, document). No foreign key to the
--     local tables, so a deleted local record never blocks the message log.
--   * Relations: dedup_key UNIQUE (a redelivery is a duplicate, never processed twice); external_id holds
--     the provider message id when one is returned; channel is the configured channel.
--   * Triggers: outbound, POST /settings/integrations/external/teams/notify (admin/automation, event_type
--     must be in the configured notify_on catalogue, reason required, audited) posts a MessageCard (or plain
--     text) to the admin's incoming-webhook URL; inbound, POST /integrations/teams/webhook (public,
--     Authorization: HMAC <base64 HMAC-SHA256(raw body, security_token)>; 401 without a configured
--     security_token or on a bad signature) records the event as the signed job teams_inbound.
--   * Input: outbound takes the notify body + stored config + decrypted secret envelope; inbound takes the
--     Teams outgoing-webhook JSON payload. Output: outbound posts to the Teams incoming-webhook URL
--     (public-address checked by the API); inbound writes a teams_messages row (direction inbound).
--   * The existing Alerts > Outbound chat destination (migration 5066) is NOT changed: it posts
--     notification titles only. This kind is the full Teams integration (channel cards + inbound events).
-- Additive and safe to repeat, in any order with the other external-integration-kind migrations (9619-9622):
-- the settings-kind CHECK is rebuilt additively from the kinds already present in the live constraint plus
-- 'teams', and ext_settings_json() / ext_setting_save() are patched from pg_get_functiondef() (9611 style),
-- so no kind added by another migration is ever dropped.

-- The settings-kind CHECK, rebuilt additively: every kind already allowed stays allowed, 'teams' is added.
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
  IF NOT ('teams' = ANY(kinds)) THEN kinds := array_append(kinds, 'teams'); END IF;
  EXECUTE format('ALTER TABLE public.ext_integration_settings ADD CONSTRAINT ext_integration_settings_kind_check CHECK (kind IN (%s))',
    (SELECT string_agg(quote_literal(k), ', ') FROM unnest(kinds) AS k));
END $$;

-- ext_settings_json(): add ('teams', 6) to the kind list (patched from the live definition, 9611 style).
DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.ext_settings_json()'::regprocedure);
  IF position('''teams''' IN d) = 0 THEN
    IF position('(''release'', 5)' IN d) = 0 THEN
      RAISE EXCEPTION 'ext_settings_json: the release entry to patch was not found';
    END IF;
    EXECUTE replace(d, '(''release'', 5)', '(''release'', 5), (''teams'', 6)');
  END IF;
END $$;

-- ext_setting_save(): accept 'teams' (patched from the live definition, 9611 style).
DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.ext_setting_save(text,boolean,jsonb,text,boolean,text)'::regprocedure);
  IF position('''teams''' IN d) = 0 THEN
    IF position('''scim'', ''esign''' IN d) = 0 THEN
      RAISE EXCEPTION 'ext_setting_save: the kind list to patch was not found';
    END IF;
    EXECUTE replace(d, '''scim'', ''esign''', '''teams'', ''scim'', ''esign''');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.teams_messages (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  direction    text NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  channel      text NOT NULL CHECK (char_length(btrim(channel)) BETWEEN 1 AND 200),
  team_name    text,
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
CREATE INDEX IF NOT EXISTS teams_messages_channel_idx ON public.teams_messages (channel, created_at DESC);
CREATE INDEX IF NOT EXISTS teams_messages_entity_idx ON public.teams_messages (entity_type, local_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['teams_messages'] LOOP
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
  FOREACH t IN ARRAY ARRAY['teams_messages'] LOOP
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

CREATE OR REPLACE FUNCTION public.teams_message_json(p public.teams_messages) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'direction', p.direction, 'channel', p.channel,
    'team_name', p.team_name, 'entity_type', p.entity_type, 'local_id', p.local_id,
    'external_id', p.external_id, 'event_type', p.event_type, 'title', p.title, 'text', p.text,
    'status', p.status, 'note', p.note, 'created_at', p.created_at, 'processed_at', p.processed_at)
$$;

-- Server-only outbound record (System Admin): the API then posts to the Teams incoming-webhook URL and marks the result.
CREATE OR REPLACE FUNCTION public.teams_message_create(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.teams_messages%ROWTYPE;
BEGIN
  PERFORM public.ext_require_enabled('teams');
  PERFORM public.ext_require_write();
  PERFORM public.calc_require_reason(p_reason);
  IF NULLIF(btrim(COALESCE(p_json->>'channel', '')), '') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A channel is required.'));
  END IF;
  IF NULLIF(btrim(COALESCE(p_json->>'dedup_key', '')), '') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A dedup key is required.'));
  END IF;
  INSERT INTO public.teams_messages (direction, channel, team_name, entity_type, local_id, event_type,
    title, text, dedup_key, payload)
  VALUES ('outbound', btrim(p_json->>'channel'), NULLIF(btrim(COALESCE(p_json->>'team_name', '')), ''),
          NULLIF(p_json->>'entity_type', ''), NULLIF(btrim(COALESCE(p_json->>'local_id', '')), ''),
          COALESCE(NULLIF(btrim(p_json->>'event_type'), ''), 'notify'),
          COALESCE(p_json->>'title', ''), COALESCE(p_json->>'text', ''),
          btrim(p_json->>'dedup_key'), COALESCE(p_json->'payload', '{}'::jsonb))
  RETURNING * INTO row;
  PERFORM public.ext_audit('teams_message_create', 'teams_message', row.id::text, NULL,
    jsonb_build_object('channel', row.channel, 'event_type', row.event_type,
                       'entity_type', row.entity_type, 'local_id', row.local_id), btrim(p_reason));
  RETURN public.teams_message_json(row);
END $$;

-- Server-only: records the provider send result (the API made the call with the stored secret).
CREATE OR REPLACE FUNCTION public.teams_message_mark(p_id uuid, p_status text, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.teams_messages%ROWTYPE;
BEGIN
  PERFORM public.ext_require_write();  -- in-DB proof: the signed-in actor may write integrations (admin check inside the database)
  IF p_status NOT IN ('sent', 'failed') THEN PERFORM public.wf_err('validation_failed'); END IF;
  UPDATE public.teams_messages SET status = p_status, note = p_note, processed_at = now()
   WHERE id = p_id RETURNING * INTO row;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_audit('teams_message_mark', 'teams_message', row.id::text, NULL,
    jsonb_build_object('status', row.status, 'note', p_note), 'Team chat send result.');
  RETURN public.teams_message_json(row);
END $$;

-- Server-only inbound door: the API verified the webhook HMAC first. A redelivery is a duplicate, never
-- processed twice; an event naming a local record that does not exist is recorded, never lost.
CREATE OR REPLACE FUNCTION public.teams_event_inbound(p_json jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  ev public.teams_messages%ROWTYPE;
  v_entity text := NULLIF(p_json->>'entity_type', '');
  v_local text := NULLIF(btrim(COALESCE(p_json->>'local_id', '')), '');
  v_found boolean := false;
  v_note text;
BEGIN
  -- Door rule: a public inbound door runs only as its signed job; the API verifies the webhook signature before calling.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'teams_inbound' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed teams_inbound job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_require_enabled('teams');
  INSERT INTO public.teams_messages (direction, channel, team_name, entity_type, local_id, event_type,
    title, text, status, dedup_key, payload)
  VALUES ('inbound', COALESCE(NULLIF(btrim(p_json->>'channel'), ''), 'unknown'),
          NULLIF(btrim(COALESCE(p_json->>'team_name', '')), ''), v_entity, v_local,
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
  UPDATE public.teams_messages SET status = 'processed', note = v_note, processed_at = now()
   WHERE id = ev.id RETURNING * INTO ev;
  PERFORM public.ext_audit('teams_event_inbound', 'teams_message', ev.id::text, NULL,
    jsonb_build_object('channel', ev.channel, 'event_type', ev.event_type, 'note', v_note),
    'Inbound Team chat webhook.');
  RETURN jsonb_build_object('duplicate', false, 'event_id', ev.id, 'status', ev.status, 'note', v_note);
END $$;

CREATE OR REPLACE FUNCTION public.teams_messages_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
       OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(public.teams_message_json(m) ORDER BY m.created_at DESC)
    FROM (SELECT * FROM public.teams_messages ORDER BY created_at DESC LIMIT 200) m), '[]'::jsonb));
END $$;

-- Data reset: KEEP (integration configuration and message history are organisation records and audit history).
DO $$
DECLARE def text; marker text := '''api_tokens'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('teams_messages' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no api_tokens row to patch'; END IF;
    EXECUTE replace(def, marker, marker || '''teams_messages'', ');
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['teams_message_json(teams_messages)', 'teams_message_create(jsonb,text)',
      'teams_message_mark(uuid,text,text)', 'teams_event_inbound(jsonb)', 'teams_messages_json()'] LOOP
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
    GRANT EXECUTE ON FUNCTION teams_message_create(jsonb, text),
      teams_message_mark(uuid, text, text), teams_event_inbound(jsonb), teams_messages_json()
      TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('external_integrations_teams_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'external_integrations_teams',
          'tables', jsonb_build_array('teams_messages')),
        'External integration kind teams (migration 9619).');
