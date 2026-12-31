-- 202612311706_con06_teams_delegated (CON-06): delegated Teams consent
-- state + sealed refresh token for channel posts (app-only
-- ChannelMessage.Send is not granted by Microsoft for normal messages).
-- Mirror: db/sql/202612311706_con06_teams_delegated.sql (byte-identical).

CREATE TABLE IF NOT EXISTS public.teams_delegated_states (
  state_hash text PRIMARY KEY, redirect_uri text NOT NULL,
  created_by uuid, expires_at timestamptz NOT NULL, used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.teams_delegated_account (
  id integer PRIMARY KEY CHECK (id = 1), account_upn text,
  refresh_enc text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.teams_delegated_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teams_delegated_states FORCE ROW LEVEL SECURITY;
ALTER TABLE public.teams_delegated_account ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teams_delegated_account FORCE ROW LEVEL SECURITY;
DO $$ DECLARE t text; BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_definer') THEN
    FOREACH t IN ARRAY ARRAY['teams_delegated_states','teams_delegated_account'] LOOP
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
          AND tablename=t AND policyname=t || '_definer') THEN
        EXECUTE format('CREATE POLICY %I ON public.%I TO sham_definer USING (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL)) WITH CHECK (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL))',
          t || '_definer', t);
      END IF;
    END LOOP;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.teams_delegated_state_create(
  p_state_hash text, p_reason text, p_redirect_uri text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin connect-account door; hashed single-use expiring state.
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_require_write();
  PERFORM public.calc_require_reason(p_reason);
  IF p_redirect_uri !~ '^https://[^/[:space:]]+' THEN
    RAISE EXCEPTION 'redirect_uri must be https' USING ERRCODE='validation_failed';
  END IF;
  DELETE FROM public.teams_delegated_states WHERE expires_at < now() OR used_at IS NOT NULL;
  INSERT INTO public.teams_delegated_states (state_hash, redirect_uri, created_by, expires_at)
  VALUES (p_state_hash, p_redirect_uri, public.app_actor(), now() + interval '10 minutes');
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION public.teams_delegated_state_consume(p_state_hash text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: signed ext_verify callback job (or the admin) only.
DECLARE row public.teams_delegated_states%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL
     AND public.app_ctx_get('job_name') IS DISTINCT FROM 'ext_verify' THEN
    RAISE EXCEPTION 'permission denied: signed ext_verify job only'
      USING ERRCODE='insufficient_privilege';
  END IF;
  UPDATE public.teams_delegated_states SET used_at = now()
   WHERE state_hash = p_state_hash AND used_at IS NULL AND expires_at > now()
   RETURNING * INTO row;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The OAuth state is unknown, used, or expired.'
      USING ERRCODE='validation_failed';
  END IF;
  RETURN jsonb_build_object('ok', true, 'redirect_uri', row.redirect_uri,
    'created_by', row.created_by);
END $$;

CREATE OR REPLACE FUNCTION public.teams_delegated_store(
  p_refresh_enc text, p_account text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: callback job or admin write; stores only the sealed refresh token.
BEGIN
  IF public.app_actor() IS NULL THEN
    IF public.app_ctx_get('job_name') IS DISTINCT FROM 'ext_verify' THEN
      RAISE EXCEPTION 'permission denied' USING ERRCODE='insufficient_privilege';
    END IF;
  ELSE
    PERFORM public.ext_require_write();
    PERFORM public.calc_require_reason(p_reason);
  END IF;
  INSERT INTO public.teams_delegated_account (id, account_upn, refresh_enc)
  VALUES (1, p_account, p_refresh_enc)
  ON CONFLICT (id) DO UPDATE SET account_upn = EXCLUDED.account_upn,
    refresh_enc = EXCLUDED.refresh_enc, updated_at = now();
  RETURN jsonb_build_object('ok', true, 'account_upn', p_account);
END $$;

CREATE OR REPLACE FUNCTION public.teams_delegated_read() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin, or signed teams_dispatch/ext_verify job; sealed token only.
DECLARE row public.teams_delegated_account%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL
     AND public.app_ctx_get('job_name') NOT IN ('teams_dispatch', 'ext_verify') THEN
    RAISE EXCEPTION 'permission denied' USING ERRCODE='insufficient_privilege';
  END IF;
  SELECT * INTO row FROM public.teams_delegated_account WHERE id = 1;
  IF NOT FOUND THEN RETURN jsonb_build_object('connected', false); END IF;
  RETURN jsonb_build_object('connected', true, 'account_upn', row.account_upn,
    'refresh_enc', row.refresh_enc);
END $$;

CREATE OR REPLACE FUNCTION public.teams_delegated_clear(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin disconnect door with audited reason.
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_require_write();
  PERFORM public.calc_require_reason(p_reason);
  DELETE FROM public.teams_delegated_account WHERE id = 1;
  RETURN jsonb_build_object('ok', true, 'connected', false);
END $$;

DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'teams_delegated_state_create(text,text,text)',
    'teams_delegated_state_consume(text)',
    'teams_delegated_store(text,text,text)', 'teams_delegated_read()',
    'teams_delegated_clear(text)'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
