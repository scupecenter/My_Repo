-- 9465_marketplace_expire_actor_gate: marketplace_requests_expire() checks for a signed-in person (door rule, tighten only).
--
-- WHY. check-db-grants flags it: SECURITY DEFINER, writes marketplace_requests, no caller check in the body. Its EXECUTE is held by pmis_definer only
-- (9402), so no app role can call it today. The body now also refuses a session with no signed-in person, so a later grant cannot make it a free writer.
-- Every caller (me_marketplace_request, me_marketplace_request_withdraw, marketplace_requests_json, marketplace_request_decide) already runs for a
-- signed-in person (each refuses an empty app_ctx_user()/app_actor() before calling it), so no caller changes.
-- This supersedes the "-- grant-gate" reason line of 9437 (PR 3646): that line stays harmless; this guard is the real check.
--
-- Body = the one of 9402 (one UPDATE) plus the guard; LANGUAGE sql becomes plpgsql for the guard. Owner, REVOKE and GRANT stay (CREATE OR REPLACE keeps them).
-- Refusal is 42501. Mirror: db/sql/9465_marketplace_expire_actor_gate.sql (kept identical to prisma/migrations/9465_marketplace_expire_actor_gate/migration.sql).

CREATE OR REPLACE FUNCTION public.marketplace_requests_expire() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor() IS NOT NULL OR public.app_ctx_user() IS NOT NULL) THEN
    RAISE EXCEPTION 'marketplace_requests_expire: a signed-in person is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.marketplace_requests SET status = 'expired', decided_at = now(), row_version = row_version + 1
  WHERE status = 'open' AND expires_at < now();
END $$;
