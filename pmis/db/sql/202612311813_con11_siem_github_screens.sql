-- 202612311813_con11_siem_github_screens (CON-11): SIEM + GitHub screens.
-- Sealed SIEM token store (never in the settings value), preset/header/CA
-- config keys, and a GitHub screen door with the last delivery per repo.
-- Mirror: db/sql/202612311813_con11_siem_github_screens.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.siem_token_store (
  id int PRIMARY KEY CHECK (id = 1),
  secret_enc text, updated_at timestamptz NOT NULL DEFAULT now());
INSERT INTO public.siem_token_store(id) VALUES (1) ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.siem_token_store ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.siem_token_store FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_definer')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
       AND tablename='siem_token_store' AND policyname='siem_token_store_definer') THEN
    CREATE POLICY siem_token_store_definer ON public.siem_token_store
      TO sham_definer USING (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL)) WITH CHECK (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL));
  END IF;
END $$;
REVOKE ALL ON public.siem_token_store FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.siem_token_save(p_secret_enc text, p_clear boolean)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: System Admin (admin.settings); token arrives sealed, write-only.
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  UPDATE public.siem_token_store
     SET secret_enc = CASE WHEN p_clear THEN NULL ELSE coalesce(p_secret_enc, secret_enc) END,
         updated_at = now()
   WHERE id = 1;
  RETURN jsonb_build_object('has_token',
    (SELECT secret_enc IS NOT NULL FROM public.siem_token_store WHERE id = 1));
END $$;

CREATE OR REPLACE FUNCTION public.siem_token_runtime() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin screen state or the architecture_ops drain job; sealed only.
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'architecture_ops' THEN
    PERFORM public.calc_require_admin('admin.settings', true);
  END IF;
  RETURN jsonb_build_object('secret_enc',
    (SELECT secret_enc FROM public.siem_token_store WHERE id = 1));
END $$;

CREATE OR REPLACE FUNCTION public.github_repos_screen_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: System Admin; repos + last delivery, secret never returned.
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view')
       OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'wf:action_forbidden:{"detail":"Only a System Admin reads the GitHub repositories."}';
  END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', r.id, 'full_name', r.full_name, 'active', r.active,
      'region_id', r.region_id, 'links',
        (SELECT count(*) FROM public.github_links l WHERE l.repo_id = r.id),
      'last_delivery', (
        SELECT jsonb_build_object('delivery_id', e.delivery_id, 'event', e.event,
          'action', e.action, 'pr_number', e.pr_number,
          'received_at', e.received_at, 'processed', e.processed, 'note', e.note)
        FROM public.github_events e WHERE e.repo_id = r.id
        ORDER BY e.received_at DESC LIMIT 1))
      ORDER BY r.full_name)
    FROM public.github_repos r), '[]'::jsonb));
END $$;

DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'siem_token_save(text,boolean)', 'siem_token_runtime()',
    'github_repos_screen_json()'] LOOP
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
