-- 9421_inbound_job_gates (security audit on #2101, 2026-12-08): the in-DB proofs for the inbound doors of 4084, as a new migration (4084 is applied
-- on main and is not edited in place). Mirror: apps/api/prisma/migrations/9421_inbound_job_gates/migration.sql (byte-identical).
-- inbound_receive, inbound_reject (the receiver doors, granted to the application role; the receiver is public: no session, so no actor to check) had
-- their HMAC/key proof only in the Node layer: SQL running as the application role could accept a push, log a rejection, or write the request log
-- without the signature ever being verified. The gate is the signed job context of 0069: the API opens job_name 'inbound_receive' only after the key,
-- timestamp and HMAC are verified (inbound.service.ts inJob); the application role cannot mint that context itself. inbound_overview_json read the
-- sources, keys and request counts with no check (revoked from pmis_app, C3); it now needs the System Admin right, like admin_inbound_overview.
-- REVOKE EXECUTE is not possible on the receiver doors: the public receiver runs as the application role and calls them.

-- Anchor check: the receiver doors must still be the 4084 definitions and the overview the 4085 definition this gate was written against (exactly one anchor hit, gate absent).
DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.inbound_receive(uuid,text,text,text,text,jsonb)'::regprocedure);
  IF position('p_nonce !~' IN d) = 0 OR position('inbound_require_receive' IN d) > 0 THEN RAISE EXCEPTION '9421: inbound_receive is not the expected 4084 definition'; END IF;
  d := pg_get_functiondef('public.inbound_reject(uuid,text,text,text)'::regprocedure);
  IF position('left(p_key, 40)' IN d) = 0 OR position('inbound_require_receive' IN d) > 0 THEN RAISE EXCEPTION '9421: inbound_reject is not the expected 4084 definition'; END IF;
  d := pg_get_functiondef('public.inbound_overview_json()'::regprocedure);
  IF position('daily_cap' IN d) = 0 OR position('pending_proposals' IN d) = 0 OR position('calc_require_admin' IN d) > 0 THEN RAISE EXCEPTION '9421: inbound_overview_json is not the expected 4085 definition'; END IF;
END $$;

CREATE OR REPLACE FUNCTION inbound_require_receive() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- The verified context only (app_ctx), never app_ctx_get: its legacy path honours a plain app.job_name
  -- setting for migration/superuser sessions, and a plain setting must not stand in for the signed context.
  IF (public.app_ctx() ->> 'job') IS DISTINCT FROM 'inbound_receive' THEN
    RAISE EXCEPTION 'inbound receive: a verified inbound_receive job context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
END;
$$;

DO $$
BEGIN
  ALTER FUNCTION inbound_require_receive() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION inbound_require_receive() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION inbound_require_receive() TO pmis_definer;
END $$;

CREATE OR REPLACE FUNCTION inbound_receive(p_source uuid, p_key text, p_ip text, p_nonce text, p_sha text, p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.inbound_sources%ROWTYPE; rid uuid; st text; why text;
BEGIN
  PERFORM public.inbound_require_receive();
  SELECT * INTO s FROM public.inbound_sources WHERE id = p_source;
  IF NOT FOUND OR NOT s.enabled OR s.archived_at IS NOT NULL THEN
    IF FOUND THEN PERFORM public.inbound_reject(p_source, p_key, p_ip, 'source_off'); END IF;
    RETURN jsonb_build_object('http', 403, 'status', 'rejected', 'reason', 'source_off');
  END IF;
  IF p_nonce IS NULL OR p_nonce !~ '^[A-Za-z0-9_-]{8,64}$' THEN
    PERFORM public.inbound_reject(p_source, p_key, p_ip, 'bad_nonce');
    RETURN jsonb_build_object('http', 400, 'status', 'rejected', 'reason', 'bad_nonce');
  END IF;
  IF EXISTS (SELECT 1 FROM public.inbound_requests x WHERE x.source_id = p_source AND x.nonce = p_nonce) THEN
    PERFORM public.inbound_reject(p_source, p_key, p_ip, 'replay');
    RETURN jsonb_build_object('http', 409, 'status', 'rejected', 'reason', 'replay');
  END IF;
  IF (SELECT count(*) FROM public.inbound_requests x WHERE x.source_id = p_source AND x.nonce IS NOT NULL AND x.received_at > now() - interval '1 minute') >= s.rate_per_min THEN
    PERFORM public.inbound_reject(p_source, p_key, p_ip, 'rate_limited');
    RETURN jsonb_build_object('http', 429, 'status', 'rejected', 'reason', 'rate_limited');
  END IF;
  IF (SELECT count(*) FROM public.inbound_requests x WHERE x.source_id = p_source AND x.nonce IS NOT NULL AND x.received_at >= date_trunc('day', now())) >= s.daily_cap THEN
    PERFORM public.inbound_reject(p_source, p_key, p_ip, 'daily_cap');
    RETURN jsonb_build_object('http', 429, 'status', 'rejected', 'reason', 'daily_cap');
  END IF;
  INSERT INTO public.inbound_requests (source_id, key_id, ip, nonce, body_sha256, status, payload)
  VALUES (p_source, left(p_key, 40), left(p_ip, 64), p_nonce, left(p_sha, 64), 'accepted', p_body) RETURNING id INTO rid;
  UPDATE public.inbound_keys SET last_used_at = now() WHERE key_id = p_key AND source_id = p_source;
  st := public.inbound_ingest(rid);
  SELECT x.reason INTO why FROM public.inbound_requests x WHERE x.id = rid;
  RETURN jsonb_build_object('http', CASE st WHEN 'rejected' THEN 422 WHEN 'dead' THEN 500 ELSE 202 END, 'status', st, 'reason', why, 'request_id', rid);
END $$;

CREATE OR REPLACE FUNCTION inbound_reject(p_source uuid, p_key text, p_ip text, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.inbound_require_receive();
  IF (SELECT count(*) FROM public.inbound_requests x WHERE x.source_id = p_source AND x.status = 'rejected' AND x.received_at >= date_trunc('day', now())) >= 2000 THEN RETURN; END IF;
  INSERT INTO public.inbound_requests (source_id, key_id, ip, status, reason) VALUES (p_source, left(p_key, 40), left(p_ip, 64), 'rejected', left(p_reason, 200));
END $$;

CREATE OR REPLACE FUNCTION inbound_overview_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  -- strict door rule: the overview reads the sources, keys and request counts (revoked from pmis_app, C3); System Admin or a delegate only
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN (SELECT jsonb_build_object('sources', coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id, 'code', s.code, 'label', s.label, 'register_key', s.register_key, 'record_type', s.record_type, 'site_id', s.site_id, 'field_map', s.field_map,
    'enabled', s.enabled, 'dry_run', s.dry_run, 'daily_cap', s.daily_cap, 'rate_per_min', s.rate_per_min, 'ip_allowlist', to_jsonb(s.ip_allowlist),
    'archived', s.archived_at IS NOT NULL, 'rev', s.rev, 'mode', s.mode, 'match_field', s.match_field,
    'pending_proposals', (SELECT count(*) FROM public.inbound_proposals q WHERE q.source_id = s.id AND q.status = 'pending'),
    'keys', (SELECT coalesce(jsonb_agg(jsonb_build_object('key_id', k.key_id, 'status', k.status, 'created_at', k.created_at, 'expires_at', k.expires_at, 'last_used_at', k.last_used_at) ORDER BY k.created_at), '[]'::jsonb)
               FROM public.inbound_keys k WHERE k.source_id = s.id),
    'today', (SELECT jsonb_build_object('accepted', count(*) FILTER (WHERE x.status = 'accepted'), 'dry_run', count(*) FILTER (WHERE x.status = 'dry_run'),
                'rejected', count(*) FILTER (WHERE x.status = 'rejected'), 'retry', count(*) FILTER (WHERE x.status IN ('retry', 'dead')))
                FROM public.inbound_requests x WHERE x.source_id = s.id AND x.received_at >= date_trunc('day', now()))
  ) ORDER BY s.code), '[]'::jsonb)) FROM public.inbound_sources s);
END $$;

-- Exactly-one-hit check: each redefined door carries its proof exactly once.
DO $$
DECLARE d text; n integer;
BEGIN
  d := pg_get_functiondef('public.inbound_receive(uuid,text,text,text,text,jsonb)'::regprocedure);
  n := (length(d) - length(replace(d, 'PERFORM public.inbound_require_receive();', ''))) / length('PERFORM public.inbound_require_receive();');
  IF n <> 1 THEN RAISE EXCEPTION '9421: inbound_receive gate count %', n; END IF;
  d := pg_get_functiondef('public.inbound_reject(uuid,text,text,text)'::regprocedure);
  n := (length(d) - length(replace(d, 'PERFORM public.inbound_require_receive();', ''))) / length('PERFORM public.inbound_require_receive();');
  IF n <> 1 THEN RAISE EXCEPTION '9421: inbound_reject gate count %', n; END IF;
  d := pg_get_functiondef('public.inbound_overview_json()'::regprocedure);
  n := (length(d) - length(replace(d, 'calc_require_admin(''admin.settings'', true)', ''))) / length('calc_require_admin(''admin.settings'', true)');
  IF n <> 1 THEN RAISE EXCEPTION '9421: inbound_overview_json admin-check count %', n; END IF;
END $$;

-- The receiver doors are called by the API as the application role (inbound.service.ts), and the overview reader
-- behind its admin check: grant EXECUTE to both app roles. The gates above are the protection (the signed
-- inbound_receive job context for receive/reject, the System Admin right for the overview), not the grant.
DO $$
DECLARE f text; r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH f IN ARRAY ARRAY['inbound_receive(uuid,text,text,text,text,jsonb)', 'inbound_reject(uuid,text,text,text)', 'inbound_overview_json()'] LOOP
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
