-- 8024_webhook_lease_limit_reapply: re-apply the 1249 claim-lease patch after 5066 redefined outbound_claim.
-- Mirror: apps/api/prisma/migrations/8024_webhook_lease_limit_reapply/migration.sql (kept byte-identical).
--
-- WHY. 1249 made outbound_claim read ops_limit('webhooks.lease_seconds') by patching the function in place. 5066 (chat webhooks)
-- later re-created outbound_claim with the literal 2-minute lease, silently dropping the setting (CI: webhook-lease-limit.test.ts).
-- This re-runs the same idempotent patch at a later number so the setting wins again. The catalogue key itself is untouched
-- (1249's insert is idempotent and 5066 did not remove it).

-- the tables below have forced row-level security; this runs as the migration role, which sees every region
SELECT set_config('app.region_ids', '*', true);

-- The claim reads the limit (patched in place, the same block as 1249)
DO $$
DECLARE
  d text;
  old text := 'next_attempt_at = now() + interval ''2 minutes''';
  new text := 'next_attempt_at = now() + make_interval(secs => public.ops_limit(''webhooks.lease_seconds''))';
BEGIN
  d := pg_get_functiondef('public.outbound_claim(integer)'::regprocedure);
  IF position('webhooks.lease_seconds' IN d) > 0 THEN RETURN; END IF;
  IF position(old IN d) = 0 THEN RAISE EXCEPTION 'outbound_claim: the 2-minute lease was not found'; END IF;
  EXECUTE replace(d, old, new);
END $$;
