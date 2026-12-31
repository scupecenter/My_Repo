-- 202612311708_con08_private_destinations (CON-08, split from #4414): Settings > Security private
-- destinations. security.private_destinations rows {host, port, kinds, ca_pem,
-- mtls_cert_pem, mtls_key_enc (secret-vault envelope, never a plain key),
-- owner, expires_at} open exactly those on-premise hosts/CIDRs for the named
-- connector kinds through integrations/pinned-https (allowPrivateHosts + mTLS/CA);
-- metadata/link-local stay refused under every row. Empty by default: no
-- private destination is reachable until an admin adds a row with a reason
-- (step-up in audit_policy). Mirror: db/sql/202612311708_con08_private_destinations.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('security.private_destinations', '{"rows": []}'::jsonb,
        'Admin-approved on-premise destinations for outbound connectors (INT-04). Empty: private addresses stay refused.', now())
ON CONFLICT (key) DO NOTHING;
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    EXECUTE $reg$
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('security.private_destinations', 'security', 'object', '{"rows": []}'::jsonb, 'admin_save_setting', '/settings/security/private-destinations', 'Private destinations (migration 9999995): admin-approved on-premise hosts/CIDRs, port, connector kinds, CA PEM, owner and expiry for outbound connectors. Empty by default; metadata/link-local always refused.', 'private destinations (9999995): key seeded by this carrier, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["rows"]}'::jsonb, '{"control":"json","section":"security","label_en":"Private destinations","label_ar":"الوجهات الخاصة","order":95}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/security/private-destinations","en":"Private destinations screen","ar":"شاشة الوجهات الخاصة"},{"surface":"api","route":"erp","en":"ERP outbound transport","ar":"نقل ERP الصادر"},{"surface":"api","route":"otel","en":"OTel collector transport","ar":"نقل مجمّع OTel"},{"surface":"api","route":"jira","en":"Jira sync transport","ar":"نقل مزامنة Jira"},{"surface":"api","route":"itsm/integration","en":"ITSM and integration-framework transport","ar":"نقل ITSM وإطار التكامل"},{"surface":"api","route":"oidc","en":"OIDC/SAML identity provider transport","ar":"نقل مزود هوية OIDC/SAML"},{"surface":"api","route":"ai","en":"AI model endpoint transport","ar":"نقل نقطة نموذج AI"},{"surface":"api","route":"mail","en":"On-premise mail hosts (retires MAIL_HOST_ALLOWLIST)","ar":"مضيفات بريد داخلية (تتقاعد MAIL_HOST_ALLOWLIST)"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
    $reg$;
  END IF;
END $$;
