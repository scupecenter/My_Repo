-- 202701021637_m365_sso_scim: Microsoft 365 / Entra ID preset (OFF) and session revocation on deprovisioning.
--   1. Setting security.m365_sso holds the Entra preset for the existing carriers: OIDC sign-in (0906),
--      SAML sign-in (4264) and SCIM provisioning (4296). Seeded disabled with an empty tenant id; the
--      Entra app-registration data (tenant id, client id, secret/certificate, SCIM token) is still
--      pending, so nothing can be activated from this seed. An admin edit is never overwritten.
--   2. Deprovisioning ends live sessions: when an account moves into the disabled state (SCIM
--      deprovision, PATCH active=false, DELETE, or an admin disable), its sessions are revoked.
--      Rows are never deleted; revoked_at is stamped like a manual revoke.
-- Mirror: apps/api/prisma/migrations/202701021637_m365_sso_scim/migration.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('security.m365_sso',
        '{"enabled": false, "tenant_id": "", "issuer_template": "https://login.microsoftonline.com/{tenant}/v2.0", "oidc_enabled": false, "saml_enabled": false, "scim_enabled": false, "jit_provision": false, "allowed_domains": []}'::jsonb,
        'Microsoft 365 / Entra ID preset for SSO (OIDC/SAML) and SCIM provisioning. Off by default; activation needs the Entra app-registration data and an admin decision.',
        now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.revoke_sessions_on_disable() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE public.user_sessions
     SET revoked_at = now(), revoke_reason = 'account disabled'
   WHERE user_id = NEW.id AND revoked_at IS NULL;
  RETURN NEW;
END $$;
ALTER FUNCTION public.revoke_sessions_on_disable() OWNER TO sham_definer;
REVOKE ALL ON FUNCTION public.revoke_sessions_on_disable() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.revoke_sessions_on_disable() TO sham_definer;
-- The trigger runs as sham_definer: it needs the two columns it stamps, nothing else.
GRANT UPDATE (revoked_at, revoke_reason) ON public.user_sessions TO sham_definer;

DROP TRIGGER IF EXISTS z_revoke_sessions_on_disable ON public.users;
CREATE TRIGGER z_revoke_sessions_on_disable
  AFTER UPDATE OF status ON public.users
  FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'disabled')
  EXECUTE FUNCTION public.revoke_sessions_on_disable();

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('m365_sso_scim_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'security.m365_sso', 'enabled', false),
        'Migration 8109: Entra preset seeded off (registration data pending); disabling an account revokes its sessions.');
