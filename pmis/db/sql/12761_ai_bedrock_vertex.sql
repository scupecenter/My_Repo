-- 12761_ai_bedrock_vertex (package 25): Bedrock + Vertex join the AI provider catalogue;
-- delivery log/DLQ register (not a queue) with sole automation_event_outbox emit, inbound
-- links with real FK + custom mapping/conflict decision, settings_registry OFF rows ar/en.
-- Secrets stay sealed in the existing AI settings (never env). Mirror prisma migration identical.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.ai_delivery_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL,
  operation text NOT NULL,
  status text NOT NULL CHECK (status IN ('delivered','dlq')),
  attempts integer NOT NULL DEFAULT 0,
  http_status integer,
  dedupe_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS ai_delivery_log_provider_idx ON public.ai_delivery_log (provider, created_at DESC);
CREATE TABLE IF NOT EXISTS public.ai_inbound_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL,
  external_id text NOT NULL,
  site_id uuid NOT NULL REFERENCES public.sites(id) ON DELETE CASCADE,
  mapped jsonb NOT NULL DEFAULT '{}'::jsonb,
  decision text NOT NULL DEFAULT 'apply' CHECK (decision IN ('apply','review')),
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (provider, external_id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai_delivery_log','ai_inbound_links'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_definer', t);
    EXECUTE format('CREATE POLICY %I ON public.%I TO pmis_definer USING (current_user = 'pmis_definer') WITH CHECK (current_user = 'pmis_definer')', t || '_definer', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app, pmis_app', t);
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.ai_delivery_log_add(p_provider text, p_operation text,
  p_status text, p_attempts integer, p_http_status integer, p_dedupe text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'ai delivery: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  INSERT INTO public.ai_delivery_log (provider, operation, status, attempts, http_status, dedupe_key)
  VALUES (p_provider, p_operation, p_status, coalesce(p_attempts, 0), p_http_status, p_dedupe);
  PERFORM public.automation_emit_event('ai', 'ai.provider.' || p_status,
    jsonb_build_object('provider', p_provider, 'operation', p_operation, 'attempts', p_attempts, 'http_status', p_http_status),
    p_dedupe || ':' || p_status);
  RETURN jsonb_build_object('logged', true, 'status', p_status);
END $$;

CREATE OR REPLACE FUNCTION public.ai_inbound_link_json(p_provider text, p_external_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v record;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'ai link: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO v FROM public.ai_inbound_links WHERE provider = p_provider AND external_id = p_external_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('provider', v.provider, 'external_id', v.external_id, 'site_id', v.site_id, 'mapped', v.mapped, 'decision', v.decision);
END $$;

CREATE OR REPLACE FUNCTION public.ai_inbound_link_apply(p_provider text, p_external_id text,
  p_site_id uuid, p_mapped jsonb, p_decision text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'ai link: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  INSERT INTO public.ai_inbound_links (provider, external_id, site_id, mapped, decision, created_by)
  VALUES (p_provider, p_external_id, p_site_id, coalesce(p_mapped, '{}'::jsonb), p_decision, public.app_actor())
  ON CONFLICT (provider, external_id) DO UPDATE SET site_id = EXCLUDED.site_id, mapped = EXCLUDED.mapped,
    decision = EXCLUDED.decision, updated_at = clock_timestamp();
  PERFORM public.automation_emit_event('ai', 'ai.provider.linked',
    jsonb_build_object('provider', p_provider, 'external_id', p_external_id, 'site_id', p_site_id, 'decision', p_decision),
    'ai:' || p_provider || ':link:' || p_external_id);
  RETURN jsonb_build_object('decision', p_decision, 'applied', p_decision = 'apply');
END $$;

CREATE OR REPLACE FUNCTION public.ai_provider_report_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'ai report: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('rows', coalesce((
    SELECT jsonb_agg(jsonb_build_object('provider', provider,
      'delivered', count(*) FILTER (WHERE status = 'delivered'),
      'dlq', count(*) FILTER (WHERE status = 'dlq')) ORDER BY provider)
    FROM public.ai_delivery_log GROUP BY provider), '[]'::jsonb));
END $$;

-- settings_registry is created by 9639, which sorts after 12761 in legacy byte
-- order: guard the seed exactly like 10182/12730 so a fresh install does not
-- fail here (the registry backfill owns rows for keys seeded before it exists).
DO $$ BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at) VALUES
      ('ai.provider.bedrock', 'ai', 'object', '{"enabled":false}'::jsonb, 'admin_save_ai_settings', '/settings/ai', 'Amazon Bedrock provider (OFF until tested and activated).', 'ai bedrock/vertex 12761', now()),
      ('ai.provider.vertex', 'ai', 'object', '{"enabled":false}'::jsonb, 'admin_save_ai_settings', '/settings/ai', 'Google Vertex AI provider (OFF until tested and activated).', 'ai bedrock/vertex 12761', now())
    ON CONFLICT (key) DO NOTHING;
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'settings_registry' AND column_name = 'editor') THEN
    UPDATE public.settings_registry SET editor = jsonb_build_object(
      'control', 'json', 'section', 'ai/providers', 'tab', 'ai',
      'label_en', CASE key WHEN 'ai.provider.bedrock' THEN 'Amazon Bedrock' ELSE 'Google Vertex AI' END,
      'label_ar', CASE key WHEN 'ai.provider.bedrock' THEN 'أمازون بيدروك' ELSE 'جوجل فيرتكس' END)
    WHERE key IN ('ai.provider.bedrock', 'ai.provider.vertex');
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'ai_delivery_log_add(text,text,text,integer,integer,text)',
    'ai_inbound_link_json(text,text)', 'ai_inbound_link_apply(text,text,uuid,jsonb,text)',
    'ai_provider_report_json()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
