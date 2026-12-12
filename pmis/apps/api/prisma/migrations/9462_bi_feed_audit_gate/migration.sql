-- 9462_bi_feed_audit_gate: bi_feed_audit_read() proves its caller in the database.
-- Mirror: db/sql/9462_bi_feed_audit_gate.sql (kept byte-identical to prisma/migrations/9462_bi_feed_audit_gate/migration.sql).
-- 1701 never checked its caller itself; the only proof was inside log_audit_write(), which raises 'no signed-in actor'. The door now says so up front:
-- a signed-in person (the API requests that read the feed run as the token's owner) is required. A signed job cannot pass, including 'bi_feed',
-- because the audit row needs an actor: a job that reads the feed must do it as a signed-in person. Tighten-only: same body, same audit row, owner and grants
-- stay as 1701 set them.
CREATE OR REPLACE FUNCTION bi_feed_audit_read(p_dataset text, p_rows integer, p_page integer, p_token uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'permission denied: a signed-in session is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_dataset IS NULL OR p_dataset !~ '^[a-z][a-z0-9_.:-]{0,79}$' THEN RAISE EXCEPTION 'bi feed: not a dataset key' USING ERRCODE = 'check_violation'; END IF;
  PERFORM public.log_audit_write('bi_feed_read', 'bi_dataset', p_dataset, NULL,
    jsonb_build_object('rows', greatest(coalesce(p_rows, 0), 0), 'page', greatest(coalesce(p_page, 1), 1), 'token_id', p_token), 'BI feed read');
END $$;
