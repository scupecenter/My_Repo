-- 9493_bi_feed_audit_read_door (additive; contract unchanged). Mirror: apps/api/prisma/migrations/9493_bi_feed_audit_read_door/migration.sql (kept identical).
-- bi_feed_audit_read(text, integer, integer, uuid) is granted to the app and writes an audit row. It had no gate of its own: any session without a signed-in actor could add rows
-- to the audit trail. It now needs a signed-in actor. A feed read with a personal API token runs as the token owner, so the actor is set on that path too.
-- Same body as 1701 plus the gate. No table, no grant, no permission key.

CREATE OR REPLACE FUNCTION bi_feed_audit_read(p_dataset text, p_rows integer, p_page integer, p_token uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: a signed-in actor only (a writer).
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'bi_feed_audit_read: sign in required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_dataset IS NULL OR p_dataset !~ '^[a-z][a-z0-9_.:-]{0,79}$' THEN RAISE EXCEPTION 'bi feed: not a dataset key' USING ERRCODE = 'check_violation'; END IF;
  PERFORM public.log_audit_write('bi_feed_read', 'bi_dataset', p_dataset, NULL,
    jsonb_build_object('rows', greatest(coalesce(p_rows, 0), 0), 'page', greatest(coalesce(p_page, 1), 1), 'token_id', p_token), 'BI feed read');
END $$;
