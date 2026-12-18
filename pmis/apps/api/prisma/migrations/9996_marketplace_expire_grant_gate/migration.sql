-- 9996_marketplace_expire_grant_gate (Strix 2026-12-18, tighten only): the grant-gate
-- review note for marketplace_requests_expire lives in this new migration, never as an
-- edit to the already-applied 9402_marketplace_requests (an in-place edit changes its
-- checksum and never reaches a database that applied it). The statement is byte-identical
-- to 9402; only the review comment is added inside the body and pg_temp is dropped from
-- the search_path. EXECUTE stays revoked from PUBLIC and is never granted to the app
-- role: the doors of 9402 call it as their internal first step.
-- Mirror: db/sql/9996_marketplace_expire_grant_gate.sql (byte-identical to this migration).

CREATE OR REPLACE FUNCTION public.marketplace_requests_expire() RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  -- grant-gate: SECURITY DEFINER write with no caller check; definer-only, never granted to the app role (audit batch 2, 1c75c3ed4e; moved out of applied 9402 by 9996).
  UPDATE public.marketplace_requests SET status = 'expired', decided_at = now(), row_version = row_version + 1
  WHERE status = 'open' AND expires_at < now()
$$;

REVOKE ALL ON FUNCTION public.marketplace_requests_expire() FROM PUBLIC;
