-- 9141_inbound_reject_aggregate (L-8 of the v3 findings): the flood guard of inbound_reject (at most 2000 rejected rows per source and day) no longer drops the rest silently.
--   After the 2000th row of the day, one aggregate row per source and day (status rejected, reason flood_aggregate) counts the further rejections: how many, the first and last time, the
--   last address and the last reason. The admin log (admin_inbound_requests) already lists it, so a flood and anything real hidden in it stay visible. Still bounded: one row, not one per request.
--   Additive: CREATE OR REPLACE of the one function (same signature, owner and grants). No table, no policy, no grant, no permission key.
-- Mirror: db/sql/9141_inbound_reject_aggregate.sql (kept byte-identical).

CREATE OR REPLACE FUNCTION inbound_reject(p_source uuid, p_key text, p_ip text, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n integer; day_start timestamptz := date_trunc('day', now());
BEGIN
  -- door rule: the API opens the signed 'inbound_receive' job context before it logs a rejection (inbound.service.ts inJob); inbound_receive keeps it for its own calls
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'inbound_receive' THEN RAISE EXCEPTION 'inbound job context required' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT count(*) INTO n FROM public.inbound_requests x
   WHERE x.source_id = p_source AND x.status = 'rejected' AND x.received_at >= day_start AND x.reason IS DISTINCT FROM 'flood_aggregate';
  IF n >= 2000 THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('inbound_flood:' || p_source::text, 0));
    UPDATE public.inbound_requests x
       SET mapped = jsonb_build_object(
             'count', coalesce((x.mapped ->> 'count')::bigint, 0) + 1,
             'first_at', coalesce(x.mapped -> 'first_at', to_jsonb(now())),
             'last_at', to_jsonb(now()),
             'last_ip', left(p_ip, 64),
             'last_reason', left(p_reason, 200))
     WHERE x.source_id = p_source AND x.status = 'rejected' AND x.reason = 'flood_aggregate' AND x.received_at >= day_start;
    IF NOT FOUND THEN
      INSERT INTO public.inbound_requests (source_id, ip, status, reason, mapped)
      VALUES (p_source, left(p_ip, 64), 'rejected', 'flood_aggregate',
              jsonb_build_object('count', 1, 'first_at', to_jsonb(now()), 'last_at', to_jsonb(now()), 'last_ip', left(p_ip, 64), 'last_reason', left(p_reason, 200)));
    END IF;
    RETURN;
  END IF;
  INSERT INTO public.inbound_requests (source_id, key_id, ip, status, reason) VALUES (p_source, left(p_key, 40), left(p_ip, 64), 'rejected', left(p_reason, 200));
END $$;
