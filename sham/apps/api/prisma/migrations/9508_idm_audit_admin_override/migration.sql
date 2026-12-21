-- 9508_idm_audit_admin_override (tighten only, audit accuracy): idm_audit (0009) wrote is_admin_override = true on every row, whoever acted.
--   The actor (app_actor()) and the on-behalf-of were already right; only the flag was wrong. The anonymous dashboard-share link open and refusal
--   (dashboard_share_opened / dashboard_share_refused, 0561) therefore logged as an administrator override.
--   Now the flag is true only when a signed-in actor is a System Admin (app_user_is_system_admin); anonymous and non-admin actors write false.
--   Same signature, owner and ACL (CREATE OR REPLACE keeps them). No backfill: audit rows written before 9508 over-report the flag.
-- Mirror: db/sql/9508_idm_audit_admin_override.sql (byte-identical to prisma/migrations/9508_idm_audit_admin_override/migration.sql).

CREATE OR REPLACE FUNCTION idm_audit(p_action text, p_entity text, p_id text, p_before jsonb, p_after jsonb, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); obo uuid;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN
    SELECT d.from_user_id INTO obo FROM public.app_user_delegations(a) x(id) JOIN public.delegations d ON d.id = x.id LIMIT 1;
  END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, before, after, reason, actor_id, on_behalf_of, is_admin_override)
  VALUES (p_action, p_entity, p_id, p_before, p_after, p_reason, a, obo, a IS NOT NULL AND public.app_user_is_system_admin(a));
END $$;
