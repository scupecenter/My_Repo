-- 9993_security_host_allowlist_settings (item 253): the private-host allowlists of the Ask model
-- guard and the mailbox guard move from environment variables (ASK_MODEL_HOST_ALLOWLIST /
-- MAIL_HOST_ALLOWLIST) into Settings. Two settings_registry keys, both array kind, default []
-- (empty = OFF: no private host is allowlisted until a System Admin saves one), global scope,
-- written through the one write door admin_save_setting with reason, If-Match, step-up and
-- confirmation declared in audit_policy, so every change is audited. The screen is
-- Settings > Security > Host allowlists. Connection pinning is unchanged: an allowlisted host
-- still resolves once and the connection is pinned to the validated addresses.
-- Mirror: db/sql/9993_security_host_allowlist_settings.sql (byte-identical).
-- 9993 was the one free 99xx number on main 6ee71fd69f71 and in the reservation registry;
-- it sorts after the settings registry (9639) and its engine (9640) and before the 9997
-- policy sweep and the 9998 definer patch in lexicographic order.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('security.ask_model_host_allowlist', 'security', 'array', '[]'::jsonb, 'admin_save_setting', '/settings/security/host-allowlists',
   'Exact private/on-prem hosts the Ask model guard may reach (item 253). Empty (the default) allowlists nothing; the environment variable is no longer read.',
   'security host allowlist settings (9993): key declared with empty default, written through admin_save_setting', now(), ARRAY['global'], '{}'::jsonb,
   '{"control":"json","section":"security/host-allowlists","label_en":"Ask model private-host allowlist","label_ar":"قائمة مضيفي نموذج Ask الخاصين المسموحين","order":10}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/security/host-allowlists","en":"Host allowlists settings screen","ar":"شاشة إعدادات قوائم المضيفين المسموحين"},{"surface":"api","route":"/ask","en":"Ask model outbound SSRF guard","ar":"حارس الاتصال الصادر لنموذج Ask"}]'::jsonb),
  ('security.mail_host_allowlist', 'security', 'array', '[]'::jsonb, 'admin_save_setting', '/settings/security/host-allowlists',
   'Exact private/on-prem mail hosts (EWS/IMAP/SMTP) the mailbox guard may reach (item 253). Empty (the default) allowlists nothing; the environment variable is no longer read.',
   'security host allowlist settings (9993): key declared with empty default, written through admin_save_setting', now(), ARRAY['global'], '{}'::jsonb,
   '{"control":"json","section":"security/host-allowlists","label_en":"Mail private-host allowlist","label_ar":"قائمة مضيفي البريد الخاصين المسموحين","order":20}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/security/host-allowlists","en":"Host allowlists settings screen","ar":"شاشة إعدادات قوائم المضيفين المسموحين"},{"surface":"api","route":"/mailbox","en":"Mailbox outbound SSRF guard","ar":"حارس الاتصال الصادر لصندوق البريد"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- The narrow reader the guards use: one of the two allowlist keys only, the stored global
-- value or the declared empty default. A signed-in actor is required; the list itself is
-- not a secret, and no other settings key can be read through this door.
CREATE OR REPLACE FUNCTION public.security_host_allowlist(p_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_key NOT IN ('security.ask_model_host_allowlist', 'security.mail_host_allowlist') THEN
    RAISE EXCEPTION 'not a host allowlist key' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT value INTO v FROM public.settings WHERE key = p_key;
  IF v IS NULL OR jsonb_typeof(v) <> 'array' THEN
    RETURN '[]'::jsonb;
  END IF;
  RETURN v;
END $$;

DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION public.security_host_allowlist(text) OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.security_host_allowlist(text) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.security_host_allowlist(text) TO pmis_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.security_host_allowlist(text) TO pmis_app';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.security_host_allowlist(text) TO sham_app';
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('security_host_allowlist_settings_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9993, 'registered', 2),
        'The Ask and mail private-host allowlists registered in Settings, empty by default (migration 9993, item 253).');
