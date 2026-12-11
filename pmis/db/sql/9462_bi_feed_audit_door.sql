-- 9462: bi_feed_audit_read gets an in-body door. The audit row of a BI feed read is written only for a signed-in actor (bi_feed_gate() runs first on every feed call and already requires one). Same signature, same body, same grants (pmis_app); tighten-only.
CREATE OR REPLACE FUNCTION bi_feed_audit_read(p_dataset text, p_rows integer, p_page integer, p_token uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_dataset IS NULL OR p_dataset !~ '^[a-z][a-z0-9_.:-]{0,79}$' THEN RAISE EXCEPTION 'bi feed: not a dataset key' USING ERRCODE = 'check_violation'; END IF;
  PERFORM public.log_audit_write('bi_feed_read', 'bi_dataset', p_dataset, NULL,
    jsonb_build_object('rows', greatest(coalesce(p_rows, 0), 0), 'page', greatest(coalesce(p_page, 1), 1), 'token_id', p_token), 'BI feed read');
END $$;
