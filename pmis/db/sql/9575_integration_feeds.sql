-- 9575_integration_feeds (contract 0.15.9575, ERP linkage PR-A part 7): the public feeds and the health read.
-- Mirror: db/sql/9575_integration_feeds.sql (kept byte-identical).
--
--   1. integration_delta_feed / integration_tombstone_feed: the token-facing wrappers of the outbox cursor feed
--      (9572). The API route authenticates the machine token (read scope) before calling; the doors themselves stay
--      free of the admin gate so the BI/OData surface and the ERP pull share one cursor semantics: id-ordered rows
--      after the cursor, the next cursor in the answer, tombstones = the delete ops.
--   2. integration_link_health_json: the per-link health read (last run, last success, queue depth, dead count,
--      error rate over the recent deliveries) - one door behind the Health screen and the OData health entity set.
-- Additive, SAFE TO REPEAT.

CREATE OR REPLACE FUNCTION public.integration_delta_feed(p_register text, p_cursor bigint, p_limit integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.integration_outbox_since(p_register, p_cursor, p_limit, NULL)
$$;

CREATE OR REPLACE FUNCTION public.integration_tombstone_feed(p_register text, p_cursor bigint, p_limit integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.integration_outbox_since(p_register, p_cursor, p_limit, 'delete')
$$;

CREATE OR REPLACE FUNCTION public.integration_link_health_json(p_link uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE l public.integration_links%ROWTYPE; last_run jsonb; last_ok timestamptz; q_depth int; dead_n int;
  total_n int; err_n int;
BEGIN
  SELECT * INTO l FROM public.integration_links WHERE id = p_link;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT jsonb_build_object('id', r.id, 'kind', r.kind, 'status', r.status, 'started_at', r.started_at, 'finished_at', r.finished_at,
      'counts', r.counts, 'error', r.error) INTO last_run
    FROM public.integration_runs r WHERE r.link_id = p_link ORDER BY r.started_at DESC LIMIT 1;
  SELECT max(r.finished_at) INTO last_ok FROM public.integration_runs r WHERE r.link_id = p_link AND r.status = 'ok';
  SELECT count(*) INTO q_depth FROM public.integration_deliveries v WHERE v.link_id = p_link AND v.status = 'queued';
  SELECT count(*) INTO dead_n FROM public.integration_deliveries v WHERE v.link_id = p_link AND v.status = 'dead';
  SELECT count(*), count(*) FILTER (WHERE v.status IN ('dead', 'blocked') OR (v.last_status IS NOT NULL AND v.last_status >= 400))
    INTO total_n, err_n FROM public.integration_deliveries v
    WHERE v.link_id = p_link AND v.created_at > now() - interval '24 hours';
  RETURN jsonb_build_object(
    'link_id', l.id, 'code', l.code, 'enabled', l.enabled, 'mode', l.mode,
    'last_run', last_run, 'last_success_at', last_ok,
    'queue_depth', q_depth, 'dead_count', dead_n,
    'deliveries_24h', total_n, 'errors_24h', err_n,
    'error_rate_24h', CASE WHEN total_n > 0 THEN round(err_n::numeric / total_n, 4) ELSE 0 END,
    'health', l.health);
END $$;

-- The health read of every non-archived link (the Health screen lists them).
CREATE OR REPLACE FUNCTION public.integration_health_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'view') OR public.app_actor_is_admin('admin.integrations', 'edit')
       OR public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('links', coalesce((SELECT jsonb_agg(public.integration_link_health_json(l.id) ORDER BY l.code)
    FROM public.integration_links l WHERE l.archived_at IS NULL), '[]'));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['integration_delta_feed(text,bigint,integer)', 'integration_tombstone_feed(text,bigint,integer)',
    'integration_link_health_json(uuid)', 'integration_health_json()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['integration_delta_feed(text,bigint,integer)', 'integration_tombstone_feed(text,bigint,integer)',
      'integration_link_health_json(uuid)', 'integration_health_json()'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
