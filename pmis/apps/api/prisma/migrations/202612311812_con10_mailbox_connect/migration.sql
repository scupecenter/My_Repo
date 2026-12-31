-- 202612311812_con10_mailbox_connect (CON-10): two-click mailbox connect.
-- One admin-saved mail app per provider (tenant, client id, sealed client
-- secret, sync interval, OFF by default), single-use PKCE states, and a
-- per-user alert ledger for revoked consent. Refresh tokens stay in the
-- existing definer-only mailbox secret store, sealed per account.
-- Mirror: db/sql/202612311812_con10_mailbox_connect.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.mail_oauth_app (
  provider text PRIMARY KEY CHECK (provider IN ('microsoft','google')),
  tenant_id text, client_id text NOT NULL DEFAULT '',
  secret_enc text, sync_interval_minutes int NOT NULL DEFAULT 15
    CHECK (sync_interval_minutes BETWEEN 1 AND 1440),
  enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now());
INSERT INTO public.mail_oauth_app(provider) VALUES ('microsoft'),('google')
ON CONFLICT (provider) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.mail_oauth_states (
  state_hash text PRIMARY KEY,
  provider text NOT NULL CHECK (provider IN ('microsoft','google')),
  user_id uuid NOT NULL, verifier_enc text NOT NULL,
  redirect_uri text NOT NULL, expires_at timestamptz NOT NULL,
  used_at timestamptz, created_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS public.mail_oauth_alerts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL, provider text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('connected','revoked','sync_failed')),
  detail text NOT NULL DEFAULT '', acknowledged_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS mail_oauth_alerts_user_idx
  ON public.mail_oauth_alerts(user_id, acknowledged_at, created_at DESC);

ALTER TABLE public.mail_oauth_app ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_oauth_app FORCE ROW LEVEL SECURITY;
ALTER TABLE public.mail_oauth_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_oauth_states FORCE ROW LEVEL SECURITY;
ALTER TABLE public.mail_oauth_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_oauth_alerts FORCE ROW LEVEL SECURITY;
DO $$ DECLARE t text; BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_definer') THEN
    FOREACH t IN ARRAY ARRAY['mail_oauth_app','mail_oauth_states','mail_oauth_alerts'] LOOP
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
          AND tablename=t AND policyname=t || '_definer') THEN
        EXECUTE format('CREATE POLICY %I ON public.%I TO sham_definer USING (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL)) WITH CHECK (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL))',
          t || '_definer', t);
      END IF;
    END LOOP;
  END IF;
END $$;
REVOKE ALL ON public.mail_oauth_app, public.mail_oauth_states, public.mail_oauth_alerts FROM PUBLIC;

-- The mailbox_sync job is seeded OFF by its own migration; the admin
-- enables it and sets the interval in Settings > Mail > Module.

CREATE OR REPLACE FUNCTION public.mail_oauth_app_save(
  p_provider text, p_tenant text, p_client text, p_secret_enc text,
  p_interval int, p_enabled boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: System Admin saves the one mail app; secret arrives sealed.
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  PERFORM public.calc_require_reason(p_reason);
  IF p_provider NOT IN ('microsoft','google') THEN
    RAISE EXCEPTION 'provider is microsoft or google' USING ERRCODE='validation_failed';
  END IF;
  IF p_interval IS NULL OR p_interval < 1 OR p_interval > 1440 THEN
    RAISE EXCEPTION 'sync interval is 1 to 1440 minutes' USING ERRCODE='validation_failed';
  END IF;
  IF p_enabled AND (coalesce(p_client,'') = ''
      OR (p_provider = 'microsoft' AND coalesce(p_tenant,'') = '')) THEN
    RAISE EXCEPTION 'client id (and tenant for microsoft) are required to enable mailbox connect'
      USING ERRCODE='validation_failed';
  END IF;
  INSERT INTO public.mail_oauth_app(provider, tenant_id, client_id, secret_enc, sync_interval_minutes, enabled)
  VALUES (p_provider, nullif(p_tenant,''), coalesce(p_client,''), p_secret_enc, p_interval, p_enabled)
  ON CONFLICT (provider) DO UPDATE SET
    tenant_id = EXCLUDED.tenant_id, client_id = EXCLUDED.client_id,
    secret_enc = coalesce(EXCLUDED.secret_enc, public.mail_oauth_app.secret_enc),
    sync_interval_minutes = EXCLUDED.sync_interval_minutes,
    enabled = EXCLUDED.enabled, updated_at = now();
  RETURN public.mail_oauth_app_json();
END $$;

CREATE OR REPLACE FUNCTION public.mail_oauth_app_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: any signed-in user reads the masked app state (no secret).
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'permission denied' USING ERRCODE='insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('apps', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'provider', provider, 'tenant_id', tenant_id, 'client_id', client_id,
      'has_secret', secret_enc IS NOT NULL,
      'sync_interval_minutes', sync_interval_minutes, 'enabled', enabled)
      ORDER BY provider)
    FROM public.mail_oauth_app), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.mail_oauth_app_runtime(p_provider text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: signed-in connect flow or the mailbox_sync job; sealed secret only.
DECLARE r public.mail_oauth_app%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL
     AND public.app_ctx_get('job_name') NOT IN ('mailbox_sync','ext_verify') THEN
    RAISE EXCEPTION 'permission denied' USING ERRCODE='insufficient_privilege';
  END IF;
  SELECT * INTO r FROM public.mail_oauth_app WHERE provider = p_provider;
  IF NOT FOUND THEN RETURN jsonb_build_object('enabled', false); END IF;
  RETURN jsonb_build_object('provider', r.provider, 'tenant_id', r.tenant_id,
    'client_id', r.client_id, 'secret_enc', r.secret_enc,
    'sync_interval_minutes', r.sync_interval_minutes, 'enabled', r.enabled);
END $$;

CREATE OR REPLACE FUNCTION public.mail_oauth_state_create(
  p_state_hash text, p_provider text, p_verifier_enc text, p_redirect text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: the signed-in user starting their own connect flow.
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'permission denied' USING ERRCODE='insufficient_privilege';
  END IF;
  IF p_redirect !~ '^https://[^/[:space:]]+/mailbox/oauth/callback$'
     AND p_redirect !~ '^http://(localhost|127\.0\.0\.1)(:[0-9]+)?/.*mailbox/oauth/callback$' THEN
    RAISE EXCEPTION 'redirect_uri must be the https mailbox callback' USING ERRCODE='validation_failed';
  END IF;
  DELETE FROM public.mail_oauth_states WHERE expires_at < now() OR used_at IS NOT NULL;
  INSERT INTO public.mail_oauth_states(state_hash, provider, user_id, verifier_enc, redirect_uri, expires_at)
  VALUES (p_state_hash, p_provider, public.app_actor(), p_verifier_enc, p_redirect, now() + interval '10 minutes');
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION public.mail_oauth_state_consume(p_state_hash text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: the same signed-in user at the callback; single use.
DECLARE r public.mail_oauth_states%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'permission denied' USING ERRCODE='insufficient_privilege';
  END IF;
  UPDATE public.mail_oauth_states SET used_at = now()
   WHERE state_hash = p_state_hash AND user_id = public.app_actor()
     AND used_at IS NULL AND expires_at > now()
   RETURNING * INTO r;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The connect state is unknown, used, or expired.' USING ERRCODE='validation_failed';
  END IF;
  RETURN jsonb_build_object('provider', r.provider, 'user_id', r.user_id,
    'verifier_enc', r.verifier_enc, 'redirect_uri', r.redirect_uri);
END $$;

CREATE OR REPLACE FUNCTION public.mail_oauth_alert_record(
  p_user uuid, p_provider text, p_kind text, p_detail text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: the user themselves, an admin, or the mailbox_sync job.
BEGIN
  IF public.app_actor() IS NULL THEN
    IF public.app_ctx_get('job_name') IS DISTINCT FROM 'mailbox_sync' THEN
      RAISE EXCEPTION 'permission denied' USING ERRCODE='insufficient_privilege';
    END IF;
  ELSIF public.app_actor() <> p_user THEN
    PERFORM public.calc_require_admin('admin.settings', true);
  END IF;
  INSERT INTO public.mail_oauth_alerts(user_id, provider, kind, detail)
  VALUES (p_user, p_provider, p_kind, left(coalesce(p_detail,''), 500));
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION public.mail_oauth_alerts_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: the owner reads their own unacknowledged connect alerts.
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'permission denied' USING ERRCODE='insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', id, 'provider', provider,
      'kind', kind, 'detail', detail, 'created_at', created_at) ORDER BY created_at DESC)
    FROM (SELECT * FROM public.mail_oauth_alerts
          WHERE user_id = public.app_actor() AND acknowledged_at IS NULL
          ORDER BY created_at DESC LIMIT 20) s), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.mail_oauth_alert_ack(p_id bigint) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: the owner acknowledges their own alert.
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.mail_oauth_alerts SET acknowledged_at = now()
   WHERE id = p_id AND user_id = public.app_actor() AND acknowledged_at IS NULL;
  RETURN jsonb_build_object('ok', FOUND);
END $$;

DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'mail_oauth_app_save(text,text,text,text,int,boolean,text)',
    'mail_oauth_app_json()', 'mail_oauth_app_runtime(text)',
    'mail_oauth_state_create(text,text,text,text)',
    'mail_oauth_state_consume(text)',
    'mail_oauth_alert_record(uuid,text,text,text)',
    'mail_oauth_alerts_json()', 'mail_oauth_alert_ack(bigint)'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app', 'sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
