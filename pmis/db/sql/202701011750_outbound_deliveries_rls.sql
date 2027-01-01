-- 202701011750_outbound_deliveries_rls: close the one delivery table the
-- 202701010201 sweep could not see. Mirror:
-- db/sql/202701011750_outbound_deliveries_rls.sql (byte-identical).
--
-- Live audit on main 55ec76593644 plus this carrier (isolated replay,
-- pg_class / pg_policies / role_table_grants / pg_proc): outbound_deliveries
-- had row security off, force off and zero policies, while sham_app held
-- SELECT (the blanket grant; app_grants.sql already revokes its INSERT,
-- UPDATE, DELETE and TRUNCATE). The sweep rewrote unconditional policies,
-- and this table had none, so an actor-less application-role session could
-- read every delivery row: destination, recipient, payload, status, error.
-- It was carried only by the rls-allowlist exemption, whose stated reason
-- (definer and reset owner only) the live SELECT grant contradicted.
--
-- Doors that must keep working, all verified live: every function whose
-- stored body names the table is SECURITY DEFINER owned by sham_definer
-- (admin_outbound_deliveries / admin_outbound_requeue / admin_dlq_replay /
-- outbound_claim / outbound_mark_* / outbound_on_notification* and the
-- other enqueue, defer, escalate and overview doors), and sham_definer,
-- sham_identity_owner and sham_reset_owner hold BYPASSRLS, so the definer
-- and reset paths are untouched by the policy below. The one direct
-- application read in apps/api is the self-healing dead-letter count,
-- which this carrier already moved under the signed connector_self_healing
-- job context; the admin list reads through its definer door. No direct
-- application write exists, and none is granted here.
--
-- Closure, narrowest that keeps those doors: ENABLE + FORCE row security
-- and one SELECT policy for sham_app requiring the same signed context the
-- 202701010201 sweep requires everywhere else -- a signed-in or signing-in
-- user (app_ctx_user()), a signed system job (app_is_system_job()) or the
-- migrator seeding path (app_is_seeding()). No write policy is created:
-- writes stay behind the definer doors. The grant audit is re-asserted in
-- the migration itself, so an upgrade that never re-runs app_grants.sql
-- still ends with sham_app holding SELECT and nothing else on the table,
-- and PUBLIC holding nothing. The table also leaves
-- tools/rls-allowlist.txt and the F5 grants/RLS inventory exemptions in
-- this same change, so neither list can rot.
DO $$
BEGIN
  IF to_regclass('public.outbound_deliveries') IS NULL THEN
    RAISE EXCEPTION '202701011750: public.outbound_deliveries is absent; refusing to close a missing table silently';
  END IF;
END $$;

ALTER TABLE public.outbound_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.outbound_deliveries FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS outbound_deliveries_signed_read ON public.outbound_deliveries;
CREATE POLICY outbound_deliveries_signed_read ON public.outbound_deliveries
  FOR SELECT TO sham_app
  USING (public.app_ctx_user() IS NOT NULL
         OR public.app_is_system_job()
         OR public.app_is_seeding());

REVOKE ALL ON public.outbound_deliveries FROM PUBLIC;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON public.outbound_deliveries FROM sham_app;
GRANT SELECT ON public.outbound_deliveries TO sham_app;

-- Self-check: fail the migration loudly rather than land a half closure.
DO $$
DECLARE
  rls_on boolean;
  rls_forced boolean;
  policy_qual text;
  extra_privileges text;
BEGIN
  SELECT c.relrowsecurity, c.relforcerowsecurity INTO rls_on, rls_forced
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
   WHERE c.relname = 'outbound_deliveries';
  IF NOT rls_on OR NOT rls_forced THEN
    RAISE EXCEPTION '202701011750: outbound_deliveries row security enable=% force=%', rls_on, rls_forced;
  END IF;

  SELECT pg_get_expr(p.polqual, p.polrelid) INTO policy_qual
    FROM pg_policy p
   WHERE p.polrelid = 'public.outbound_deliveries'::regclass
     AND p.polname = 'outbound_deliveries_signed_read';
  IF policy_qual IS NULL OR policy_qual = 'true' THEN
    RAISE EXCEPTION '202701011750: signed-read policy missing or unconditional (%)', policy_qual;
  END IF;

  SELECT string_agg(privilege_type, ', ' ORDER BY privilege_type)
    INTO extra_privileges
    FROM information_schema.role_table_grants
   WHERE table_schema = 'public'
     AND table_name = 'outbound_deliveries'
     AND grantee = 'sham_app'
     AND privilege_type <> 'SELECT';
  IF extra_privileges IS NOT NULL THEN
    RAISE EXCEPTION '202701011750: sham_app still holds % on outbound_deliveries', extra_privileges;
  END IF;
  IF NOT has_table_privilege('sham_app', 'public.outbound_deliveries', 'SELECT') THEN
    RAISE EXCEPTION '202701011750: sham_app lost the SELECT its signed job door reads through';
  END IF;
END $$;
