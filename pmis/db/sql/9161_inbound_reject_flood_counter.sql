-- 9161_inbound_reject_flood_counter: L-8, inbound_reject keeps counting after its daily limit instead of dropping silently.
-- Mirror: db/sql/9161_inbound_reject_flood_counter.sql (kept byte-identical).
--
-- 4084 logs at most 2000 rejected rows per source and day and then returned without a trace, so an attacker who sent 2000 rejected requests
-- hid every later attempt, real ones included. Now, past the limit, one aggregate row per source and day (status 'rejected', reason
-- 'flood_guard') takes the count in its existing `attempts` column; the key and address of the newest attempt are kept on it. The rows of the
-- limit are the detailed ones only, so the aggregate row never uses up the 2000. Only the function body changes: no table, column, index,
-- grant, revoke or policy (CREATE OR REPLACE keeps the owner and the execute rights of 4084).
CREATE OR REPLACE FUNCTION inbound_reject(p_source uuid, p_key text, p_ip text, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  -- door rule: the API opens the signed 'inbound_receive' job context before it logs a rejection (inbound.service.ts inJob); inbound_receive keeps it for its own calls
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'inbound_receive' THEN RAISE EXCEPTION 'inbound job context required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF (SELECT count(*) FROM public.inbound_requests x WHERE x.source_id = p_source AND x.status = 'rejected' AND x.reason IS DISTINCT FROM 'flood_guard' AND x.received_at >= date_trunc('day', now())) >= 2000 THEN
    UPDATE public.inbound_requests SET attempts = attempts + 1, key_id = left(p_key, 40), ip = left(p_ip, 64)
     WHERE id = (SELECT x.id FROM public.inbound_requests x WHERE x.source_id = p_source AND x.status = 'rejected' AND x.reason = 'flood_guard' AND x.received_at >= date_trunc('day', now()) ORDER BY x.received_at LIMIT 1);
    IF NOT FOUND THEN
      INSERT INTO public.inbound_requests (source_id, key_id, ip, status, reason, attempts) VALUES (p_source, left(p_key, 40), left(p_ip, 64), 'rejected', 'flood_guard', 1);
    END IF;
    RETURN;
  END IF;
  INSERT INTO public.inbound_requests (source_id, key_id, ip, status, reason) VALUES (p_source, left(p_key, 40), left(p_ip, 64), 'rejected', left(p_reason, 200));
END $$;
