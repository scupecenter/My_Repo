-- 1249_webhook_lease_limit: the webhook claim lease joins the operational limits (Settings deep review item 10).
-- Mirror: apps/api/prisma/migrations/1249_webhook_lease_limit/migration.sql (kept byte-identical).
--
-- WHY. The worker claims due webhook deliveries under a lease of 2 minutes, a number inside the code: a crashed worker holds its claims for that long
-- before another run can take them. A System Admin could not see or change the lease. It now lives in the guarded setting ops.limits as
-- webhooks.lease_seconds, edited in Settings > Security > Limits like every operational limit (0402). The default is 120, the number the code used
-- before, so nothing changes until an admin changes a value.
--
-- WHAT THIS ADDS. One key in ops_limits_catalogue() (patched in place, anchored on the first key of its list, idempotent; the pattern of 0563, 0571
-- and 0531), and outbound_claim reads ops_limit('webhooks.lease_seconds') instead of the literal (patched in place, idempotent). The retry waits of a
-- failed delivery (1 then 5 minutes) stay in the code: they are the backoff of one delivery, not the claim lease.

-- the tables below have forced row-level security; this runs as the migration role, which sees every region
SELECT set_config('app.region_ids', '*', true);

-- 1. The limit
DO $$
DECLARE
  d text;
  anchor text := 'jsonb_build_object(''key'', ''session.idle_hours''';
  entry text := E'jsonb_build_object(''key'', ''webhooks.lease_seconds'', ''group'', ''system'', ''unit'', ''seconds'', ''default'', 120, ''min'', 30, ''max'', 900),\n    ';
BEGIN
  d := pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure);
  IF position('webhooks.lease_seconds' IN d) > 0 THEN RETURN; END IF;
  IF position(anchor IN d) = 0 THEN RAISE EXCEPTION 'ops_limits_catalogue(): the first key of the limit list was not found'; END IF;
  EXECUTE replace(d, anchor, entry || anchor);
END $$;

-- 2. The claim reads the limit (patched in place)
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
