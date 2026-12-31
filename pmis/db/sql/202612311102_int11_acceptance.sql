-- 999633 INT-11: connector acceptance as system state; config change makes proof stale.
CREATE TABLE IF NOT EXISTS public.connector_acceptance_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind ~ '^[a-z][a-z0-9_-]{1,60}$'),
  proof text NOT NULL CHECK (char_length(proof) BETWEEN 1 AND 80),
  status text NOT NULL CHECK (status IN ('passed','failed','stale')),
  fingerprint text NOT NULL DEFAULT '',
  detail text NOT NULL DEFAULT '' CHECK (char_length(detail) <= 1000),
  actor uuid, at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS connector_acceptance_runs_kind_idx ON public.connector_acceptance_runs (kind, at DESC);
ALTER TABLE public.connector_acceptance_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.connector_acceptance_runs FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_definer')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='connector_acceptance_runs' AND policyname='connector_acceptance_definer') THEN
    CREATE POLICY connector_acceptance_definer ON public.connector_acceptance_runs TO sham_definer USING (true) WITH CHECK (true);
  END IF;
END $$;
CREATE OR REPLACE FUNCTION public.connector_acceptance_record(p_kind text, p_proofs jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_fp text; v_item jsonb; v_ready boolean;
BEGIN
  IF char_length(btrim(coalesce(p_reason,''))) < 3 THEN RAISE EXCEPTION 'reason required' USING ERRCODE='check_violation'; END IF;
  SELECT md5(coalesce(config::text,'') || coalesce(auth_type,'')) INTO v_fp
    FROM public.intfw_connections WHERE key = p_kind;
  v_fp := coalesce(v_fp, md5(p_kind));
  FOR v_item IN SELECT value FROM jsonb_array_elements(coalesce(p_proofs,'[]'::jsonb)) LOOP
    INSERT INTO public.connector_acceptance_runs (kind, proof, status, fingerprint, detail, actor)
    VALUES (p_kind, v_item->>'proof', CASE WHEN (v_item->>'ok')::boolean THEN 'passed' ELSE 'failed' END,
            v_fp, left(coalesce(v_item->>'detail',''),1000), public.app_actor());
  END LOOP;
  SELECT bool_and(status='passed') INTO v_ready FROM (
    SELECT DISTINCT ON (proof) status FROM public.connector_acceptance_runs
    WHERE kind=p_kind AND fingerprint=v_fp ORDER BY proof, at DESC) s;
  RETURN jsonb_build_object('kind', p_kind, 'ready', coalesce(v_ready,false), 'fingerprint', v_fp,
    'proofs', (SELECT coalesce(jsonb_agg(jsonb_build_object('proof',proof,'status',status,'detail',detail,'at',at)),'[]'::jsonb)
               FROM (SELECT DISTINCT ON (proof) * FROM public.connector_acceptance_runs
                     WHERE kind=p_kind ORDER BY proof, at DESC) latest));
END $$;
CREATE OR REPLACE FUNCTION public.connector_acceptance_status(p_kind text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_fp text; v_stale boolean;
BEGIN
  SELECT md5(coalesce(config::text,'') || coalesce(auth_type,'')) INTO v_fp
    FROM public.intfw_connections WHERE key = p_kind;
  SELECT EXISTS (SELECT 1 FROM public.connector_acceptance_runs
                 WHERE kind=p_kind AND fingerprint IS DISTINCT FROM coalesce(v_fp, md5(p_kind))) INTO v_stale;
  RETURN jsonb_build_object('kind', p_kind, 'stale', coalesce(v_stale,false),
    'proofs', (SELECT coalesce(jsonb_agg(jsonb_build_object('proof',proof,
                 'status', CASE WHEN fingerprint IS DISTINCT FROM coalesce(v_fp, md5(p_kind)) THEN 'stale' ELSE status END,
                 'detail',detail,'at',at)),'[]'::jsonb)
               FROM (SELECT DISTINCT ON (proof) * FROM public.connector_acceptance_runs
                     WHERE kind=p_kind ORDER BY proof, at DESC) latest));
END $$;

-- PUBLIC EXECUTE gate: definer doors are executable by the app/definer roles only.
DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['connector_acceptance_record(text,jsonb,text)','connector_acceptance_status(text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['pmis_app','sham_app','pmis_definer','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
