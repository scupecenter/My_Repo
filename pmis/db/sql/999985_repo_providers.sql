-- 999985_repo_providers (packages 11/32/52: GitHub inbound, Release
-- publishing, GitLab/Bitbucket): the one repository register (github_repos,
-- 4263) gains the provider, a sealed API token for write-back / release /
-- pull, and the recorded Test Connection / ping gate. No parallel table,
-- register or event queue: links and deliveries stay in github_links /
-- github_events for every provider.
--   * provider IN (github, gitlab, bitbucket), OFF by default on save;
--     activating, or rotating a secret/token while active, is refused
--     unless a successful test/ping for the exact fingerprint was recorded
--     within 24 hours (repo_record_test / repo_ping_record).
--   * github_repo_for_provider + the existing github_repo_secret door are
--     the only secret reads, both inside the signed lookup context (9399).
--   * github_repo_for_test is the admin door the API uses to probe the
--     provider identity with the sealed token (never returned to a client).
--   * repo_delivery_record writes comment / release / pull outcomes into
--     github_events with the idempotency key as delivery id (dedupe).
--   * github_repo_delete is now a complete delete: links and events go
--     with the repository (FK cascade), audited with their counts.
-- Mirror: apps/api/prisma/migrations/999985_repo_providers/migration.sql
-- (byte-identical). Additive, SAFE TO REPEAT.

ALTER TABLE public.github_repos
  ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'github'
    CHECK (provider IN ('github', 'gitlab', 'bitbucket')),
  ADD COLUMN IF NOT EXISTS api_token_enc text,
  ADD COLUMN IF NOT EXISTS last_test_status text
    CHECK (last_test_status IS NULL OR last_test_status IN ('ok', 'failed')),
  ADD COLUMN IF NOT EXISTS last_test_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_test_fingerprint text;
ALTER TABLE public.github_repos DROP CONSTRAINT IF EXISTS github_repos_full_name_key;
-- OFF by default at the table too (4263 defaulted active true), and GitLab
-- subgroup paths (group/sub/project) are valid full names.
ALTER TABLE public.github_repos ALTER COLUMN active SET DEFAULT false;
DO $$ DECLARE c text; BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'public.github_repos'::regclass AND contype = 'c'
             AND pg_get_constraintdef(oid) LIKE '%full_name%' LOOP
    EXECUTE format('ALTER TABLE public.github_repos DROP CONSTRAINT %I', c);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'github_repos_full_name_segments_check'
                 AND conrelid = 'public.github_repos'::regclass) THEN
    ALTER TABLE public.github_repos ADD CONSTRAINT github_repos_full_name_segments_check
      CHECK (full_name ~ '^[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)+$');
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS github_repos_provider_name_key
  ON public.github_repos (provider, full_name);

-- Exact-config fingerprint over the sealed ciphertexts: rotating the
-- webhook secret or the API token changes it, so a test recorded for the
-- old pair never activates the new one (the API reuses the stored envelope
-- for an unchanged plaintext, keeping the fingerprint stable across the
-- save-off -> test/ping -> activate flow).
CREATE OR REPLACE FUNCTION public.repo_config_fingerprint(p_provider text, p_full_name text, p_secret_enc text, p_token_enc text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT encode(sha256(convert_to(concat_ws('|', coalesce(p_provider, ''),
    lower(coalesce(p_full_name, '')), coalesce(p_secret_enc, ''), coalesce(p_token_enc, '')), 'UTF8')), 'hex')
$$;

CREATE OR REPLACE FUNCTION public.github_repo_json(p public.github_repos)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', p.id, 'provider', p.provider, 'full_name', p.full_name,
    'active', p.active, 'region_id', p.region_id, 'has_api_token', p.api_token_enc IS NOT NULL,
    'last_test_status', p.last_test_status, 'last_test_at', p.last_test_at,
    'created_at', p.created_at, 'updated_at', p.updated_at, 'version', p.version,
    'links', (SELECT count(*) FROM public.github_links l WHERE l.repo_id = p.id))
$$;

CREATE OR REPLACE FUNCTION public.github_repo_save(p_json jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_name text := lower(trim(p_json->>'full_name'));
  v_provider text := coalesce(NULLIF(p_json->>'provider', ''), 'github');
  v_active boolean := COALESCE((p_json->>'active')::boolean, false);
  v_row public.github_repos;
  v_old public.github_repos;
  v_has_region boolean := p_json ? 'region_id';
  v_region integer := NULLIF(p_json->>'region_id', '')::integer;
  v_fp text;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.calc_require_admin('admin.settings', true);
  IF v_provider NOT IN ('github', 'gitlab', 'bitbucket') THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/provider","code":"invalid","message":"github, gitlab or bitbucket."}]}';
  END IF;
  IF v_region IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.regions WHERE id = v_region) THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/region_id","code":"invalid","message":"The region does not exist."}]}';
  END IF;
  IF v_name !~ '^[a-z0-9_.-]+(/[a-z0-9_.-]+)+$' THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/full_name","code":"invalid","message":"The repository must be owner/name."}]}';
  END IF;
  IF NULLIF(p_json->>'webhook_secret_enc', '') IS NULL THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/webhook_secret","code":"invalid","message":"A webhook secret is required."}]}';
  END IF;
  SELECT * INTO v_old FROM public.github_repos WHERE provider = v_provider AND full_name = v_name FOR UPDATE;
  v_fp := public.repo_config_fingerprint(v_provider, v_name, p_json->>'webhook_secret_enc',
    CASE WHEN p_json ? 'api_token_enc' THEN NULLIF(p_json->>'api_token_enc', '')
         ELSE v_old.api_token_enc END);
  -- Test-before-activate gate: a new repository, a re-activation, or a
  -- secret/token rotation while active needs a fresh successful recorded
  -- test or verified ping for this exact fingerprint.
  IF v_active AND (v_old.id IS NULL OR NOT v_old.active
      OR v_old.webhook_secret_enc IS DISTINCT FROM (p_json->>'webhook_secret_enc')
      OR (p_json ? 'api_token_enc' AND v_old.api_token_enc IS DISTINCT FROM NULLIF(p_json->>'api_token_enc', ''))) THEN
    IF v_old.id IS NULL OR coalesce(v_old.last_test_status, '') <> 'ok'
       OR v_old.last_test_fingerprint IS DISTINCT FROM v_fp
       OR coalesce(v_old.last_test_at, '-infinity'::timestamptz) <= now() - interval '24 hours' THEN
      RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/active","code":"test_connection_required","message":"Save the repository off, run Test Connection (or receive a verified ping), then activate."}]}';
    END IF;
  END IF;
  INSERT INTO public.github_repos (provider, full_name, webhook_secret_enc, api_token_enc, active, region_id, created_by)
  VALUES (v_provider, v_name, p_json->>'webhook_secret_enc', NULLIF(p_json->>'api_token_enc', ''),
          v_active, v_region, public.app_actor())
  ON CONFLICT (provider, full_name) DO UPDATE
    SET webhook_secret_enc = EXCLUDED.webhook_secret_enc,
        api_token_enc = CASE WHEN p_json ? 'api_token_enc' THEN EXCLUDED.api_token_enc ELSE public.github_repos.api_token_enc END,
        active = EXCLUDED.active,
        region_id = CASE WHEN v_has_region THEN EXCLUDED.region_id ELSE public.github_repos.region_id END,
        updated_at = now(), version = public.github_repos.version + 1
  RETURNING * INTO v_row;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason, actor_id)
  VALUES ('github_repo_saved', 'github_repo', v_row.id::text,
    jsonb_build_object('provider', v_row.provider, 'full_name', v_row.full_name,
      'active', v_row.active, 'region_id', v_row.region_id, 'has_api_token', v_row.api_token_enc IS NOT NULL),
    p_reason, public.app_actor());
  RETURN public.github_repo_json(v_row);
END;
$$;

CREATE OR REPLACE FUNCTION public.github_repo_delete(p_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_row public.github_repos; v_links bigint; v_events bigint;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT * INTO v_row FROM public.github_repos WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'wf:not_found:{}'; END IF;
  SELECT count(*) INTO v_links FROM public.github_links WHERE repo_id = p_id;
  SELECT count(*) INTO v_events FROM public.github_events WHERE repo_id = p_id;
  DELETE FROM public.github_repos WHERE id = p_id;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason, actor_id)
  VALUES ('github_repo_deleted', 'github_repo', p_id::text,
    jsonb_build_object('provider', v_row.provider, 'full_name', v_row.full_name,
      'links_deleted', v_links, 'events_deleted', v_events), p_reason, public.app_actor());
  RETURN jsonb_build_object('deleted', true, 'id', p_id,
    'links_deleted', v_links, 'events_deleted', v_events);
END;
$$;

CREATE OR REPLACE FUNCTION public.github_repo_for_provider(p_provider text, p_full_name text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx() ->> 'job' IS DISTINCT FROM 'github_webhook_lookup' THEN
    RAISE EXCEPTION 'repository lookup: a verified webhook lookup context is required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (SELECT jsonb_build_object('id', r.id, 'provider', r.provider,
            'full_name', r.full_name, 'active', r.active)
          FROM public.github_repos r
          WHERE r.provider = p_provider AND r.full_name = lower(trim(p_full_name)));
END;
$$;

CREATE OR REPLACE FUNCTION public.github_repo_for_test(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN (SELECT jsonb_build_object('id', r.id, 'provider', r.provider, 'full_name', r.full_name,
            'active', r.active, 'api_token_enc', r.api_token_enc,
            'webhook_secret_enc', r.webhook_secret_enc)
          FROM public.github_repos r WHERE r.id = p_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.repo_record_test(p_id uuid, p_fingerprint text, p_ok boolean, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_row public.github_repos;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT * INTO v_row FROM public.github_repos WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'wf:not_found:{}'; END IF;
  IF p_fingerprint IS DISTINCT FROM public.repo_config_fingerprint(
       v_row.provider, v_row.full_name, v_row.webhook_secret_enc, v_row.api_token_enc) THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/fingerprint","code":"stale","message":"The repository configuration changed since the test started; run Test Connection again."}]}';
  END IF;
  UPDATE public.github_repos SET last_test_status = CASE WHEN p_ok THEN 'ok' ELSE 'failed' END,
    last_test_at = clock_timestamp(), last_test_fingerprint = p_fingerprint, updated_at = now()
  WHERE id = p_id RETURNING * INTO v_row;
  IF NOT FOUND THEN RAISE EXCEPTION 'wf:not_found:{}'; END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason, actor_id)
  VALUES ('repo_test_connection', 'github_repo', p_id::text,
    jsonb_build_object('provider', v_row.provider, 'full_name', v_row.full_name,
      'ok', coalesce(p_ok, false), 'fingerprint', p_fingerprint), p_reason, public.app_actor());
  RETURN public.github_repo_json(v_row);
END;
$$;

CREATE OR REPLACE FUNCTION public.repo_ping_record(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.github_require_webhook();
  UPDATE public.github_repos SET last_test_status = 'ok', last_test_at = clock_timestamp(),
    last_test_fingerprint = public.repo_config_fingerprint(provider, full_name, webhook_secret_enc, api_token_enc), updated_at = now()
  WHERE id = p_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.repo_delivery_record(p_id uuid, p_delivery_id text, p_event text, p_note text, p_processed boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF NOT EXISTS (SELECT 1 FROM public.github_repos WHERE id = p_id) THEN
    RAISE EXCEPTION 'wf:not_found:{}';
  END IF;
  INSERT INTO public.github_events (delivery_id, repo_id, event, action, processed, note)
  VALUES (left(p_delivery_id, 500), p_id, left(p_event, 100), NULL, coalesce(p_processed, false), left(p_note, 1000))
  ON CONFLICT (delivery_id) DO UPDATE SET processed = EXCLUDED.processed, note = EXCLUDED.note;
  RETURN jsonb_build_object('recorded', true, 'delivery_id', left(p_delivery_id, 500));
END;
$$;

-- The verified ping must be recordable before activation, so the secret
-- door (signed lookup context only, 9399) no longer filters on active;
-- the service still ignores every non-ping event of an inactive repository.
CREATE OR REPLACE FUNCTION public.github_repo_secret(p_repo_id uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx() ->> 'job' IS DISTINCT FROM 'github_webhook_lookup' THEN
    RAISE EXCEPTION 'github repository secret: a verified webhook lookup context is required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (SELECT r.webhook_secret_enc FROM public.github_repos r WHERE r.id = p_repo_id);
END;
$$;

-- The GitHub webhook lookup is provider-scoped now that one full_name may
-- exist once per provider (9399 door, same signed lookup context).
CREATE OR REPLACE FUNCTION public.github_repo_for_full_name(p_full_name text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx() ->> 'job' IS DISTINCT FROM 'github_webhook_lookup' THEN
    RAISE EXCEPTION 'github repository lookup: a verified webhook lookup context is required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (SELECT jsonb_build_object('id', r.id, 'full_name', r.full_name, 'active', r.active)
          FROM public.github_repos r
          WHERE r.provider = 'github' AND r.full_name = lower(trim(p_full_name)));
END;
$$;

-- Admin door: the stored sealed envelopes for one provider+name, so the API
-- can reuse an envelope whose plaintext is unchanged (stable fingerprint).
CREATE OR REPLACE FUNCTION public.github_repo_by_provider_name(p_provider text, p_full_name text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN (SELECT jsonb_build_object('id', r.id, 'webhook_secret_enc', r.webhook_secret_enc,
            'api_token_enc', r.api_token_enc)
          FROM public.github_repos r
          WHERE r.provider = p_provider AND r.full_name = lower(trim(p_full_name)));
END;
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['repo_config_fingerprint(text,text,text,text)', 'github_repo_for_full_name(text)',
      'github_repo_by_provider_name(text,text)',
      'github_repo_json(github_repos)', 'github_repo_save(jsonb,text)',
      'github_repo_delete(uuid,text)', 'github_repo_for_provider(text,text)',
      'github_repo_for_test(uuid)', 'repo_record_test(uuid,text,boolean,text)',
      'repo_ping_record(uuid)', 'repo_delivery_record(uuid,text,text,text,boolean)',
      'github_repo_secret(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
  END LOOP;
END $$;
