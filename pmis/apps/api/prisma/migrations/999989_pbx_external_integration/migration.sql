-- 999989_pbx_external_integration: PBX telephony as an external integration kind
-- (off by default, admin-activated, point 53).
-- Mirror: db/sql/999989_pbx_external_integration.sql (kept identical to
-- prisma/migrations/999989_pbx_external_integration/migration.sql).
--
-- WHAT THIS CHANGES. PBX joins the external integrations as kind 'pbx' so a
-- System Admin only enters data and activates: pbx_provider/base_url/test_path/
-- originate_path/extensions_path/recordings_path/cdr_path/sip_domain/
-- sip_transport/sip_port/extension/caller_id/trunk/direction/conflict_policy/
-- pbx_field_map/recording_enabled/webhook_enabled/timezone in config, the
-- sealed secret envelope {"api_token","webhook_secret"} (never returned), a
-- recorded real connection test that must succeed before enabling,
-- click-to-call originate through the provider API, a signed inbound webhook
-- and a paginated provider pull (extensions/recordings/CDR). Inbound events
-- are applied to LOCAL entities (pbx_extensions, pbx_calls, pbx_recordings,
-- pbx_cdr with real foreign keys) through the admin field map and conflict
-- policy, and every applied call status enters the ONE automation outbox
-- (automation_event_outbox via automation_emit_event) from a trigger; no
-- parallel queue exists. A scheduled sync tick (job_registry pbx_sync, every
-- minute, signed job pbx_sync) pulls on sync_interval_minutes while enabled;
-- an admin door links an extension to its system user (user_id). Tables: pbx_calls, pbx_extensions, pbx_recordings,
-- pbx_cdr, pbx_connection_tests. All guarded, FORCE RLS definer-only,
-- data-reset KEEP, and pbx_delete_all() wipes every PBX row. Additive and
-- safe to repeat, in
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
  extension_id      uuid,
  conflict_status   text NOT NULL DEFAULT 'none'
                    CHECK (conflict_status IN ('none', 'conflict', 'resolved_external', 'resolved_local')),
  applied_at        timestamptz,
  created_by        uuid REFERENCES public.users (id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.pbx_calls ADD COLUMN IF NOT EXISTS extension_id uuid;
ALTER TABLE public.pbx_calls ADD COLUMN IF NOT EXISTS conflict_status text NOT NULL DEFAULT 'none';
ALTER TABLE public.pbx_calls ADD COLUMN IF NOT EXISTS applied_at timestamptz;
CREATE INDEX IF NOT EXISTS pbx_calls_created_idx ON public.pbx_calls (created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS pbx_calls_provider_uidx ON public.pbx_calls (provider_call_id) WHERE provider_call_id IS NOT NULL;

-- Local SIP extension entity: one row per extension number, optionally linked
-- to the system user who owns it (real FK, SET NULL when the user goes).
CREATE TABLE IF NOT EXISTS public.pbx_extensions (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  extension             text NOT NULL UNIQUE CHECK (char_length(btrim(extension)) BETWEEN 1 AND 20),
  provider_extension_id text UNIQUE CHECK (provider_extension_id IS NULL OR char_length(provider_extension_id) BETWEEN 1 AND 200),
  display_name          text CHECK (display_name IS NULL OR char_length(display_name) <= 200),
  sip_username          text CHECK (sip_username IS NULL OR char_length(sip_username) <= 120),
  status                text NOT NULL DEFAULT 'unknown'
                        CHECK (status IN ('registered', 'unregistered', 'busy', 'ringing', 'unknown', 'disabled')),
  user_id               uuid REFERENCES public.users (id) ON DELETE SET NULL,
  last_seen_at          timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pbx_extensions_user_idx ON public.pbx_extensions (user_id) WHERE user_id IS NOT NULL;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pbx_calls_extension_fk') THEN
    ALTER TABLE public.pbx_calls ADD CONSTRAINT pbx_calls_extension_fk
      FOREIGN KEY (extension_id) REFERENCES public.pbx_extensions (id) ON DELETE SET NULL;
  END IF;
END $$;

-- Local recording entity: metadata only, never a signed URL or secret; the
-- provider reference is fetched through the pinned path when needed.
CREATE TABLE IF NOT EXISTS public.pbx_recordings (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id               uuid NOT NULL REFERENCES public.pbx_calls (id) ON DELETE CASCADE,
  provider_recording_id text NOT NULL UNIQUE CHECK (char_length(btrim(provider_recording_id)) BETWEEN 1 AND 200),
  format                text CHECK (format IS NULL OR char_length(format) <= 20),
  duration_seconds      integer CHECK (duration_seconds IS NULL OR duration_seconds BETWEEN 0 AND 86400),
  size_bytes            bigint CHECK (size_bytes IS NULL OR size_bytes >= 0),
  status                text NOT NULL DEFAULT 'ready'
                        CHECK (status IN ('ready', 'processing', 'failed', 'deleted')),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pbx_recordings_call_idx ON public.pbx_recordings (call_id);

-- Local CDR entity: one call-detail record per call, FK to call + extension.
CREATE TABLE IF NOT EXISTS public.pbx_cdr (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id           uuid NOT NULL UNIQUE REFERENCES public.pbx_calls (id) ON DELETE CASCADE,
  extension_id      uuid REFERENCES public.pbx_extensions (id) ON DELETE SET NULL,
  provider_call_id  text CHECK (provider_call_id IS NULL OR char_length(provider_call_id) BETWEEN 1 AND 200),
  disposition       text CHECK (disposition IS NULL OR char_length(disposition) <= 60),
  bill_seconds      integer CHECK (bill_seconds IS NULL OR bill_seconds BETWEEN 0 AND 86400),
  ring_seconds      integer CHECK (ring_seconds IS NULL OR ring_seconds BETWEEN 0 AND 86400),
  started_at        timestamptz,
  answered_at       timestamptz,
  ended_at          timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pbx_cdr_extension_idx ON public.pbx_cdr (extension_id) WHERE extension_id IS NOT NULL;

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
  FOREACH t IN ARRAY ARRAY['pbx_calls', 'pbx_extensions', 'pbx_recordings', 'pbx_cdr', 'pbx_connection_tests'] LOOP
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
ALTER TABLE public.pbx_extensions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pbx_extensions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.pbx_recordings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pbx_recordings FORCE ROW LEVEL SECURITY;
ALTER TABLE public.pbx_cdr ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pbx_cdr FORCE ROW LEVEL SECURITY;
ALTER TABLE public.pbx_connection_tests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pbx_connection_tests FORCE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.pbx_touch() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- The ONE outbox: every applied call status enters automation_event_outbox
-- through the canonical automation_emit_event intake (deduped per call +
-- status + attempts), in the caller's transaction. No PBX queue exists.
-- Subject carries ids/status only, never numbers or secrets.
CREATE OR REPLACE FUNCTION public.pbx_call_outbox_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE dedupe text;
BEGIN
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NULL THEN RETURN NEW; END IF;
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN RETURN NEW; END IF;
  dedupe := 'pbx:call:' || NEW.id::text || ':' || NEW.status || ':' || NEW.attempts::text;
  PERFORM public.automation_emit_event('pbx', 'call_' || NEW.status,
    jsonb_build_object('subject_id', NEW.id, 'call_id', NEW.id,
      'provider_call_id', NEW.provider_call_id, 'direction', NEW.direction,
      'status', NEW.status, 'conflict_status', NEW.conflict_status,
      'occurrence_key', dedupe),
    dedupe);
  RETURN NEW;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pbx_calls', 'pbx_extensions', 'pbx_recordings', 'pbx_cdr'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS a_pbx_touch ON public.%I', t);
    EXECUTE format('CREATE TRIGGER a_pbx_touch BEFORE UPDATE ON public.%I '
      'FOR EACH ROW EXECUTE FUNCTION public.pbx_touch()', t);
  END LOOP;
END $$;
DROP TRIGGER IF EXISTS z_pbx_call_outbox_ins ON public.pbx_calls;
CREATE TRIGGER z_pbx_call_outbox_ins AFTER INSERT ON public.pbx_calls
  FOR EACH ROW EXECUTE FUNCTION public.pbx_call_outbox_trg();
DROP TRIGGER IF EXISTS z_pbx_call_outbox_upd ON public.pbx_calls;
CREATE TRIGGER z_pbx_call_outbox_upd AFTER UPDATE OF status ON public.pbx_calls
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.pbx_call_outbox_trg();

CREATE OR REPLACE FUNCTION public.pbx_call_json(p public.pbx_calls) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'dedup_key', p.dedup_key,
    'provider_call_id', p.provider_call_id, 'direction', p.direction, 'status', p.status,
    'event_type', p.event_type, 'from_number', p.from_number, 'to_number', p.to_number,
    'extension', p.extension, 'caller_id', p.caller_id, 'trunk', p.trunk,
    'recording_enabled', p.recording_enabled, 'duration_seconds', p.duration_seconds,
    'attempts', p.attempts, 'error', p.error, 'extension_id', p.extension_id,
    'conflict_status', p.conflict_status, 'applied_at', p.applied_at,
    'created_at', p.created_at, 'updated_at', p.updated_at)
$$;

CREATE OR REPLACE FUNCTION public.pbx_extension_json(p public.pbx_extensions) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'extension', p.extension,
    'provider_extension_id', p.provider_extension_id, 'display_name', p.display_name,
    'sip_username', p.sip_username, 'status', p.status, 'user_id', p.user_id,
    'last_seen_at', p.last_seen_at, 'created_at', p.created_at, 'updated_at', p.updated_at)
$$;

CREATE OR REPLACE FUNCTION public.pbx_recording_json(p public.pbx_recordings) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'call_id', p.call_id,
    'provider_recording_id', p.provider_recording_id, 'format', p.format,
    'duration_seconds', p.duration_seconds, 'size_bytes', p.size_bytes,
    'status', p.status, 'created_at', p.created_at, 'updated_at', p.updated_at)
$$;

CREATE OR REPLACE FUNCTION public.pbx_cdr_json(p public.pbx_cdr) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'call_id', p.call_id,
    'extension_id', p.extension_id, 'provider_call_id', p.provider_call_id,
    'disposition', p.disposition, 'bill_seconds', p.bill_seconds,
    'ring_seconds', p.ring_seconds, 'started_at', p.started_at,
    'answered_at', p.answered_at, 'ended_at', p.ended_at,
    'created_at', p.created_at, 'updated_at', p.updated_at)
$$;

CREATE OR REPLACE FUNCTION public.pbx_connection_record(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.pbx_connection_tests%ROWTYPE;
BEGIN
  -- The scheduled tick (signed job pbx_sync, no person) records its dead-letter
  -- here; anyone else still needs the signed-in System Admin proof.
  IF public.app_actor() IS NULL THEN
    IF public.app_ctx_get('job_name') IS DISTINCT FROM 'pbx_sync' THEN
      RAISE EXCEPTION 'permission denied: this door runs only as the signed pbx_sync job'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSE
    PERFORM public.calc_require_admin('admin.settings', true);
  END IF;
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
DECLARE call public.pbx_calls%ROWTYPE; inserted boolean; v_ext_id uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.ext_require_enabled('pbx');
  IF NULLIF(p_json ->> 'extension', '') IS NOT NULL THEN
    INSERT INTO public.pbx_extensions (extension, last_seen_at)
    VALUES (left(p_json ->> 'extension', 20), now())
    ON CONFLICT (extension) DO UPDATE SET last_seen_at = now()
    RETURNING id INTO v_ext_id;
  END IF;
  INSERT INTO public.pbx_calls (dedup_key, direction, status, from_number, to_number,
      extension, extension_id, caller_id, trunk, recording_enabled, created_by)
  VALUES (p_json ->> 'dedup_key', 'outbound', 'queued',
          NULLIF(p_json ->> 'from_number', ''), NULLIF(p_json ->> 'to_number', ''),
          NULLIF(p_json ->> 'extension', ''), v_ext_id, NULLIF(p_json ->> 'caller_id', ''),
          NULLIF(p_json ->> 'trunk', ''),
          COALESCE((p_json ->> 'recording_enabled')::boolean, false), public.app_actor())
  ON CONFLICT (dedup_key) DO NOTHING
  RETURNING * INTO call;
  inserted := call.id IS NOT NULL;
  IF NOT inserted THEN
    SELECT * INTO call FROM public.pbx_calls WHERE dedup_key = p_json ->> 'dedup_key';
  ELSE
    PERFORM public.ext_audit('pbx_call_begin', 'pbx_call', call.id::text, NULL,
      jsonb_build_object('direction', 'outbound'), btrim(p_reason));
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

CREATE OR REPLACE FUNCTION public.pbx_apply_extension(p_json jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_id uuid;
  v_ext text := NULLIF(btrim(COALESCE(p_json ->> 'extension', '')), '');
  v_provider text := NULLIF(left(COALESCE(p_json ->> 'provider_extension_id', ''), 200), '');
  v_status text := CASE WHEN COALESCE(p_json ->> 'extension_status', '') IN
      ('registered', 'unregistered', 'busy', 'ringing', 'unknown', 'disabled')
      THEN p_json ->> 'extension_status' ELSE 'unknown' END;
BEGIN
  IF v_ext IS NULL AND v_provider IS NULL THEN RETURN NULL; END IF;
  -- The provider extension id is the stable identity: a renumbered extension
  -- updates its own row instead of colliding with the unique provider id.
  IF v_provider IS NOT NULL THEN
    SELECT id INTO v_id FROM public.pbx_extensions WHERE provider_extension_id = v_provider;
    IF v_id IS NOT NULL THEN
      UPDATE public.pbx_extensions SET
        extension = CASE WHEN v_ext IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM public.pbx_extensions o
             WHERE o.extension = left(v_ext, 20) AND o.id <> v_id)
          THEN left(v_ext, 20) ELSE extension END,
        display_name = COALESCE(NULLIF(left(COALESCE(p_json ->> 'extension_name', ''), 200), ''), display_name),
        sip_username = COALESCE(NULLIF(left(COALESCE(p_json ->> 'sip_username', ''), 120), ''), sip_username),
        status = CASE WHEN v_status <> 'unknown' THEN v_status ELSE status END,
        last_seen_at = now()
      WHERE id = v_id;
      RETURN v_id;
    END IF;
  END IF;
  IF v_ext IS NULL THEN RETURN NULL; END IF;
  INSERT INTO public.pbx_extensions (extension, provider_extension_id, display_name,
      sip_username, status, last_seen_at)
  VALUES (left(v_ext, 20), v_provider,
      NULLIF(left(COALESCE(p_json ->> 'extension_name', ''), 200), ''),
      NULLIF(left(COALESCE(p_json ->> 'sip_username', ''), 120), ''),
      v_status, now())
  ON CONFLICT (extension) DO UPDATE SET
    provider_extension_id = CASE
      WHEN EXCLUDED.provider_extension_id IS NULL THEN public.pbx_extensions.provider_extension_id
      WHEN EXISTS (SELECT 1 FROM public.pbx_extensions o
                    WHERE o.provider_extension_id = EXCLUDED.provider_extension_id
                      AND o.id <> public.pbx_extensions.id)
        THEN public.pbx_extensions.provider_extension_id
      ELSE EXCLUDED.provider_extension_id END,
    display_name = COALESCE(EXCLUDED.display_name, public.pbx_extensions.display_name),
    sip_username = COALESCE(EXCLUDED.sip_username, public.pbx_extensions.sip_username),
    status = CASE WHEN EXCLUDED.status <> 'unknown' THEN EXCLUDED.status ELSE public.pbx_extensions.status END,
    last_seen_at = now()
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- Apply one provider call event to the LOCAL entities: extension upsert,
-- call insert-or-conflict under the admin conflict policy (manual keeps the
-- local row and flags conflict; external_wins updates; local_wins keeps),
-- recording + CDR upserts by FK. The conflict policy governs the whole
-- event: under manual/local_wins a differing event overwrites neither the
-- call nor its recording, CDR or extension fields. A replay of the exact
-- dedup_key answers duplicate true; a new event for a known call does not.
-- A recording row with no call reference is skipped visibly (no phantom
-- call is invented to hold it). The outbox trigger fires on status change.
CREATE OR REPLACE FUNCTION public.pbx_apply_call(p_json jsonb, p_policy text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  call public.pbx_calls%ROWTYPE; ext public.pbx_extensions%ROWTYPE;
  v_status text; v_policy text := CASE WHEN p_policy IN ('manual', 'external_wins', 'local_wins')
    THEN p_policy ELSE 'manual' END;
  v_ext text := NULLIF(btrim(COALESCE(p_json ->> 'extension', '')), '');
  v_provider text := NULLIF(p_json ->> 'provider_call_id', '');
  inserted boolean := false; differs boolean := false; replay boolean := false;
  apply_children boolean := true; rec jsonb; cdr jsonb;
BEGIN
  v_status := CASE WHEN COALESCE(p_json ->> 'status', '') IN
      ('received', 'ringing', 'answered', 'completed', 'failed', 'busy', 'no_answer', 'cancelled', 'sent')
    THEN p_json ->> 'status' ELSE 'received' END;
  IF v_provider IS NOT NULL THEN
    SELECT * INTO call FROM public.pbx_calls WHERE provider_call_id = v_provider FOR UPDATE;
  END IF;
  IF call.id IS NOT NULL AND call.dedup_key = p_json ->> 'dedup_key' THEN
    replay := true;
  ELSIF call.id IS NULL THEN
    SELECT * INTO call FROM public.pbx_calls WHERE dedup_key = p_json ->> 'dedup_key' FOR UPDATE;
    replay := call.id IS NOT NULL;
  END IF;
  IF call.id IS NULL AND p_json ->> 'kind' = 'recording' AND v_provider IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'duplicate', false, 'skipped', true,
      'conflict', false, 'conflict_status', 'none', 'call', NULL);
  END IF;
  IF call.id IS NOT NULL THEN
    differs := call.status <> v_status
      OR (NULLIF(p_json ->> 'duration_seconds', '') IS NOT NULL
          AND call.duration_seconds IS DISTINCT FROM NULLIF(p_json ->> 'duration_seconds', '')::integer)
      OR (NULLIF(p_json ->> 'from_number', '') IS NOT NULL
          AND call.from_number IS DISTINCT FROM NULLIF(p_json ->> 'from_number', ''))
      OR (NULLIF(p_json ->> 'to_number', '') IS NOT NULL
          AND call.to_number IS DISTINCT FROM NULLIF(p_json ->> 'to_number', ''));
  END IF;
  apply_children := call.id IS NULL OR NOT differs OR v_policy = 'external_wins';
  IF v_ext IS NOT NULL OR NULLIF(p_json ->> 'provider_extension_id', '') IS NOT NULL THEN
    IF apply_children THEN
      SELECT * INTO ext FROM public.pbx_extensions
       WHERE id = public.pbx_apply_extension(p_json);
    ELSE
      -- Conflict kept local: link the existing extension row for the FK
      -- without overwriting its fields from the differing event.
      SELECT * INTO ext FROM public.pbx_extensions
       WHERE extension = left(v_ext, 20)
          OR provider_extension_id = NULLIF(p_json ->> 'provider_extension_id', '')
       ORDER BY (provider_extension_id = NULLIF(p_json ->> 'provider_extension_id', '')) DESC
       LIMIT 1;
    END IF;
  END IF;
  IF call.id IS NULL THEN
    INSERT INTO public.pbx_calls (dedup_key, provider_call_id, direction, status, event_type,
        from_number, to_number, extension, extension_id, duration_seconds, applied_at)
    VALUES (p_json ->> 'dedup_key', v_provider,
            CASE WHEN p_json ->> 'direction' = 'outbound' THEN 'outbound' ELSE 'inbound' END,
            v_status, NULLIF(p_json ->> 'event_type', ''),
            NULLIF(p_json ->> 'from_number', ''), NULLIF(p_json ->> 'to_number', ''),
            v_ext, ext.id, NULLIF(p_json ->> 'duration_seconds', '')::integer, now())
    ON CONFLICT (dedup_key) DO NOTHING
    RETURNING * INTO call;
    inserted := call.id IS NOT NULL;
    IF NOT inserted THEN
      SELECT * INTO call FROM public.pbx_calls WHERE dedup_key = p_json ->> 'dedup_key';
      replay := true;
    END IF;
  ELSIF differs AND v_policy = 'external_wins' THEN
    UPDATE public.pbx_calls SET status = v_status,
      event_type = COALESCE(NULLIF(p_json ->> 'event_type', ''), event_type),
      from_number = COALESCE(NULLIF(p_json ->> 'from_number', ''), from_number),
      to_number = COALESCE(NULLIF(p_json ->> 'to_number', ''), to_number),
      duration_seconds = COALESCE(NULLIF(p_json ->> 'duration_seconds', '')::integer, duration_seconds),
      provider_call_id = COALESCE(provider_call_id, v_provider),
      extension = COALESCE(v_ext, extension), extension_id = COALESCE(ext.id, extension_id),
      conflict_status = 'resolved_external', applied_at = now()
    WHERE id = call.id RETURNING * INTO call;
  ELSIF differs THEN
    UPDATE public.pbx_calls SET
      conflict_status = CASE WHEN v_policy = 'manual' THEN 'conflict' ELSE 'resolved_local' END,
      provider_call_id = COALESCE(provider_call_id, v_provider),
      extension_id = COALESCE(extension_id, ext.id)
    WHERE id = call.id RETURNING * INTO call;
  ELSE
    UPDATE public.pbx_calls SET provider_call_id = COALESCE(provider_call_id, v_provider),
      extension_id = COALESCE(extension_id, ext.id), applied_at = now()
    WHERE id = call.id RETURNING * INTO call;
  END IF;
  IF apply_children THEN
    rec := p_json -> 'recording';
    IF rec IS NOT NULL AND jsonb_typeof(rec) = 'object'
       AND NULLIF(rec ->> 'provider_recording_id', '') IS NOT NULL THEN
      INSERT INTO public.pbx_recordings (call_id, provider_recording_id, format,
          duration_seconds, size_bytes, status)
      VALUES (call.id, rec ->> 'provider_recording_id',
          NULLIF(left(COALESCE(rec ->> 'format', ''), 20), ''),
          NULLIF(rec ->> 'duration_seconds', '')::integer,
          NULLIF(rec ->> 'size_bytes', '')::bigint,
          CASE WHEN COALESCE(rec ->> 'status', '') IN ('ready', 'processing', 'failed', 'deleted')
            THEN rec ->> 'status' ELSE 'ready' END)
      ON CONFLICT (provider_recording_id) DO UPDATE SET
        format = COALESCE(EXCLUDED.format, public.pbx_recordings.format),
        duration_seconds = COALESCE(EXCLUDED.duration_seconds, public.pbx_recordings.duration_seconds),
        size_bytes = COALESCE(EXCLUDED.size_bytes, public.pbx_recordings.size_bytes),
        status = EXCLUDED.status;
    END IF;
    cdr := p_json -> 'cdr';
    IF cdr IS NOT NULL AND jsonb_typeof(cdr) = 'object' THEN
      INSERT INTO public.pbx_cdr (call_id, extension_id, provider_call_id, disposition,
          bill_seconds, ring_seconds, started_at, answered_at, ended_at)
      VALUES (call.id, ext.id, v_provider,
          NULLIF(left(COALESCE(cdr ->> 'disposition', ''), 60), ''),
          NULLIF(cdr ->> 'bill_seconds', '')::integer,
          NULLIF(cdr ->> 'ring_seconds', '')::integer,
          NULLIF(cdr ->> 'started_at', '')::timestamptz,
          NULLIF(cdr ->> 'answered_at', '')::timestamptz,
          NULLIF(cdr ->> 'ended_at', '')::timestamptz)
      ON CONFLICT (call_id) DO UPDATE SET
        extension_id = COALESCE(EXCLUDED.extension_id, public.pbx_cdr.extension_id),
        disposition = COALESCE(EXCLUDED.disposition, public.pbx_cdr.disposition),
        bill_seconds = COALESCE(EXCLUDED.bill_seconds, public.pbx_cdr.bill_seconds),
        ring_seconds = COALESCE(EXCLUDED.ring_seconds, public.pbx_cdr.ring_seconds),
        started_at = COALESCE(EXCLUDED.started_at, public.pbx_cdr.started_at),
        answered_at = COALESCE(EXCLUDED.answered_at, public.pbx_cdr.answered_at),
        ended_at = COALESCE(EXCLUDED.ended_at, public.pbx_cdr.ended_at);
    END IF;
  END IF;
  RETURN jsonb_build_object('ok', true, 'duplicate', replay, 'skipped', false,
    'conflict', call.conflict_status = 'conflict',
    'conflict_status', call.conflict_status, 'call', public.pbx_call_json(call));
END $$;

CREATE OR REPLACE FUNCTION public.pbx_webhook_record(p_json jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE result jsonb;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'pbx_webhook' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed pbx_webhook job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_require_enabled('pbx');
  result := public.pbx_apply_call(p_json, p_json ->> 'conflict_policy');
  PERFORM public.ext_audit('pbx_webhook_record', 'pbx_call',
    result -> 'call' ->> 'id', NULL,
    jsonb_build_object('duplicate', result -> 'duplicate', 'conflict', result -> 'conflict'),
    'Signed PBX webhook delivery.');
  RETURN result;
END $$;

-- Admin pull apply: one page of provider rows (extensions/recordings/CDR/calls
-- already field-mapped by the service) applied locally in one transaction.
CREATE OR REPLACE FUNCTION public.pbx_sync_apply(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE item jsonb; result jsonb; applied int := 0; dups int := 0; conflicts int := 0; skipped int := 0;
BEGIN
  IF public.app_actor() IS NULL THEN
    IF public.app_ctx_get('job_name') IS DISTINCT FROM 'pbx_sync' THEN
      RAISE EXCEPTION 'permission denied: this door runs only as the signed pbx_sync job'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSE
    PERFORM public.calc_require_admin('admin.settings', true);
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.ext_require_enabled('pbx');
  FOR item IN SELECT value FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(p_json -> 'items') = 'array' THEN p_json -> 'items' ELSE '[]'::jsonb END) LOOP
    IF item ->> 'kind' = 'extension' THEN
      PERFORM public.pbx_apply_extension(item);
      applied := applied + 1;
      CONTINUE;
    END IF;
    result := public.pbx_apply_call(item, p_json ->> 'conflict_policy');
    IF COALESCE((result ->> 'skipped')::boolean, false) THEN
      skipped := skipped + 1;
      CONTINUE;
    END IF;
    applied := applied + 1;
    IF (result ->> 'duplicate')::boolean THEN dups := dups + 1; END IF;
    IF (result ->> 'conflict')::boolean THEN conflicts := conflicts + 1; END IF;
  END LOOP;
  PERFORM public.ext_audit('pbx_sync_apply', 'pbx_call', NULL, NULL,
    jsonb_build_object('applied', applied, 'duplicates', dups, 'conflicts', conflicts, 'skipped', skipped),
    btrim(p_reason));
  RETURN jsonb_build_object('ok', true, 'applied', applied,
    'duplicates', dups, 'conflicts', conflicts, 'skipped', skipped);
END $$;

CREATE OR REPLACE FUNCTION public.pbx_extensions_list(p_limit integer DEFAULT 100, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
       OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  RETURN jsonb_build_object(
    'items', COALESCE((
      SELECT jsonb_agg(public.pbx_extension_json(c) ORDER BY c.extension)
      FROM (SELECT * FROM public.pbx_extensions ORDER BY extension
        LIMIT greatest(1, least(coalesce(p_limit, 100), 500)) OFFSET greatest(0, coalesce(p_offset, 0))) c), '[]'::jsonb),
    'total', (SELECT count(*)::int FROM public.pbx_extensions),
    'limit', greatest(1, least(coalesce(p_limit, 100), 500)),
    'offset', greatest(0, coalesce(p_offset, 0)),
    'next_offset', CASE WHEN greatest(0, coalesce(p_offset, 0)) + greatest(1, least(coalesce(p_limit, 100), 500)) <
        (SELECT count(*) FROM public.pbx_extensions)
      THEN greatest(0, coalesce(p_offset, 0)) + greatest(1, least(coalesce(p_limit, 100), 500)) ELSE NULL END);
END $$;

CREATE OR REPLACE FUNCTION public.pbx_recordings_list(p_limit integer DEFAULT 100, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
       OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  RETURN jsonb_build_object(
    'items', COALESCE((
      SELECT jsonb_agg(public.pbx_recording_json(c) ORDER BY c.created_at DESC, c.id DESC)
      FROM (SELECT * FROM public.pbx_recordings ORDER BY created_at DESC, id DESC
        LIMIT greatest(1, least(coalesce(p_limit, 100), 500)) OFFSET greatest(0, coalesce(p_offset, 0))) c), '[]'::jsonb),
    'total', (SELECT count(*)::int FROM public.pbx_recordings),
    'limit', greatest(1, least(coalesce(p_limit, 100), 500)),
    'offset', greatest(0, coalesce(p_offset, 0)),
    'next_offset', CASE WHEN greatest(0, coalesce(p_offset, 0)) + greatest(1, least(coalesce(p_limit, 100), 500)) <
        (SELECT count(*) FROM public.pbx_recordings)
      THEN greatest(0, coalesce(p_offset, 0)) + greatest(1, least(coalesce(p_limit, 100), 500)) ELSE NULL END);
END $$;

CREATE OR REPLACE FUNCTION public.pbx_cdr_list(p_limit integer DEFAULT 100, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
       OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  RETURN jsonb_build_object(
    'items', COALESCE((
      SELECT jsonb_agg(public.pbx_cdr_json(c) ORDER BY c.created_at DESC, c.id DESC)
      FROM (SELECT * FROM public.pbx_cdr ORDER BY created_at DESC, id DESC
        LIMIT greatest(1, least(coalesce(p_limit, 100), 500)) OFFSET greatest(0, coalesce(p_offset, 0))) c), '[]'::jsonb),
    'total', (SELECT count(*)::int FROM public.pbx_cdr),
    'limit', greatest(1, least(coalesce(p_limit, 100), 500)),
    'offset', greatest(0, coalesce(p_offset, 0)),
    'next_offset', CASE WHEN greatest(0, coalesce(p_offset, 0)) + greatest(1, least(coalesce(p_limit, 100), 500)) <
        (SELECT count(*) FROM public.pbx_cdr)
      THEN greatest(0, coalesce(p_offset, 0)) + greatest(1, least(coalesce(p_limit, 100), 500)) ELSE NULL END);
END $$;

-- CDR report over the local entities (no numbers, no secrets).
CREATE OR REPLACE FUNCTION public.pbx_report() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
       OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  RETURN jsonb_build_object(
    'calls_total', (SELECT count(*)::int FROM public.pbx_calls),
    'extensions_total', (SELECT count(*)::int FROM public.pbx_extensions),
    'recordings_total', (SELECT count(*)::int FROM public.pbx_recordings),
    'cdr_total', (SELECT count(*)::int FROM public.pbx_cdr),
    'conflicts', (SELECT count(*)::int FROM public.pbx_calls WHERE conflict_status = 'conflict'),
    'dead_letter', (SELECT count(*)::int FROM public.pbx_calls WHERE status = 'dead_letter'),
    'bill_seconds_total', (SELECT COALESCE(sum(bill_seconds), 0)::int FROM public.pbx_cdr),
    'duration_seconds_total', (SELECT COALESCE(sum(duration_seconds), 0)::int FROM public.pbx_calls),
    'by_status', COALESCE((SELECT jsonb_object_agg(status, n) FROM
      (SELECT status, count(*)::int AS n FROM public.pbx_calls GROUP BY status) s), '{}'::jsonb),
    'by_direction', COALESCE((SELECT jsonb_object_agg(direction, n) FROM
      (SELECT direction, count(*)::int AS n FROM public.pbx_calls GROUP BY direction) d), '{}'::jsonb));
END $$;

-- Admin door: link one local extension to its system user (or unlink with
-- NULL). The FK proves the user; the audit log carries ids only.
CREATE OR REPLACE FUNCTION public.pbx_extension_link_user(p_id uuid, p_user_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ext public.pbx_extensions%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user_id) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  UPDATE public.pbx_extensions SET user_id = p_user_id, updated_at = now()
   WHERE id = p_id RETURNING * INTO ext;
  IF ext.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_audit('pbx_extension_link_user', 'pbx_extension', ext.id::text, NULL,
    jsonb_build_object('extension', ext.extension, 'user_id', ext.user_id), btrim(p_reason));
  RETURN public.pbx_extension_json(ext);
END $$;

-- Scheduled sync due: PBX enabled, direction not outbound, an interval set
-- (5-1440), and no pbx_sync job run started inside that interval (a run
-- still running past 30 minutes does not block forever). The answer reveals
-- only whether a sync is due, never a setting or a secret.
CREATE OR REPLACE FUNCTION public.pbx_sync_tick_due() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_interval int; v_direction text; v_last timestamptz; v_outcome text;
BEGIN
  SELECT (config->>'sync_interval_minutes')::int, config->>'direction'
    INTO v_interval, v_direction
    FROM public.ext_integration_settings WHERE kind = 'pbx' AND enabled;
  IF v_interval IS NULL OR v_interval < 5 OR v_interval > 1440 THEN RETURN false; END IF;
  IF v_direction = 'outbound' THEN RETURN false; END IF;
  SELECT started_at, outcome INTO v_last, v_outcome FROM public.job_runs
   WHERE name = 'pbx_sync' ORDER BY started_at DESC LIMIT 1;
  IF v_last IS NULL THEN RETURN true; END IF;
  IF v_outcome = 'running' AND v_last < now() - interval '30 minutes' THEN RETURN true; END IF;
  RETURN now() >= v_last + make_interval(mins => v_interval);
END $$;

-- The scheduled tick reads the sealed setting as its signed job: patch
-- ext_setting_for additively (96311 pattern), never dropping another job.
DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.ext_setting_for(text)'::regprocedure);
  IF position($q$'pbx_sync'$q$ IN d) = 0 THEN
    IF position($q$IS DISTINCT FROM 'ext_sync_tick' THEN$q$ IN d) > 0 THEN
      EXECUTE replace(d, $q$IS DISTINCT FROM 'ext_sync_tick' THEN$q$,
        $q$IS DISTINCT FROM 'ext_sync_tick' AND public.app_ctx_get('job_name') IS DISTINCT FROM 'pbx_sync' THEN$q$);
    ELSIF position($q$IS DISTINCT FROM 'ext_verify' THEN$q$ IN d) > 0 THEN
      EXECUTE replace(d, $q$IS DISTINCT FROM 'ext_verify' THEN$q$,
        $q$IS DISTINCT FROM 'ext_verify' AND public.app_ctx_get('job_name') IS DISTINCT FROM 'pbx_sync' THEN$q$);
    ELSE
      RAISE EXCEPTION 'ext_setting_for: the job proof to patch was not found';
    END IF;
  END IF;
END $$;

-- The scheduled loop in the job registry (8040 pattern): default ON, and the
-- loop itself does nothing while PBX is off or no interval is set, so a
-- registry row never switches an external channel on.
INSERT INTO job_registry (code, label_en, label_ar, cadence, is_active) VALUES
  ('pbx_sync', 'PBX sync tick', 'مزامنة PBX', 'minutes', true)
ON CONFLICT (code) DO UPDATE SET label_en = EXCLUDED.label_en, label_ar = EXCLUDED.label_ar,
  cadence = EXCLUDED.cadence, is_active = EXCLUDED.is_active;

-- Full delete: every PBX row goes (recordings, CDR, calls, extensions,
-- connection tests); config/secret/proof are wiped by the settings save that
-- calls this. The system audit log keeps only the deletion counts.
CREATE OR REPLACE FUNCTION public.pbx_delete_all(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n_rec int; n_cdr int; n_calls int; n_ext int; n_tests int; n_outbox int := 0;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  DELETE FROM public.pbx_recordings; GET DIAGNOSTICS n_rec = ROW_COUNT;
  DELETE FROM public.pbx_cdr; GET DIAGNOSTICS n_cdr = ROW_COUNT;
  DELETE FROM public.pbx_calls; GET DIAGNOSTICS n_calls = ROW_COUNT;
  DELETE FROM public.pbx_extensions; GET DIAGNOSTICS n_ext = ROW_COUNT;
  DELETE FROM public.pbx_connection_tests; GET DIAGNOSTICS n_tests = ROW_COUNT;
  IF to_regclass('public.automation_event_outbox') IS NOT NULL THEN
    DELETE FROM public.automation_event_outbox WHERE source = 'pbx';
    GET DIAGNOSTICS n_outbox = ROW_COUNT;
  END IF;
  PERFORM public.ext_audit('pbx_delete_all', 'pbx_call', NULL, NULL,
    jsonb_build_object('recordings', n_rec, 'cdr', n_cdr, 'calls', n_calls,
      'extensions', n_ext, 'connection_tests', n_tests, 'outbox', n_outbox), btrim(p_reason));
  RETURN jsonb_build_object('deleted', true, 'recordings', n_rec, 'cdr', n_cdr,
    'calls', n_calls, 'extensions', n_ext, 'connection_tests', n_tests, 'outbox', n_outbox);
END $$;

DO $$
DECLARE def text; marker text := '''api_tokens'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('pbx_calls' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no api_tokens row to patch'; END IF;
    EXECUTE replace(def, marker, marker || '''pbx_calls'', ''pbx_extensions'', ''pbx_recordings'', ''pbx_cdr'', ''pbx_connection_tests'', ');
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pbx_call_json(pbx_calls)', 'pbx_extension_json(pbx_extensions)',
      'pbx_recording_json(pbx_recordings)', 'pbx_cdr_json(pbx_cdr)',
      'pbx_connection_record(jsonb,text)', 'pbx_call_begin(jsonb,text)',
      'pbx_call_mark(uuid,jsonb,text)', 'pbx_calls_list(integer,integer)',
      'pbx_apply_extension(jsonb)', 'pbx_apply_call(jsonb,text)', 'pbx_webhook_record(jsonb)',
      'pbx_sync_apply(jsonb,text)', 'pbx_extensions_list(integer,integer)',
      'pbx_recordings_list(integer,integer)', 'pbx_cdr_list(integer,integer)',
      'pbx_report()', 'pbx_delete_all(text)', 'pbx_touch()', 'pbx_call_outbox_trg()',
      'pbx_extension_link_user(uuid,uuid,text)', 'pbx_sync_tick_due()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION pbx_connection_record(jsonb, text),
      pbx_call_begin(jsonb, text), pbx_call_mark(uuid, jsonb, text),
      pbx_calls_list(integer,integer), pbx_webhook_record(jsonb),
      pbx_sync_apply(jsonb, text), pbx_extensions_list(integer,integer),
      pbx_recordings_list(integer,integer), pbx_cdr_list(integer,integer),
      pbx_report(), pbx_delete_all(text),
      pbx_extension_link_user(uuid, uuid, text), pbx_sync_tick_due() TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pbx_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'pbx',
          'tables', jsonb_build_array('pbx_calls', 'pbx_extensions', 'pbx_recordings', 'pbx_cdr', 'pbx_connection_tests')),
        'PBX telephony connector (migration 999989).');
