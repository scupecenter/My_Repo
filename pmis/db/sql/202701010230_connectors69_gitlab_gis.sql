-- 202701010230 connectors69 rows 51+60: GitLab inbound webhook event log.
--
-- The GitLab connection itself lives on the one integration framework
-- (intfw_connections, template 'gitlab': base_url cloud/self-hosted, sealed
-- X-Gitlab-Token secret, OFF by default); the GIS server connection is the
-- 'gis_server' template on the same framework and needs no table (layers are
-- fetched live from the provider). This migration adds only the verified
-- GitLab delivery log: one row per delivery UUID, so a redelivery is a
-- duplicate, never a second processing.
--
-- The writer is gated like the GitHub webhook writers (9398): it refuses
-- unless the transaction's signed context names the job 'gitlab_webhook',
-- which the API opens only after the X-Gitlab-Token check passes against
-- the sealed secret. EXECUTE is revoked from PUBLIC and granted to the
-- app/definer roles only; the table is closed (forced RLS, no app grant).
-- Mirror: db/sql/202701010230_connectors69_gitlab_gis.sql (kept identical
-- to prisma/migrations/202701010230_connectors69_gitlab_gis/migration.sql).

CREATE TABLE IF NOT EXISTS public.gitlab_webhook_events (
  delivery_id    text PRIMARY KEY CHECK (char_length(btrim(delivery_id)) BETWEEN 1 AND 300),
  connection_key text NOT NULL DEFAULT 'gitlab',
  event          text NOT NULL CHECK (char_length(btrim(event)) BETWEEN 1 AND 120),
  object_kind    text,
  project_path   text,
  detail         jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detail) = 'object'),
  received_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS gitlab_webhook_events_received_idx
  ON public.gitlab_webhook_events (received_at DESC);

ALTER TABLE public.gitlab_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gitlab_webhook_events FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
        AND tablename = 'gitlab_webhook_events' AND policyname = 'gitlab_events_definer') THEN
      CREATE POLICY gitlab_events_definer ON public.gitlab_webhook_events TO sham_definer
        USING (public.app_ctx() ->> 'job' = 'gitlab_webhook' OR public.app_actor() IS NOT NULL)
        WITH CHECK (public.app_ctx() ->> 'job' = 'gitlab_webhook');
    END IF;
  END IF;
END $$;
REVOKE ALL ON TABLE public.gitlab_webhook_events FROM PUBLIC;
DO $$ DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.gitlab_webhook_events FROM %I', r);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.gitlab_event_record(
  p_delivery_id text, p_event text, p_object_kind text, p_project_path text, p_detail jsonb
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: GitLab webhook writer called by the API only inside the
  -- signed 'gitlab_webhook' context, opened after the X-Gitlab-Token check
  -- against the sealed secret; EXECUTE revoked from PUBLIC below, granted
  -- to sham_app/sham_definer only; writes only the delivery log row.
DECLARE v_inserted boolean;
BEGIN
  IF public.app_ctx() ->> 'job' IS DISTINCT FROM 'gitlab_webhook' THEN
    RAISE EXCEPTION 'gitlab webhook writer: a verified webhook context is required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.gitlab_webhook_events (delivery_id, event, object_kind, project_path, detail)
  VALUES (btrim(p_delivery_id), btrim(p_event), p_object_kind, p_project_path,
          COALESCE(p_detail, '{}'::jsonb))
  ON CONFLICT (delivery_id) DO NOTHING
  RETURNING true INTO v_inserted;
  RETURN jsonb_build_object('recorded', COALESCE(v_inserted, false),
                            'duplicate', NOT COALESCE(v_inserted, false),
                            'delivery_id', btrim(p_delivery_id));
END $$;

DO $$ DECLARE r text;
BEGIN
  REVOKE ALL ON FUNCTION public.gitlab_event_record(text, text, text, text, jsonb) FROM PUBLIC;
  FOREACH r IN ARRAY ARRAY['sham_app', 'sham_definer'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.gitlab_event_record(text, text, text, text, jsonb) TO %I', r);
    END IF;
  END LOOP;
END $$;

-- data_reset classification (ARC-03 catalogue rows; data_reset_plan reads
-- cat_reset_table): the delivery log is an append-only operational log,
-- classified here and in docs/ops/data-reset.md. Log only, so no
-- data_reset_core delete-order entry is needed.
DO $$
BEGIN
  IF to_regprocedure('public.cat_reset_table_upsert(text,text,text,text,integer,text,text)') IS NOT NULL THEN
    PERFORM public.cat_reset_table_upsert('gitlab_webhook_events', 'log', NULL, NULL, 0, NULL,
      'Connectors69 row 51 table: append-only GitLab delivery log, kept by a reset');
  END IF;
END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.gitlab_webhook_events TO sham_reset_owner'; END IF; END $$;
