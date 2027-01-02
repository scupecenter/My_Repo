-- CON-05: OAuth redirect_uri is stored with the single-use state row.
-- Providers return only code+state; the callback never reads redirect_uri
-- from the query. Google Meet gets the same hashed state table as Zoom.
-- Mirror: db/sql/202701011201_con05_oauth_state_redirect.sql (byte-identical).
-- Renamed from 202612311705_con05_oauth_state_redirect: content changed after a push under the old name
-- (ARC-05 checksum guard). Re-application after the old name converges:
-- policies are dropped and recreated, stale grants revoked, functions
-- replaced, and seed inserts keep their original source stamp.
ALTER TABLE public.zoom_oauth_states ADD COLUMN IF NOT EXISTS redirect_uri text;

CREATE TABLE IF NOT EXISTS public.google_meet_oauth_states (
  state_hash text PRIMARY KEY CHECK (char_length(state_hash) = 64),
  redirect_uri text NOT NULL CHECK (redirect_uri ~ '^https://[^/\s]+'),
  created_by uuid,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.google_meet_oauth_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.google_meet_oauth_states FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_seed_write ON public.google_meet_oauth_states;
CREATE POLICY rls_seed_write ON public.google_meet_oauth_states FOR ALL
  TO sham_app, pmis_app, sham_migrator, sham_reset_owner, sham_definer, sham_identity_owner
  USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
REVOKE ALL ON public.google_meet_oauth_states FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.zoom_oauth_state_create(
  p_state_hash text, p_reason text, p_redirect_uri text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_require_write();
  PERFORM public.calc_require_reason(p_reason);
  IF p_redirect_uri IS NULL OR p_redirect_uri !~ '^https://[^/\s]+' THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'A server-built https redirect URI is required.'));
  END IF;
  DELETE FROM public.zoom_oauth_states WHERE expires_at < now() OR used_at IS NOT NULL;
  INSERT INTO public.zoom_oauth_states (state_hash, created_by, expires_at, redirect_uri)
  VALUES (p_state_hash, public.app_actor(), now() + interval '10 minutes', p_redirect_uri);
  PERFORM public.ext_audit('zoom_oauth_state_create', 'zoom_oauth', 'state', NULL, '{}'::jsonb, btrim(p_reason));
  RETURN jsonb_build_object('ok', true);
END $$;
DROP FUNCTION IF EXISTS public.zoom_oauth_state_create(text, text);

CREATE OR REPLACE FUNCTION public.zoom_oauth_state_consume(p_state_hash text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.zoom_oauth_states%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL
     AND public.app_ctx_get('job_name') IS DISTINCT FROM 'zoom_oauth' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed zoom_oauth job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.zoom_oauth_states SET used_at = now()
   WHERE state_hash = p_state_hash AND used_at IS NULL AND expires_at > now()
   RETURNING * INTO row;
  IF NOT FOUND THEN PERFORM public.wf_err('validation_failed',
    jsonb_build_object('detail', 'The OAuth state is unknown, used, or expired.')); END IF;
  RETURN jsonb_build_object('ok', true, 'created_by', row.created_by,
    'redirect_uri', row.redirect_uri);
END $$;

CREATE OR REPLACE FUNCTION public.google_meet_oauth_state_create(
  p_state_hash text, p_reason text, p_redirect_uri text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_require_write();
  PERFORM public.calc_require_reason(p_reason);
  IF p_redirect_uri IS NULL OR p_redirect_uri !~ '^https://[^/\s]+' THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'A server-built https redirect URI is required.'));
  END IF;
  DELETE FROM public.google_meet_oauth_states WHERE expires_at < now() OR used_at IS NOT NULL;
  INSERT INTO public.google_meet_oauth_states (state_hash, redirect_uri, created_by, expires_at)
  VALUES (p_state_hash, p_redirect_uri, public.app_actor(), now() + interval '10 minutes');
  PERFORM public.ext_audit('google_meet_oauth_state_create', 'google_meet', 'state', NULL,
    '{}'::jsonb, btrim(p_reason));
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION public.google_meet_oauth_state_consume(p_state_hash text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.google_meet_oauth_states%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL
     AND public.app_ctx_get('job_name') IS DISTINCT FROM 'ext_verify' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed ext_verify job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.google_meet_oauth_states SET used_at = now()
   WHERE state_hash = p_state_hash AND used_at IS NULL AND expires_at > now()
   RETURNING * INTO row;
  IF NOT FOUND THEN PERFORM public.wf_err('validation_failed',
    jsonb_build_object('detail', 'The OAuth state is unknown, used, or expired.')); END IF;
  RETURN jsonb_build_object('ok', true, 'created_by', row.created_by,
    'redirect_uri', row.redirect_uri);
END $$;

-- PUBLIC EXECUTE gate: definer doors are executable by the app/definer roles only.
DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'zoom_oauth_state_create(text,text,text)', 'zoom_oauth_state_consume(text)',
    'google_meet_oauth_state_create(text,text,text)', 'google_meet_oauth_state_consume(text)'] LOOP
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

-- Data-reset classification: google_meet_oauth_states is KEEP, like
-- zoom_oauth_states (the same single-use hashed state table); expired or
-- used rows are deleted by google_meet_oauth_state_create, never by a
-- reset. Without a cat_reset_table row the reset dry run refuses with
-- "tables without a decision". Mirrored in docs/ops/data-reset.md.
DO $$
BEGIN
  IF to_regprocedure('public.cat_reset_table_upsert(text,text,text,text,integer,text,text)') IS NOT NULL THEN
    PERFORM public.cat_reset_table_upsert('google_meet_oauth_states', 'keep', NULL, NULL, 0, NULL,
      'CON-05 Google Meet OAuth state: single-use hashed state like zoom_oauth_states, kept by a reset');
  END IF;
END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.google_meet_oauth_states TO sham_reset_owner'; END IF; END $$;
