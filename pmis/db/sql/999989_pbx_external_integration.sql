-- 999989_pbx_external_integration: PBX telephony as an external integration kind
-- (off by default, admin-activated, point 53).
-- Mirror: db/sql/999989_pbx_external_integration.sql (kept identical to
-- prisma/migrations/999989_pbx_external_integration/migration.sql).
--
-- WHAT THIS CHANGES. PBX joins the external integrations as kind 'pbx' so a
-- System Admin only enters data and activates: pbx_provider/base_url/test_path/
-- originate_path/extension/caller_id/trunk/direction/recording_enabled/
-- webhook_enabled/timezone in config, the sealed secret envelope
-- {"api_token","webhook_secret"} (never returned), a recorded real connection
-- test that must succeed before enabling, click-to-call originate through the
-- provider API, and a signed inbound webhook. Tables: pbx_calls (deduped call
-- log for originated and webhook-recorded calls), pbx_connection_tests. Both
-- guarded, RLS definer-only, data-reset KEEP. Additive and safe to repeat, in
-- any order with the other kind migrations: the settings-kind CHECK is rebuilt
-- additively and ext_settings_json()/ext_setting_save() are patched from
-- pg_get_functiondef(), so no kind added by another migration is ever dropped.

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
  IF NOT ('pbx' = ANY(kinds)) THEN kinds := array_append(kinds, 'pbx'); END IF;
  EXECUTE format('ALTER TABLE public.ext_integration_settings ADD CONSTRAINT ext_integration_settings_kind_check CHECK (kind IN (%s))',
    (SELECT string_agg(quote_literal(k), ', ') FROM unnest(kinds) AS k));
END $$;

DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.ext_settings_json()'::regprocedure);
  IF position('''pbx''' IN d) = 0 THEN
    IF position('(''release'', 5)' IN d) = 0 THEN
      RAISE EXCEPTION 'ext_settings_json: the release entry to patch was not found';
    END IF;
    EXECUTE replace(d, '(''release'', 5)', '(''release'', 5), (''pbx'', 22)');
  END IF;
END $$;

DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.ext_setting_save(text,boolean,jsonb,text,boolean,text)'::regprocedure);
  IF position('''pbx''' IN d) = 0 THEN
    IF position('''scim'', ''esign''' IN d) = 0 THEN
      RAISE EXCEPTION 'ext_setting_save: the kind list to patch was not found';
    END IF;
    EXECUTE replace(d, '''scim'', ''esign''', '''pbx'', ''scim'', ''esign''');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.pbx_calls (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dedup_key         text NOT NULL UNIQUE CHECK (char_length(btrim(dedup_key)) BETWEEN 1 AND 512),
  provider_call_id  text CHECK (provider_call_id IS NULL OR char_length(provider_call_id) BETWEEN 1 AND 200),
  direction         text NOT NULL DEFAULT 'outbound' CHECK (direction IN ('inbound', 'outbound')),
  status            text NOT NULL DEFAULT 'queued'
                    CHECK (status IN ('queued', 'sent', 'received', 'ringing', 'answered', 'completed', 'failed', 'dead_letter', 'busy', 'no_answer', 'cancelled')),
  event_type        text CHECK (event_type IS NULL OR char_length(event_type) BETWEEN 1 AND 120),
  from_number       text CHECK (from_number IS NULL OR char_length(from_number) <= 40),
  to_number         text CHECK (to_number IS NULL OR char_length(to_number) <= 40),
  extension         text CHECK (extension IS NULL OR char_length(extension) <= 20),
  caller_id         text CHECK (caller_id IS NULL OR char_length(caller_id) <= 40),
  trunk             text CHECK (trunk IS NULL OR char_length(trunk) <= 81),
  recording_enabled boolean NOT NULL DEFAULT false,
  duration_seconds  integer CHECK (duration_seconds IS NULL OR duration_seconds BETWEEN 0 AND 86400),
  attempts          integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  error             text,
  created_by        uuid REFERENCES public.users (id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pbx_calls_created_idx ON public.pbx_calls (created_at DESC);
CREATE INDEX IF NOT EXISTS pbx_calls_provider_idx ON public.pbx_calls (provider_call_id) WHERE provider_call_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.pbx_connection_tests (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ok         boolean NOT NULL,
  detail     jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detail) = 'object'),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pbx_connection_tests_created_idx ON public.pbx_connection_tests (created_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pbx_calls', 'pbx_connection_tests'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS b_%s_guarded ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER b_%s_guarded BEFORE INSERT OR UPDATE OR DELETE ON public.%I '
      'FOR EACH ROW EXECUTE FUNCTION public.ext_guarded()', t, t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
    EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO pmis_reset_owner', t);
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

ALTER TABLE public.pbx_calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pbx_calls FORCE ROW LEVEL SECURITY;
ALTER TABLE public.pbx_connection_tests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pbx_connection_tests FORCE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.pbx_call_json(p public.pbx_calls) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'dedup_key', p.dedup_key,
    'provider_call_id', p.provider_call_id, 'direction', p.direction, 'status', p.status,
    'event_type', p.event_type, 'from_number', p.from_number, 'to_number', p.to_number,
    'extension', p.extension, 'caller_id', p.caller_id, 'trunk', p.trunk,
    'recording_enabled', p.recording_enabled, 'duration_seconds', p.duration_seconds,
    'attempts', p.attempts, 'error', p.error,
    'created_at', p.created_at, 'updated_at', p.updated_at)
$$;

CREATE OR REPLACE FUNCTION public.pbx_connection_record(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.pbx_connection_tests%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.pbx_connection_tests (ok, detail, created_by)
  VALUES (COALESCE((p_json ->> 'ok')::boolean, false),
          jsonb_build_object('provider', p_json ->> 'provider',
                             'status', p_json -> 'status', 'error', p_json ->> 'error'),
          public.app_actor())
  RETURNING * INTO row;
  PERFORM public.ext_audit('pbx_connection_test', 'pbx_connection_test', row.id::text, NULL,
    jsonb_build_object('ok', row.ok), btrim(p_reason));
  RETURN jsonb_build_object('id', row.id, 'ok', row.ok, 'detail', row.detail, 'created_at', row.created_at);
END $$;

CREATE OR REPLACE FUNCTION public.pbx_call_begin(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE call public.pbx_calls%ROWTYPE; inserted boolean;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.ext_require_enabled('pbx');
  INSERT INTO public.pbx_calls (dedup_key, direction, status, from_number, to_number,
      extension, caller_id, trunk, recording_enabled, created_by)
  VALUES (p_json ->> 'dedup_key', 'outbound', 'queued',
          NULLIF(p_json ->> 'from_number', ''), NULLIF(p_json ->> 'to_number', ''),
          NULLIF(p_json ->> 'extension', ''), NULLIF(p_json ->> 'caller_id', ''),
          NULLIF(p_json ->> 'trunk', ''),
          COALESCE((p_json ->> 'recording_enabled')::boolean, false), public.app_actor())
  ON CONFLICT (dedup_key) DO NOTHING
  RETURNING * INTO call;
  inserted := call.id IS NOT NULL;
  IF NOT inserted THEN
    SELECT * INTO call FROM public.pbx_calls WHERE dedup_key = p_json ->> 'dedup_key';
  ELSE
    PERFORM public.ext_audit('pbx_call_begin', 'pbx_call', call.id::text, NULL,
      jsonb_build_object('direction', 'outbound', 'to_number', call.to_number), btrim(p_reason));
  END IF;
  RETURN jsonb_build_object('call', public.pbx_call_json(call), 'duplicate', NOT inserted);
END $$;

CREATE OR REPLACE FUNCTION public.pbx_call_mark(p_id uuid, p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE call public.pbx_calls%ROWTYPE; v_status text := COALESCE(p_json ->> 'status', '');
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF v_status NOT IN ('sent', 'failed', 'dead_letter') THEN PERFORM public.wf_err('validation_failed'); END IF;
  UPDATE public.pbx_calls SET
    status = v_status,
    provider_call_id = COALESCE(NULLIF(p_json ->> 'provider_call_id', ''), provider_call_id),
    error = NULLIF(left(COALESCE(p_json ->> 'error', ''), 1000), ''),
    attempts = attempts + greatest(1, least(coalesce((p_json ->> 'attempts')::integer, 1), 3)),
    updated_at = now()
  WHERE id = p_id RETURNING * INTO call;
  IF call.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_audit('pbx_call_mark', 'pbx_call', call.id::text, NULL,
    jsonb_build_object('status', v_status, 'error', call.error), btrim(p_reason));
  RETURN public.pbx_call_json(call);
END $$;

CREATE OR REPLACE FUNCTION public.pbx_calls_list(p_limit integer DEFAULT 100, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
       OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  RETURN jsonb_build_object(
    'items', COALESCE((
      SELECT jsonb_agg(public.pbx_call_json(c) ORDER BY c.created_at DESC, c.id DESC)
      FROM (SELECT * FROM public.pbx_calls ORDER BY created_at DESC, id DESC
        LIMIT greatest(1, least(coalesce(p_limit, 100), 500)) OFFSET greatest(0, coalesce(p_offset, 0))) c), '[]'::jsonb),
    'total', (SELECT count(*)::int FROM public.pbx_calls),
    'limit', greatest(1, least(coalesce(p_limit, 100), 500)),
    'offset', greatest(0, coalesce(p_offset, 0)),
    'next_offset', CASE WHEN greatest(0, coalesce(p_offset, 0)) + greatest(1, least(coalesce(p_limit, 100), 500)) <
        (SELECT count(*) FROM public.pbx_calls)
      THEN greatest(0, coalesce(p_offset, 0)) + greatest(1, least(coalesce(p_limit, 100), 500)) ELSE NULL END);
END $$;

CREATE OR REPLACE FUNCTION public.pbx_webhook_record(p_json jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE call public.pbx_calls%ROWTYPE; inserted boolean; v_status text;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'pbx_webhook' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed pbx_webhook job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_require_enabled('pbx');
  v_status := CASE WHEN COALESCE(p_json ->> 'status', '') IN
      ('received', 'ringing', 'answered', 'completed', 'failed', 'busy', 'no_answer', 'cancelled')
    THEN p_json ->> 'status' ELSE 'received' END;
  INSERT INTO public.pbx_calls (dedup_key, provider_call_id, direction, status, event_type,
      from_number, to_number, duration_seconds)
  VALUES (p_json ->> 'dedup_key', NULLIF(p_json ->> 'provider_call_id', ''),
          CASE WHEN p_json ->> 'direction' = 'outbound' THEN 'outbound' ELSE 'inbound' END,
          v_status, NULLIF(p_json ->> 'event_type', ''),
          NULLIF(p_json ->> 'from_number', ''), NULLIF(p_json ->> 'to_number', ''),
          NULLIF(p_json ->> 'duration_seconds', '')::integer)
  ON CONFLICT (dedup_key) DO NOTHING
  RETURNING * INTO call;
  inserted := call.id IS NOT NULL;
  IF NOT inserted THEN
    SELECT * INTO call FROM public.pbx_calls WHERE dedup_key = p_json ->> 'dedup_key';
  ELSE
    PERFORM public.ext_audit('pbx_webhook_record', 'pbx_call', call.id::text, NULL,
      jsonb_build_object('event_type', call.event_type, 'status', call.status),
      'Signed PBX webhook delivery.');
  END IF;
  RETURN jsonb_build_object('ok', true, 'duplicate', NOT inserted, 'call', public.pbx_call_json(call));
END $$;

DO $$
DECLARE def text; marker text := '''api_tokens'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('pbx_calls' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no api_tokens row to patch'; END IF;
    EXECUTE replace(def, marker, marker || '''pbx_calls'', ''pbx_connection_tests'', ');
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pbx_call_json(pbx_calls)',
      'pbx_connection_record(jsonb,text)', 'pbx_call_begin(jsonb,text)',
      'pbx_call_mark(uuid,jsonb,text)', 'pbx_calls_list(integer,integer)', 'pbx_webhook_record(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION pbx_connection_record(jsonb, text),
      pbx_call_begin(jsonb, text), pbx_call_mark(uuid, jsonb, text),
      pbx_calls_list(integer,integer), pbx_webhook_record(jsonb) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pbx_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'pbx',
          'tables', jsonb_build_array('pbx_calls', 'pbx_connection_tests')),
        'PBX telephony connector (migration 999989).');
