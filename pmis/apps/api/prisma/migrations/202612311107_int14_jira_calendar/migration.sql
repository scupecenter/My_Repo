-- 999638 INT-14: one Jira owner (sealed Settings connection); calendar one link table.
CREATE TABLE IF NOT EXISTS public.calendar_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK (scope IN ('org','user')),
  owner_id uuid, provider text NOT NULL, external_id text NOT NULL,
  local_id text NOT NULL, version text, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scope, provider, external_id));
ALTER TABLE public.calendar_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_links FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_definer')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='calendar_links' AND policyname='calendar_links_definer') THEN
    CREATE POLICY calendar_links_definer ON public.calendar_links TO sham_definer USING (true) WITH CHECK (true);
  END IF;
END $$;
CREATE OR REPLACE FUNCTION public.jira_owner_connection_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT jsonb_build_object('enabled', enabled, 'config', config,
      'has_secret', secret_enc IS NOT NULL) FROM public.ext_integration_settings WHERE kind='jira'),
    jsonb_build_object('enabled', false, 'config', '{}'::jsonb, 'has_secret', false))
$$;

-- PUBLIC EXECUTE gate: definer doors are executable by the app/definer roles only.
DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['jira_owner_connection_json()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['pmis_app','sham_app','pmis_definer','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
