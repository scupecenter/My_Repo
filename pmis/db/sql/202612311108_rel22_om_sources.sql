-- 999639 REL-22/INT-10: O&M connector sources (many, per region), persisted agent state, bridge subscriptions.
CREATE TABLE IF NOT EXISTS public.om_connector_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('snmp','syslog','oss','kafka','mqtt')),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 160),
  region_id integer, endpoint text, mapping jsonb NOT NULL DEFAULT '{}'::jsonb,
  schedule_minutes integer NOT NULL DEFAULT 5 CHECK (schedule_minutes BETWEEN 1 AND 1440),
  secret_ref text, tested_fingerprint text, enabled boolean NOT NULL DEFAULT false,
  listening boolean NOT NULL DEFAULT false, last_packet_at timestamptz,
  dropped_count bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, name));
CREATE TABLE IF NOT EXISTS public.om_agent_state (
  source_id uuid NOT NULL REFERENCES public.om_connector_sources(id) ON DELETE CASCADE,
  agent_key text NOT NULL, state text NOT NULL, last_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source_id, agent_key));
CREATE TABLE IF NOT EXISTS public.om_bridge_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES public.om_connector_sources(id) ON DELETE CASCADE,
  event_type text NOT NULL, topic text NOT NULL, enabled boolean NOT NULL DEFAULT false,
  UNIQUE (source_id, event_type, topic));
ALTER TABLE public.om_connector_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.om_connector_sources FORCE ROW LEVEL SECURITY;
ALTER TABLE public.om_agent_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.om_agent_state FORCE ROW LEVEL SECURITY;
ALTER TABLE public.om_bridge_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.om_bridge_subscriptions FORCE ROW LEVEL SECURITY;
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['om_connector_sources','om_agent_state','om_bridge_subscriptions'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_definer')
       AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename=t AND policyname=t || '_definer') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I TO sham_definer USING (true) WITH CHECK (true)', t || '_definer', t);
    END IF;
  END LOOP;
END $$;
CREATE OR REPLACE FUNCTION public.om_connector_sources_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(s) - 'secret_ref' ORDER BY s.kind, s.name), '[]'::jsonb)
  FROM public.om_connector_sources s
$$;

-- PUBLIC EXECUTE gate: definer doors are executable by the app/definer roles only.
DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['om_connector_sources_json()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
