-- 999569_calls_activation_only (#4267, packages 35/42 repair): Connect calls
-- become activation-only from Settings with zero env/installer dependence.
-- Mirror: db/sql/999569_calls_activation_only.sql (kept byte-identical).
-- Sorts after 99956 and before 99957, the 9997 RLS sweep and the 9998 definer
-- patch. The embedded LiveKit/coturn mode of 99953 is removed: no installer
-- generates keys, no LIVEKIT_*/TURN_* environment value is read, and the only
-- call server is the one a System Admin enters on Settings > Connect > Calls
-- (URL, API key, sealed secret, optional TURN URL + sealed TURN secret).
-- A fresh successful Test Connection is bound to the exact configuration
-- fingerprint (url/api_key/secret-hash/turn_url/turn-secret-hash); enabling
-- calls, at every write door, requires that proof to be < 10 minutes old and
-- to match the stored fingerprint. Changing any tested field resets the
-- proof and disables calls atomically (99954 trigger, widened here).
-- Complete delete wipes config, both sealed secrets, the test proof, turns
-- calls off and expires pending invitations. Call lifecycle events travel
-- the one automation_event_outbox (dedupe keys, IDs-only subjects, never a
-- token/room/secret); connect_call_deliveries stays the delivery ledger
-- (retry/dead-letter log) for the in-app invitation channel only.

ALTER TABLE public.connect_calls_config
  ADD COLUMN IF NOT EXISTS turn_url text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS turn_secret_enc text,
  ADD COLUMN IF NOT EXISTS secret_hash text,
  ADD COLUMN IF NOT EXISTS turn_secret_hash text,
  ADD COLUMN IF NOT EXISTS last_test_fingerprint text,
  ADD COLUMN IF NOT EXISTS webhook_field_mapping jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS webhook_conflict_policy text NOT NULL DEFAULT 'source_wins'
    CHECK (webhook_conflict_policy IN ('source_wins', 'local_wins', 'reject'));

-- Existing embedded rows carry no typed server: they become unconfigured
-- cloud rows, calls are switched off, and the old test proof is dropped.
UPDATE public.connect_calls_config
SET mode = 'cloud', last_test_at = NULL, last_test_ok = NULL,
    last_test_detail = NULL, last_test_fingerprint = NULL
WHERE id = 1 AND mode = 'embedded';
UPDATE public.settings
SET value = jsonb_set(coalesce(value, '{}'::jsonb), ARRAY['enabled'], 'false'::jsonb),
    updated_at = now()
WHERE key = 'calls.features'
  AND coalesce((value ->> 'enabled')::boolean, false)
  AND NOT EXISTS (SELECT 1 FROM public.connect_calls_config c
                  WHERE c.id = 1 AND c.url <> '' AND c.api_key <> '' AND c.secret_enc IS NOT NULL);

DO $$
DECLARE c text;
BEGIN
  SELECT conname INTO c FROM pg_constraint
  WHERE conrelid = 'public.connect_calls_config'::regclass AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%embedded%';
  IF c IS NOT NULL THEN EXECUTE format('ALTER TABLE public.connect_calls_config DROP CONSTRAINT %I', c); END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conrelid = 'public.connect_calls_config'::regclass
                   AND conname = 'connect_calls_config_mode_check') THEN
    ALTER TABLE public.connect_calls_config
      ADD CONSTRAINT connect_calls_config_mode_check CHECK (mode = 'cloud');
  END IF;
END $$;
ALTER TABLE public.connect_calls_config ALTER COLUMN mode SET DEFAULT 'cloud';

-- The exact configuration a test proves. Hashes only: the plaintext secret
-- never reaches the database, and the fingerprint never leaves the admin
-- doors except as this opaque digest.
CREATE OR REPLACE FUNCTION public.calls_config_fingerprint(
  p_url text, p_api_key text, p_secret_hash text, p_turn_url text, p_turn_secret_hash text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT encode(sha256(convert_to(
    coalesce(p_url, '') || E'\n' || coalesce(p_api_key, '') || E'\n' ||
    coalesce(p_secret_hash, '') || E'\n' || coalesce(p_turn_url, '') || E'\n' ||
    coalesce(p_turn_secret_hash, ''), 'UTF8')), 'hex')
$$;

-- One outbox emit helper for calls: IDs only, deduped, no secret/token/room.
CREATE OR REPLACE FUNCTION public.calls_emit(p_event text, p_subject jsonb, p_dedupe text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF to_regclass('public.automation_event_outbox') IS NULL THEN RETURN; END IF;
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
  VALUES (p_dedupe, 'connect_calls', p_event,
          coalesce(p_subject, '{}'::jsonb) || jsonb_build_object('can_execute', false),
          'connect_calls:' || p_dedupe)
  ON CONFLICT (dedupe_key) DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION public.calls_config_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.connect_calls_config%ROWTYPE;
BEGIN
  IF NOT (coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
          AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions delegate of admin.settings reads the call server configuration.'));
  END IF;
  SELECT * INTO c FROM public.connect_calls_config WHERE id = 1;
  RETURN jsonb_build_object(
    'mode', 'cloud',
    'url', c.url, 'api_key', c.api_key, 'has_secret', c.secret_enc IS NOT NULL,
    'turn_url', c.turn_url, 'has_turn_secret', c.turn_secret_enc IS NOT NULL,
    'webhook_field_mapping', c.webhook_field_mapping,
    'webhook_conflict_policy', c.webhook_conflict_policy,
    'configured', c.url <> '' AND c.api_key <> '' AND c.secret_enc IS NOT NULL,
    'embedded_available', false,
    'turn_available', c.turn_url <> '' AND c.turn_secret_enc IS NOT NULL,
    'fingerprint', public.calls_config_fingerprint(c.url, c.api_key, c.secret_hash, c.turn_url, c.turn_secret_hash),
    'health', jsonb_build_object(
      'status', CASE WHEN c.last_test_at IS NULL THEN 'unknown' WHEN c.last_test_ok THEN 'healthy' ELSE 'failing' END,
      'last_test_at', c.last_test_at, 'last_test_ok', c.last_test_ok, 'detail', c.last_test_detail,
      'fingerprint', c.last_test_fingerprint),
    'version', c.version, 'updated_at', c.updated_at,
    'updated_by', coalesce(public.wfe_user_ref(c.updated_by), 'null'::jsonb));
END $$;

-- Embedded mode is gone: the door refuses it by name so no caller can revive
-- an installer-keyed server. 'cloud' is the only mode and needs no switch.
CREATE OR REPLACE FUNCTION public.calls_mode_save(p_mode text, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_mode IS DISTINCT FROM 'cloud' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
      'Embedded call servers are not supported: enter the LiveKit URL, API key and secret in Settings > Connect > Calls.'));
  END IF;
  RETURN public.calls_config_json();
END $$;

DROP FUNCTION IF EXISTS public.calls_config_save(text, text, text, boolean, text, integer);
DROP FUNCTION IF EXISTS public.calls_config_save(text, text, text, text, boolean, text, text, text, boolean, text, integer);
CREATE OR REPLACE FUNCTION public.calls_config_save(
  p_url text, p_api_key text, p_secret_enc text, p_secret_hash text, p_clear_secret boolean,
  p_turn_url text, p_turn_secret_enc text, p_turn_secret_hash text, p_clear_turn_secret boolean,
  p_reason text, p_version integer DEFAULT NULL,
  p_webhook_field_mapping jsonb DEFAULT NULL, p_webhook_conflict_policy text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.connect_calls_config%ROWTYPE; before jsonb; changed boolean;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
          AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions delegate of admin.settings changes the call server configuration.'));
  END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' OR char_length(btrim(p_reason)) < 3 THEN
    PERFORM public.wf_err('reason_required', jsonb_build_object('detail', 'A reason is required.'));
  END IF;
  SELECT * INTO cur FROM public.connect_calls_config WHERE id = 1 FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The call server configuration changed since it was read.'));
  END IF;
  before := jsonb_build_object('url', cur.url, 'api_key', cur.api_key,
    'has_secret', cur.secret_enc IS NOT NULL, 'turn_url', cur.turn_url,
    'has_turn_secret', cur.turn_secret_enc IS NOT NULL);
  changed := coalesce(p_url, cur.url) IS DISTINCT FROM cur.url
    OR coalesce(p_api_key, cur.api_key) IS DISTINCT FROM cur.api_key
    OR (p_clear_secret AND cur.secret_enc IS NOT NULL)
    OR (p_secret_enc IS NOT NULL AND p_secret_enc IS DISTINCT FROM cur.secret_enc)
    OR coalesce(p_turn_url, cur.turn_url) IS DISTINCT FROM cur.turn_url
    OR (p_clear_turn_secret AND cur.turn_secret_enc IS NOT NULL)
    OR (p_turn_secret_enc IS NOT NULL AND p_turn_secret_enc IS DISTINCT FROM cur.turn_secret_enc)
    OR (p_webhook_field_mapping IS NOT NULL AND p_webhook_field_mapping IS DISTINCT FROM cur.webhook_field_mapping)
    OR (p_webhook_conflict_policy IS NOT NULL AND p_webhook_conflict_policy IS DISTINCT FROM cur.webhook_conflict_policy);
  UPDATE public.connect_calls_config SET
    mode = 'cloud',
    url = coalesce(p_url, cur.url),
    api_key = coalesce(p_api_key, cur.api_key),
    secret_enc = CASE WHEN p_clear_secret THEN NULL WHEN p_secret_enc IS NOT NULL THEN p_secret_enc ELSE cur.secret_enc END,
    secret_hash = CASE WHEN p_clear_secret THEN NULL WHEN p_secret_enc IS NOT NULL THEN p_secret_hash ELSE cur.secret_hash END,
    turn_url = coalesce(p_turn_url, cur.turn_url),
    turn_secret_enc = CASE WHEN p_clear_turn_secret THEN NULL WHEN p_turn_secret_enc IS NOT NULL THEN p_turn_secret_enc ELSE cur.turn_secret_enc END,
    turn_secret_hash = CASE WHEN p_clear_turn_secret THEN NULL WHEN p_turn_secret_enc IS NOT NULL THEN p_turn_secret_hash ELSE cur.turn_secret_hash END,
    webhook_field_mapping = coalesce(p_webhook_field_mapping, cur.webhook_field_mapping),
    webhook_conflict_policy = coalesce(p_webhook_conflict_policy, cur.webhook_conflict_policy),
    last_test_at = CASE WHEN changed THEN NULL ELSE last_test_at END,
    last_test_ok = CASE WHEN changed THEN NULL ELSE last_test_ok END,
    last_test_detail = CASE WHEN changed THEN NULL ELSE last_test_detail END,
    last_test_fingerprint = CASE WHEN changed THEN NULL ELSE last_test_fingerprint END,
    version = cur.version + 1, updated_by = public.app_actor(), updated_at = now()
  WHERE id = 1 RETURNING * INTO cur;
  PERFORM public.log_audit_write('calls_config_update', 'setting', 'calls.config', before,
    jsonb_build_object('url', cur.url, 'api_key', cur.api_key, 'has_secret', cur.secret_enc IS NOT NULL,
      'turn_url', cur.turn_url, 'has_turn_secret', cur.turn_secret_enc IS NOT NULL), btrim(p_reason));
  RETURN public.calls_config_json();
END $$;

DROP FUNCTION IF EXISTS public.admin_record_calls_test(boolean, text);
CREATE OR REPLACE FUNCTION public.admin_record_calls_test(p_ok boolean, p_detail text, p_fingerprint text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
          AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions delegate of admin.settings tests the call server connection.'));
  END IF;
  UPDATE public.connect_calls_config
  SET last_test_at = now(), last_test_ok = coalesce(p_ok, false),
      last_test_detail = left(coalesce(p_detail, ''), 500),
      last_test_fingerprint = CASE WHEN coalesce(p_ok, false) THEN p_fingerprint ELSE NULL END
  WHERE id = 1;
  PERFORM public.log_audit_write('calls_config_test', 'setting', 'calls.config', NULL,
    jsonb_build_object('ok', coalesce(p_ok, false), 'detail', left(coalesce(p_detail, ''), 500)), NULL);
  RETURN public.calls_config_json();
END $$;

-- Complete delete: config, both sealed secrets and the test proof are wiped,
-- calls are switched off in the same transaction, pending invitations expire
-- instead of ringing, and one outbox event records the deletion (IDs only).
CREATE OR REPLACE FUNCTION public.admin_clear_calls_config(p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.connect_calls_config%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
          AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions delegate of admin.settings deletes the call server configuration.'));
  END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' OR char_length(btrim(p_reason)) < 3 THEN
    PERFORM public.wf_err('reason_required', jsonb_build_object('detail', 'A reason is required.'));
  END IF;
  SELECT * INTO cur FROM public.connect_calls_config WHERE id = 1 FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The call server configuration changed since it was read.'));
  END IF;
  UPDATE public.connect_calls_config
  SET mode = 'cloud', url = '', api_key = '', secret_enc = NULL, secret_hash = NULL,
      turn_url = '', turn_secret_enc = NULL, turn_secret_hash = NULL,
      webhook_field_mapping = '{}'::jsonb, webhook_conflict_policy = 'source_wins',
      last_test_at = NULL, last_test_ok = NULL, last_test_detail = NULL,
      last_test_fingerprint = NULL,
      version = cur.version + 1, updated_by = public.app_actor(), updated_at = now()
  WHERE id = 1;
  UPDATE public.settings
  SET value = jsonb_set(coalesce(value, '{}'::jsonb), ARRAY['enabled'], 'false'::jsonb),
      updated_at = now()
  WHERE key = 'calls.features' AND coalesce((value ->> 'enabled')::boolean, false);
  IF to_regclass('public.connect_call_deliveries') IS NOT NULL THEN
    UPDATE public.connect_call_deliveries
    SET status = 'expired', updated_at = now(), last_error = 'calls configuration deleted'
    WHERE status IN ('pending', 'retry');
  END IF;
  PERFORM public.calls_emit('calls_config_deleted',
    jsonb_build_object('setting_key', 'calls.config'),
    'calls-config-deleted:' || (cur.version + 1)::text);
  PERFORM public.log_audit_write('calls_config_delete', 'setting', 'calls.config',
    jsonb_build_object('url', cur.url, 'api_key', cur.api_key, 'has_secret', cur.secret_enc IS NOT NULL,
      'turn_url', cur.turn_url, 'has_turn_secret', cur.turn_secret_enc IS NOT NULL),
    jsonb_build_object('mode', 'cloud', 'configured', false), btrim(p_reason));
  RETURN public.calls_config_json();
END $$;

CREATE OR REPLACE FUNCTION public.calls_config_for_token() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.connect_calls_config%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN
    IF public.app_ctx_get('job_name') IS DISTINCT FROM 'calls_token' THEN
      RAISE EXCEPTION 'permission denied: the call secret is read only by a signed job' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSE
    IF NOT coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false) THEN
      PERFORM public.wf_err('action_forbidden');
    END IF;
  END IF;
  SELECT * INTO c FROM public.connect_calls_config WHERE id = 1;
  RETURN jsonb_build_object('mode', 'cloud', 'url', c.url, 'api_key', c.api_key,
    'secret_enc', c.secret_enc, 'secret_hash', c.secret_hash,
    'turn_url', c.turn_url, 'turn_secret_enc', c.turn_secret_enc,
    'turn_secret_hash', c.turn_secret_hash,
    'webhook_field_mapping', c.webhook_field_mapping,
    'webhook_conflict_policy', c.webhook_conflict_policy);
END $$;

-- Activation gate at every write door, fingerprint-bound: enabling requires
-- a fresh successful test of exactly the stored configuration.
CREATE OR REPLACE FUNCTION public.calls_activation_gate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.connect_calls_config%ROWTYPE;
BEGIN
  IF NEW.key = 'calls.features' AND coalesce((NEW.value ->> 'enabled')::boolean, false) THEN
    SELECT * INTO c FROM public.connect_calls_config WHERE id = 1;
    IF c.id IS NULL OR c.url = '' OR c.api_key = '' OR c.secret_enc IS NULL
       OR c.last_test_ok IS DISTINCT FROM true OR c.last_test_at IS NULL
       OR c.last_test_at < now() - interval '10 minutes'
       OR c.last_test_fingerprint IS DISTINCT FROM
          public.calls_config_fingerprint(c.url, c.api_key, c.secret_hash, c.turn_url, c.turn_secret_hash) THEN
      RAISE EXCEPTION 'test the call server connection successfully before enabling calls' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.calls_config_change_disables() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.url IS DISTINCT FROM OLD.url OR NEW.api_key IS DISTINCT FROM OLD.api_key
     OR NEW.secret_enc IS DISTINCT FROM OLD.secret_enc
     OR NEW.turn_url IS DISTINCT FROM OLD.turn_url
     OR NEW.turn_secret_enc IS DISTINCT FROM OLD.turn_secret_enc THEN
    UPDATE public.settings
       SET value = jsonb_set(coalesce(value, '{}'::jsonb), ARRAY['enabled'], 'false'::jsonb), updated_at = now()
     WHERE key = 'calls.features' AND coalesce((value ->> 'enabled')::boolean, false);
  END IF;
  RETURN NEW;
END $$;

-- call_start: typed configuration only, plus one deduped outbox event.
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
  IF cfg.url = '' OR cfg.api_key = '' OR cfg.secret_enc IS NULL THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The call server is not configured yet (Settings > Connect > Calls).'));
  END IF;
  SELECT c.id INTO live FROM public.connect_calls c WHERE c.kind = p_kind AND c.ref_id = p_ref AND c.ended_at IS NULL;
  IF live IS NOT NULL THEN RETURN live; END IF;
  INSERT INTO public.connect_calls (kind, ref_id, room, started_by)
  VALUES (p_kind, p_ref, 'call_' || replace(gen_random_uuid()::text, '-', ''), public.app_actor())
  RETURNING id INTO nid;
  PERFORM public.call_delivery_enqueue(nid);
  PERFORM public.calls_emit('call_started',
    jsonb_build_object('call_id', nid, 'kind', p_kind, 'ref_id', p_ref, 'started_by', public.app_actor()),
    'call-started:' || nid::text);
  PERFORM public.log_audit_write('call_start', 'connect_call', nid::text, NULL,
    jsonb_build_object('kind', p_kind, 'ref_id', p_ref), NULL);
  RETURN nid;
END $$;

CREATE OR REPLACE FUNCTION public.call_end(p_call uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.connect_calls%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO c FROM public.connect_calls WHERE id = p_call FOR UPDATE;
  IF c.id IS NULL OR NOT public.call_is_visible(c.kind, c.ref_id) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such call.'));
  END IF;
  IF c.started_by <> public.app_actor() AND NOT (c.kind = 'meeting' AND EXISTS (
    SELECT 1 FROM public.connect_meetings m WHERE m.id = c.ref_id AND m.created_by = public.app_actor())) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the one who started the call ends it.'));
  END IF;
  IF c.ended_at IS NULL THEN
    UPDATE public.connect_calls SET ended_at = now(), ended_by = public.app_actor() WHERE id = c.id;
    PERFORM public.calls_emit('call_ended',
      jsonb_build_object('call_id', c.id, 'kind', c.kind, 'ref_id', c.ref_id, 'ended_by', public.app_actor()),
      'call-ended:' || c.id::text);
    PERFORM public.log_audit_write('call_end', 'connect_call', c.id::text, NULL, NULL, NULL);
  END IF;
END $$;

-- TURN live-probe dead-letter (package 42): after the probe retries are
-- exhausted the failure travels the one automation_event_outbox, deduped
-- per exact configuration fingerprint, IDs only (never a credential).
CREATE OR REPLACE FUNCTION public.calls_turn_probe_dead_letter(p_fingerprint text, p_detail text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
          AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions delegate of admin.settings records a TURN probe failure.'));
  END IF;
  PERFORM public.calls_emit('calls_turn_probe_dead_letter',
    jsonb_build_object('setting_key', 'calls.config',
      'fingerprint', left(coalesce(p_fingerprint, ''), 64),
      'detail', left(coalesce(p_detail, ''), 500)),
    'calls-turn-probe-dead:' || left(coalesce(p_fingerprint, 'unknown'), 64));
  RETURN jsonb_build_object('ok', true, 'dead_lettered', true);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'calls_config_fingerprint(text,text,text,text,text)', 'calls_emit(text,jsonb,text)',
    'calls_turn_probe_dead_letter(text,text)',
    'calls_config_json()', 'calls_mode_save(text,text,integer)',
    'calls_config_save(text,text,text,text,boolean,text,text,text,boolean,text,integer,jsonb,text)',
    'admin_record_calls_test(boolean,text,text)', 'admin_clear_calls_config(text,integer)',
    'calls_config_for_token()', 'call_start(text,uuid)', 'call_end(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
  END LOOP;
END $$;
