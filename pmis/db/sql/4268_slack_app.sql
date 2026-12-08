-- 4268: Native Slack integration (FT-18, contract 0.15.4268): a Slack app on top of the outbound engine.
--
-- WHAT. Today Slack is only an outgoing incoming-webhook destination (outbound.service: the in-app notice title, nothing else). This
-- migration adds the Slack app state: one workspace row per Slack team (bot token + signing secret, encrypted), the links between Slack
-- users and system users (needed so an action runs as the right person), and the records created from Slack messages (dedupe + audit).
-- WHAT IT DOES. (1) Task unfurl: a task link pasted in Slack gets a rich card (site, stage, state, planned/due date) with Open and
-- "Assign to me" quick actions. (2) Create from message: the message shortcut files the message as a record in the workspace's register.
-- (3) Post activity: the bot token posts to a channel (chat.postMessage), the native counterpart of the webhook destination.
-- SAFETY. (1) Every request from Slack is verified with the signing secret (HMAC-SHA256 over v0:timestamp:raw body, 5-minute window);
-- unverified requests are refused. (2) Unfurl and actions run as the linked Slack user only: an unlinked user gets no task data and no
-- action, so a task is never shown to someone who may not see it. (3) Workflow tasks are instances of the published workflow and cannot
-- be created ad hoc, so "create from message" files a register record (default register `issues`, title/body columns set per workspace);
-- the record goes through the normal register write path, so every grant, rule and audit of the register applies. (4) A message creates
-- at most one record (unique team/channel/message). (5) Tokens are stored encrypted with the existing key (workspace id as authenticated
-- data) and are never returned. Native WhatsApp/SMS/Telegram adapters are the separate CON-3 / PR #2819 item, not this one.
-- Additive: three tables, eleven functions, no change to any existing table or function, no permission key, no role.
-- Token storage (rule 3): bot tokens and signing secrets are stored encrypted (AES-256-GCM, workspace id as authenticated data);
-- the list never returns them, only has_bot_token / has_signing_secret, token_verified_at (NULL = never verified) and token_hint
-- (the last 4 of the bot token only). verify proves the stored token at Slack (auth.test); rotate verifies a NEW token at Slack
-- BEFORE persisting it; revoke calls Slack auth.revoke and then ALWAYS clears the tokens locally and disables the workspace.

CREATE TABLE IF NOT EXISTS public.slack_workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id text NOT NULL UNIQUE,
  team_name text NOT NULL DEFAULT '',
  bot_token_enc text NOT NULL DEFAULT '',
  signing_secret_enc text NOT NULL DEFAULT '',
  default_register_key text NOT NULL DEFAULT 'issues',
  title_column text,
  body_column text,
  enabled boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES public.users (id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Token credential status: when the stored bot token was last proven at Slack, and its last-4 hint (never a secret).
ALTER TABLE public.slack_workspaces ADD COLUMN IF NOT EXISTS token_verified_at timestamptz;
ALTER TABLE public.slack_workspaces ADD COLUMN IF NOT EXISTS token_hint text NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS public.slack_user_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id text NOT NULL REFERENCES public.slack_workspaces (team_id) ON DELETE CASCADE,
  slack_user_id text NOT NULL,
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (team_id, slack_user_id),
  UNIQUE (team_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.slack_created_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id text NOT NULL REFERENCES public.slack_workspaces (team_id) ON DELETE CASCADE,
  channel_id text NOT NULL,
  message_ts text NOT NULL,
  register_key text NOT NULL,
  record_id uuid NOT NULL,
  created_by uuid REFERENCES public.users (id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (team_id, channel_id, message_ts)
);

REVOKE ALL ON public.slack_workspaces, public.slack_user_links, public.slack_created_records FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON public.slack_workspaces, public.slack_user_links, public.slack_created_records FROM sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON public.slack_workspaces, public.slack_user_links, public.slack_created_records FROM pmis_app;
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.slack_workspaces, public.slack_user_links, public.slack_created_records TO pmis_definer;

-- The workspaces a System Admin manages (secrets never returned).
CREATE OR REPLACE FUNCTION slack_workspaces_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', false);  -- in-DB admin proof
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', w.id, 'team_id', w.team_id, 'team_name', w.team_name, 'default_register_key', w.default_register_key,
      'title_column', w.title_column, 'body_column', w.body_column, 'enabled', w.enabled, 'created_by', w.created_by,
      'has_bot_token', w.bot_token_enc <> '', 'has_signing_secret', w.signing_secret_enc <> '',
      'token_verified_at', w.token_verified_at, 'token_hint', w.token_hint)
      ORDER BY w.team_name, w.team_id) FROM public.slack_workspaces w), '[]'::jsonb));
END $$;

-- Creates or updates a workspace (the API stores the tokens encrypted; a save without them keeps the stored ones).
CREATE OR REPLACE FUNCTION slack_workspace_save(p_item jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); k text; ws_id uuid; old public.slack_workspaces%ROWTYPE; nw public.slack_workspaces%ROWTYPE;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(coalesce(p_item ->> 'reason', ''));
  IF p_item IS NULL OR jsonb_typeof(p_item) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_item) LOOP
    IF k NOT IN ('id', 'team_id', 'team_name', 'bot_token_enc', 'signing_secret_enc', 'token_hint', 'default_register_key', 'title_column', 'body_column', 'enabled', 'reason') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/' || left(k, 40), 'unknown_key', 'Unknown key.')));
    END IF;
  END LOOP;
  IF btrim(coalesce(p_item ->> 'team_id', '')) = '' OR char_length(p_item ->> 'team_id') > 40 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/team_id', 'invalid', 'The Slack team id.')));
  END IF;
  IF p_item ->> 'id' IS NOT NULL THEN
    IF (p_item ->> 'id') !~ '^[0-9a-fA-F-]{36}$' THEN PERFORM public.wf_err('not_found'); END IF;
    ws_id := (p_item ->> 'id')::uuid;
    -- The id is client-generated (the API encrypts the tokens with it as authenticated data), so a sent id that has no row yet is a create, not a missing update.
    SELECT * INTO old FROM public.slack_workspaces WHERE slack_workspaces.id = ws_id FOR UPDATE;
  ELSE
    ws_id := gen_random_uuid();
  END IF;
  -- the register the columns are checked against: the sent one, else the stored one
  IF NOT EXISTS (SELECT 1 FROM public.register_definitions WHERE register_key = coalesce(p_item ->> 'default_register_key', old.default_register_key, 'issues')) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/default_register_key', 'invalid', 'An existing register.')));
  END IF;
  IF (p_item ->> 'title_column') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.register_fields f
      WHERE f.register_key = coalesce(p_item ->> 'default_register_key', old.default_register_key, 'issues') AND f.code = p_item ->> 'title_column') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/title_column', 'invalid', 'A column of this register.')));
  END IF;
  IF (p_item ->> 'body_column') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.register_fields f
      WHERE f.register_key = coalesce(p_item ->> 'default_register_key', old.default_register_key, 'issues') AND f.code = p_item ->> 'body_column') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/body_column', 'invalid', 'A column of this register.')));
  END IF;
  IF EXISTS (SELECT 1 FROM public.slack_workspaces WHERE team_id = p_item ->> 'team_id' AND slack_workspaces.id <> ws_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/team_id', 'invalid', 'This team is already connected.')));
  END IF;
  INSERT INTO public.slack_workspaces (id, team_id, team_name, bot_token_enc, signing_secret_enc, token_hint, default_register_key, title_column, body_column, enabled, created_by)
  VALUES (ws_id, p_item ->> 'team_id', left(coalesce(p_item ->> 'team_name', ''), 200),
    CASE WHEN p_item ? 'bot_token_enc' AND btrim(coalesce(p_item ->> 'bot_token_enc', '')) <> '' THEN p_item ->> 'bot_token_enc' ELSE coalesce(old.bot_token_enc, '') END,
    CASE WHEN p_item ? 'signing_secret_enc' AND btrim(coalesce(p_item ->> 'signing_secret_enc', '')) <> '' THEN p_item ->> 'signing_secret_enc' ELSE coalesce(old.signing_secret_enc, '') END,
    CASE WHEN p_item ? 'token_hint' THEN coalesce(p_item ->> 'token_hint', '') ELSE coalesce(old.token_hint, '') END,
    coalesce(p_item ->> 'default_register_key', coalesce(old.default_register_key, 'issues')),
    CASE WHEN p_item ? 'title_column' THEN p_item ->> 'title_column' ELSE old.title_column END,
    CASE WHEN p_item ? 'body_column' THEN p_item ->> 'body_column' ELSE old.body_column END,
    CASE WHEN p_item ? 'enabled' THEN coalesce((p_item ->> 'enabled')::boolean, false) WHEN old.id IS NOT NULL THEN old.enabled ELSE false END,
    coalesce(old.created_by, me))
  ON CONFLICT (id) DO UPDATE SET team_id = EXCLUDED.team_id, team_name = EXCLUDED.team_name, bot_token_enc = EXCLUDED.bot_token_enc,
    signing_secret_enc = EXCLUDED.signing_secret_enc, token_hint = EXCLUDED.token_hint, default_register_key = EXCLUDED.default_register_key,
    title_column = EXCLUDED.title_column, body_column = EXCLUDED.body_column, enabled = EXCLUDED.enabled, updated_at = clock_timestamp()
  RETURNING * INTO nw;
  PERFORM public.log_audit_write('slack_workspace_save', 'slack_workspace', ws_id::text,
    CASE WHEN old.id IS NULL THEN NULL ELSE jsonb_build_object('team_id', old.team_id, 'enabled', old.enabled) END,
    jsonb_build_object('team_id', nw.team_id, 'enabled', nw.enabled), NULL);
  RETURN jsonb_build_object('id', nw.id, 'team_id', nw.team_id, 'team_name', nw.team_name, 'default_register_key', nw.default_register_key,
    'title_column', nw.title_column, 'body_column', nw.body_column, 'enabled', nw.enabled,
    'has_bot_token', nw.bot_token_enc <> '', 'has_signing_secret', nw.signing_secret_enc <> '',
    'token_verified_at', nw.token_verified_at, 'token_hint', nw.token_hint);
END $$;

CREATE OR REPLACE FUNCTION slack_workspace_delete(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); old public.slack_workspaces%ROWTYPE;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(coalesce(p_reason, ''));
  SELECT * INTO old FROM public.slack_workspaces WHERE id = p_id FOR UPDATE;
  IF old.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  DELETE FROM public.slack_workspaces WHERE id = p_id;
  PERFORM public.log_audit_write('slack_workspace_delete', 'slack_workspace', p_id::text, jsonb_build_object('team_id', old.team_id), NULL, NULL);
  RETURN public.slack_workspaces_json();
END $$;

-- Stamps a workspace whose stored bot token was just proven at Slack (auth.test). The API calls this only after Slack says ok.
CREATE OR REPLACE FUNCTION slack_workspace_verify(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); old public.slack_workspaces%ROWTYPE; nw public.slack_workspaces%ROWTYPE;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT * INTO old FROM public.slack_workspaces WHERE id = p_id FOR UPDATE;
  IF old.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  UPDATE public.slack_workspaces SET token_verified_at = clock_timestamp(), updated_at = clock_timestamp() WHERE id = p_id RETURNING * INTO nw;
  PERFORM public.log_audit_write('slack_workspace_verify', 'slack_workspace', p_id::text,
    jsonb_build_object('token_verified_at', old.token_verified_at), jsonb_build_object('token_verified_at', nw.token_verified_at), NULL);
  RETURN (SELECT j FROM (SELECT jsonb_array_elements((public.slack_workspaces_json())->'items') AS j) s WHERE s.j ->> 'id' = p_id::text);
END $$;

-- Revocation: clears every credential of a workspace and disables it. The API calls Slack auth.revoke first, but this clear
-- always runs — the local clear is the security action and must not be skipped when Slack is unreachable.
CREATE OR REPLACE FUNCTION slack_workspace_clear_tokens(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); old public.slack_workspaces%ROWTYPE;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(coalesce(p_reason, ''));
  SELECT * INTO old FROM public.slack_workspaces WHERE id = p_id FOR UPDATE;
  IF old.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  UPDATE public.slack_workspaces SET bot_token_enc = '', signing_secret_enc = '', token_hint = '', token_verified_at = NULL,
    enabled = false, updated_at = clock_timestamp() WHERE id = p_id;
  PERFORM public.log_audit_write('slack_workspace_revoke', 'slack_workspace', p_id::text,
    jsonb_build_object('team_id', old.team_id, 'enabled', old.enabled), jsonb_build_object('team_id', old.team_id, 'enabled', false), NULL);
  RETURN public.slack_workspaces_json();
END $$;

-- The workspace row the event handler authenticates against (secrets included: only the API calls this, as outbound_claim does).
CREATE OR REPLACE FUNCTION slack_workspace_lookup(p_team_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE w public.slack_workspaces%ROWTYPE;
BEGIN
  IF public.app_ctx_via() IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS DISTINCT FROM 'slack_events' THEN
    RAISE EXCEPTION 'slack_workspace_lookup: job context required' USING ERRCODE = 'insufficient_privilege';  -- in-DB proof: the signed slack_events job context only
  END IF;
  SELECT * INTO w FROM public.slack_workspaces WHERE team_id = p_team_id;
  IF w.id IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id', w.id, 'team_id', w.team_id, 'team_name', w.team_name, 'bot_token_enc', w.bot_token_enc,
    'signing_secret_enc', w.signing_secret_enc, 'default_register_key', w.default_register_key,
    'title_column', w.title_column, 'body_column', w.body_column, 'enabled', w.enabled, 'created_by', w.created_by,
    'token_verified_at', w.token_verified_at, 'token_hint', w.token_hint);
END $$;

-- The full workspace row by id, encrypted secrets included (same shape as slack_workspace_lookup): for the API's verify/rotate/revoke only.
CREATE OR REPLACE FUNCTION slack_workspace_lookup_by_id(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE w public.slack_workspaces%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);  -- in-DB admin proof: this row carries the encrypted bot token and signing secret
  SELECT * INTO w FROM public.slack_workspaces WHERE id = p_id;
  IF w.id IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id', w.id, 'team_id', w.team_id, 'team_name', w.team_name, 'bot_token_enc', w.bot_token_enc,
    'signing_secret_enc', w.signing_secret_enc, 'default_register_key', w.default_register_key,
    'title_column', w.title_column, 'body_column', w.body_column, 'enabled', w.enabled, 'created_by', w.created_by,
    'token_verified_at', w.token_verified_at, 'token_hint', w.token_hint);
END $$;

-- Links a Slack user to a system user (System Admin only). A Slack user acts only through their link.
CREATE OR REPLACE FUNCTION slack_user_link_save(p_team_id text, p_slack_user_id text, p_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  IF NOT EXISTS (SELECT 1 FROM public.slack_workspaces WHERE team_id = p_team_id) THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user_id AND status = 'active' AND deleted_at IS NULL) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/user_id', 'invalid', 'An active user.')));
  END IF;
  INSERT INTO public.slack_user_links (team_id, slack_user_id, user_id) VALUES (p_team_id, p_slack_user_id, p_user_id)
  ON CONFLICT (team_id, slack_user_id) DO UPDATE SET user_id = EXCLUDED.user_id;
  RETURN jsonb_build_object('team_id', p_team_id, 'slack_user_id', p_slack_user_id, 'user_id', p_user_id);
END $$;

CREATE OR REPLACE FUNCTION slack_user_link_lookup(p_team_id text, p_slack_user_id text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_via() IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS DISTINCT FROM 'slack_events' THEN
    RAISE EXCEPTION 'slack_user_link_lookup: job context required' USING ERRCODE = 'insufficient_privilege';  -- in-DB proof: the signed slack_events job context only
  END IF;
  RETURN (SELECT user_id FROM public.slack_user_links WHERE team_id = p_team_id AND slack_user_id = p_slack_user_id);
END $$;

-- Records a record created from a Slack message; a second create for the same message returns the first one (dedupe).
CREATE OR REPLACE FUNCTION slack_created_record_add(p_team_id text, p_channel_id text, p_message_ts text, p_register_key text, p_record_id uuid, p_created_by uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE id uuid; existing public.slack_created_records%ROWTYPE; me uuid := public.app_actor();
BEGIN
  -- In-DB proof, no caller trust: an enabled workspace, a user linked to it, a record of that register, and (when a signed actor exists) the same user.
  IF p_created_by IS NULL OR (me IS NOT NULL AND me <> p_created_by)
     OR NOT EXISTS (SELECT 1 FROM public.slack_workspaces w WHERE w.team_id = p_team_id AND w.enabled AND w.default_register_key = p_register_key)
     OR NOT EXISTS (SELECT 1 FROM public.slack_user_links l WHERE l.team_id = p_team_id AND l.user_id = p_created_by)
     OR NOT EXISTS (SELECT 1 FROM public.register_records r WHERE (r.id = p_record_id OR r.entity_id = p_record_id) AND r.register_key = p_register_key) THEN
    RAISE EXCEPTION 'slack_created_record_add: not a record filed from a linked Slack user' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO existing FROM public.slack_created_records WHERE team_id = p_team_id AND channel_id = p_channel_id AND message_ts = p_message_ts;
  IF existing.id IS NOT NULL THEN RETURN jsonb_build_object('id', existing.id, 'duplicate', true, 'record_id', existing.record_id, 'register_key', existing.register_key); END IF;
  INSERT INTO public.slack_created_records (team_id, channel_id, message_ts, register_key, record_id, created_by)
  VALUES (p_team_id, p_channel_id, p_message_ts, p_register_key, p_record_id, p_created_by) RETURNING slack_created_records.id INTO id;
  RETURN jsonb_build_object('id', id, 'duplicate', false, 'record_id', p_record_id, 'register_key', p_register_key);
END $$;

-- The record already created from one Slack message, if any (dedupe before creating, not after).
CREATE OR REPLACE FUNCTION slack_created_record_lookup(p_team_id text, p_channel_id text, p_message_ts text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_via() IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS DISTINCT FROM 'slack_events' THEN
    RAISE EXCEPTION 'slack_created_record_lookup: job context required' USING ERRCODE = 'insufficient_privilege';  -- in-DB proof: the signed slack_events job context only
  END IF;
  RETURN (SELECT jsonb_build_object('id', r.id, 'record_id', r.record_id, 'register_key', r.register_key)
          FROM public.slack_created_records r WHERE r.team_id = p_team_id AND r.channel_id = p_channel_id AND r.message_ts = p_message_ts);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['slack_workspaces_json()', 'slack_workspace_save(jsonb)', 'slack_workspace_delete(uuid,text)',
    'slack_workspace_verify(uuid)', 'slack_workspace_clear_tokens(uuid,text)', 'slack_workspace_lookup(text)',
    'slack_workspace_lookup_by_id(uuid)', 'slack_user_link_save(text,text,uuid)', 'slack_user_link_lookup(text,text)',
    'slack_created_record_add(text,text,text,text,uuid,uuid)', 'slack_created_record_lookup(text,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION slack_workspaces_json(), slack_workspace_save(jsonb), slack_workspace_delete(uuid, text),
      slack_workspace_verify(uuid), slack_workspace_clear_tokens(uuid, text), slack_workspace_lookup(text),
      slack_workspace_lookup_by_id(uuid), slack_user_link_save(text, text, uuid), slack_user_link_lookup(text, text),
      slack_created_record_add(text, text, text, text, uuid, uuid), slack_created_record_lookup(text, text, text) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (4268): the Slack configuration, the user links and the created-record log all survive a data reset (KEEP):
-- the workspace connection is configuration, a user link is identity, and the created-record log is the audit trail of what a Slack message made.
DO $$
DECLARE def text; marker text := '''api_tokens'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('slack_workspaces' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no api_tokens row to patch'; END IF;
    EXECUTE replace(def, marker, marker || '''slack_workspaces'', ''slack_user_links'', ''slack_created_records'', ');
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.slack_workspaces TO pmis_reset_owner;
GRANT SELECT, UPDATE ON public.slack_user_links TO pmis_reset_owner;
GRANT SELECT, UPDATE ON public.slack_created_records TO pmis_reset_owner;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('slack_app_applied', 'workflow', NULL,
        jsonb_build_object('migration', 4268, 'tables', jsonb_build_array('slack_workspaces', 'slack_user_links', 'slack_created_records')),
        'Native Slack integration: workspaces, user links, records created from messages (migration 4268, contract 0.15.4268).');
