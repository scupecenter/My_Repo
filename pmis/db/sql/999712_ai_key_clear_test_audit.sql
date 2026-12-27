-- 999712: clear a provider key (renumbered from 9987 on the union with main 84bf2fb7: 9987 is pmo_cycle_registry_guard in #1399, merged first; originally 9974, then 9981) + audit the AI connection test (Settings > AI). Additive: no new table, no new permission
-- key, no role change, no new grant on a table. Extracted onto current main from the stacked carriers that carried
-- these doors (key clear / DNS pinning / test audit, and redirect refusal in the API client); the stacks themselves
-- are not merged. A provider key could be replaced but never removed: an admin now clears it with a reason, step-up
-- (API side) and an audit row (no value in the audit). The sealed row is deleted, so ai_state().has_key reads false
-- with no ai_state redefinition and ai_key_enc() returns NULL: the next call goes without a key and fails closed at
-- the provider, exactly as for a provider that never had one. The connection test (one fixed ping, no workspace
-- data, made by the API under the same endpoint rules and external lock as a real call) now records every outcome
-- in the audit trail through admin_ai_test_audit; it writes no ai_calls row and needs no mode switched on.
-- Lexicographic order: 999712 sorts after 1661 (ai_provider, ai_state) and after 9970 (the last ai_state definition),
-- so every object referenced here already exists on a fresh database.

CREATE OR REPLACE FUNCTION admin_clear_ai_key(p_provider text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_provider IS NULL OR p_provider NOT IN ('local', 'external') THEN
    PERFORM public.wfe_err1('/provider', 'invalid', 'The provider is local or external.');
  END IF;
  DELETE FROM public.ai_provider WHERE provider = p_provider;
  IF NOT FOUND THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This provider has no key to clear.'));
  END IF;
  PERFORM public.log_audit_write('ai_key_clear', 'setting', 'ai.config', NULL, jsonb_build_object('provider', p_provider, 'has_key', false), btrim(p_reason));
  RETURN public.ai_state();
END $$;

DROP FUNCTION IF EXISTS admin_ai_test_audit(text, boolean, text, integer);
CREATE OR REPLACE FUNCTION admin_ai_test_audit(p_provider text, p_ok boolean, p_error text, p_ms integer, p_fingerprint text DEFAULT '') RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  IF p_provider IS NULL OR p_provider NOT IN ('local', 'external') THEN
    PERFORM public.wfe_err1('/provider', 'invalid', 'The provider is local or external.');
  END IF;
  PERFORM public.log_audit_write('ai_connection_test', 'setting', 'ai.config', NULL,
    jsonb_build_object('provider', p_provider, 'ok', coalesce(p_ok, false), 'error', left(coalesce(p_error, ''), 200), 'ms', greatest(coalesce(p_ms, 0), 0), 'fingerprint', left(coalesce(p_fingerprint, ''), 64)), 'AI connection test');
  RETURN jsonb_build_object('ok', coalesce(p_ok, false));
END $$;

-- PLAN14-10 activation gate state: the latest connection-test outcome for one provider. A
-- successful test goes stale ('none') once the key was replaced or cleared or the AI config was
-- saved after that test (endpoint, model or any other setting may have moved), so an external
-- provider activates only on a current successful test of the saved endpoint, model and sealed
-- key. A failed test stays 'failed' through key and config changes until a fresh test passes,
-- so a failure can never be laundered into an activation (API side enforces).
DROP FUNCTION IF EXISTS ai_connection_test_state(text);
CREATE OR REPLACE FUNCTION ai_connection_test_state(p_provider text, p_fingerprint text DEFAULT NULL) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_test_id bigint; v_ok boolean; v_key_id bigint; v_fingerprint text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  IF p_provider IS NULL OR p_provider NOT IN ('local', 'external') THEN
    PERFORM public.wfe_err1('/provider', 'invalid', 'The provider is local or external.');
  END IF;
  SELECT id, coalesce((after->>'ok')::boolean, false), coalesce(after->>'fingerprint', '') INTO v_test_id, v_ok, v_fingerprint
    FROM public.audit_log
   WHERE entity_id = 'ai.config' AND action = 'ai_connection_test' AND after->>'provider' = p_provider
   ORDER BY id DESC LIMIT 1;
  IF v_test_id IS NULL THEN RETURN 'none'; END IF;
  IF NOT v_ok THEN RETURN 'failed'; END IF;
  -- Package 25: the fingerprint is forced. A successful test carries only the exact
  -- endpoint/chat-model/embeddings-model fingerprint it tested; any other (or a legacy
  -- test row with no fingerprint) is 'none', never an activation.
  IF p_fingerprint IS NULL OR p_fingerprint = '' OR v_fingerprint <> p_fingerprint THEN RETURN 'none'; END IF;
  SELECT max(id) INTO v_key_id FROM public.audit_log
   WHERE entity_id = 'ai.config'
     AND (action = 'ai_config_update'
          OR (action IN ('ai_key_update', 'ai_key_clear', 'ai_provider_delete') AND after->>'provider' = p_provider));
  IF v_key_id IS NOT NULL AND v_key_id > v_test_id THEN RETURN 'none'; END IF;
  RETURN CASE WHEN v_ok THEN 'ok' ELSE 'failed' END;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['admin_clear_ai_key(text,text)', 'admin_ai_test_audit(text,boolean,text,integer,text)', 'ai_connection_test_state(text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_clear_ai_key(text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_ai_test_audit(text, boolean, text, integer, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION ai_connection_test_state(text, text) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ai_key_clear_test_audit_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'ai.config', 'doors', jsonb_build_array('admin_clear_ai_key', 'admin_ai_test_audit')),
        'Clear a provider key and audit the AI connection test (migration 999712). No new table, key or grant.');

-- Package 25 meeting summary dedupe: the artifacts list must carry the summary
-- provenance (source artifact_id, ai_written, ai_call_id) the summary door stores,
-- or a repeat summary call cannot find its existing row and stacks duplicates.
-- Provenance is returned for summary/decisions rows only; a transcript's consent
-- record stays out of the list. Same participant gate, pg_temp dropped.
DROP FUNCTION IF EXISTS public.meeting_artifacts_list(uuid);
CREATE OR REPLACE FUNCTION public.meeting_artifacts_list(p_meeting uuid, p_limit integer DEFAULT NULL, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE f jsonb := public.connect_adv_require('meeting_artifacts');
BEGIN
  IF NOT public.meeting_is_participant(p_meeting) THEN
    RAISE EXCEPTION 'not a participant of this meeting' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(x ORDER BY x.created_at, x.id) FROM (
    SELECT id, meeting_id, kind, body, storage_key, language, segments, redacted_at, created_by, created_at,
      CASE WHEN kind IN ('summary', 'decisions') THEN consent ELSE '{}'::jsonb END AS consent,
      (created_at + ((f ->> 'artifact_retention_days')::int || ' days')::interval) AS retain_until
    FROM public.connect_meeting_artifacts WHERE meeting_id = p_meeting
    ORDER BY created_at, id LIMIT p_limit OFFSET coalesce(p_offset, 0)) x), '[]'::jsonb);
END $$;

-- Package 25 full provider delete + unbounded pagination. Deleting a provider
-- removes its endpoint/models/embeddings model and its sealed key in one door;
-- deleting the active provider switches AI off, and fallback plus the external
-- unlock drop with it, so a stale draft save cannot resurrect what was deleted.
-- The audit carries the provider name only, never a secret or endpoint value.
CREATE OR REPLACE FUNCTION admin_delete_ai_provider(p_provider text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE c jsonb; v jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_provider IS NULL OR p_provider NOT IN ('local', 'external') THEN
    PERFORM public.wfe_err1('/provider', 'invalid', 'The provider is local or external.');
  END IF;
  PERFORM 1 FROM public.settings WHERE key = 'ai.config' FOR UPDATE;
  c := public.ai_cfg();
  DELETE FROM public.ai_provider WHERE provider = p_provider;
  v := jsonb_set(c, ARRAY['providers', p_provider],
    '{"endpoint_url": "", "models": [], "default_model": "", "embeddings_model": "", "timeout_ms": 30000}'::jsonb, true);
  v := jsonb_set(v, ARRAY['fallback'], 'false'::jsonb, true);
  IF p_provider = 'external' THEN v := jsonb_set(v, ARRAY['external_allowed'], 'false'::jsonb, true); END IF;
  IF c ->> 'provider' = p_provider THEN v := jsonb_set(v, ARRAY['access'], '"off"'::jsonb, true); END IF;
  UPDATE public.settings SET value = v, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'ai.config';
  PERFORM public.log_audit_write('ai_provider_delete', 'setting', 'ai.config', NULL,
    jsonb_build_object('provider', p_provider, 'has_key', false, 'configured', false), btrim(p_reason));
  RETURN public.ai_state();
END $$;

-- Pagination with no hard cap: limit/offset page the whole day; the one-argument
-- shape keeps working through the defaults. Same admin gate, same row shape.
DROP FUNCTION IF EXISTS ai_calls_of_day(date);
CREATE OR REPLACE FUNCTION ai_calls_of_day(p_day date DEFAULT NULL, p_limit integer DEFAULT 200, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE d date := coalesce(p_day, now()::date);
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 1001 OR p_offset IS NULL OR p_offset < 0 THEN
    PERFORM public.wfe_err1('/limit', 'invalid', 'limit is 1..1001 and offset is >= 0.');
  END IF;
  RETURN coalesce((SELECT jsonb_agg(j ORDER BY ts DESC, id DESC) FROM (
    SELECT c.created_at AS ts, c.id AS id, jsonb_build_object('id', c.id, 'feature', c.feature, 'provider', c.provider, 'model', c.model, 'status', c.status, 'error_code', c.error_code,
             'request_bytes', c.request_bytes, 'response_bytes', c.response_bytes, 'created_at', c.created_at, 'finished_at', c.finished_at,
             'user', public.wfe_user_ref(c.user_id), 'prompt_text', c.prompt_text, 'response_text', c.response_text) AS j
      FROM public.ai_calls c WHERE c.created_at >= d::timestamptz AND c.created_at < (d + 1)::timestamptz
      ORDER BY c.created_at DESC, c.id DESC LIMIT p_limit OFFSET p_offset) z), '[]'::jsonb);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['admin_delete_ai_provider(text,text)', 'ai_calls_of_day(date,integer,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_delete_ai_provider(text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION ai_calls_of_day(date, integer, integer) TO pmis_app;
  END IF;
END $$;

DO $$
BEGIN
  ALTER FUNCTION public.meeting_artifacts_list(uuid, integer, integer) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.meeting_artifacts_list(uuid, integer, integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.meeting_artifacts_list(uuid, integer, integer) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.meeting_artifacts_list(uuid, integer, integer) TO pmis_app;
  END IF;
END $$;
