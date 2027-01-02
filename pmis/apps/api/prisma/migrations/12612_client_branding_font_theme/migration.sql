-- 12612: Client branding (white-label) gains the client font and the client default theme
-- (Settings > Client Setup > Branding, contract 0.15.12612; extends migration 10860).
--
-- WHY. The white-label fingerprint of 10860 carried the client name, logo, primary/accent colours and the
-- surfaces, but not the two remaining identity choices a client asks for at installation: its font and whether
-- the system opens light or dark for its people. Both are settings only: the admin picks them on the same
-- branding screen, saves with a reason, step-up and If-Match, and the same audit row records before/after.
-- No code change is needed at activation time and nothing activates by itself: font_family 'default' and
-- default_theme 'user' are the built-in behaviour exactly as before.
--
-- WHAT THIS ADDS. Two fields inside the existing guarded setting client.branding (no new table, key,
-- permission or role):
--   font_family   'default' | 'arabic_first' | 'system' | 'serif'  (curated stacks shipped with the product;
--                 no external font is ever fetched, so activation works offline and leaks nothing)
--   default_theme 'user' | 'light' | 'dark' | 'system'  (the theme a person with no choice of their own
--                 starts in; an explicit personal choice always wins)
-- client_branding_value() and admin_set_client_branding() are replaced with the 10860 bodies plus these two
-- fields: a stored value without them reads as the defaults, a write without them stores the defaults (old
-- clients keep working), and an unknown value is refused (422 wfe_err1) in the database as in the API.
-- client_branding_public() and client_setup_state() already return client_branding_value(), so the sign-in
-- page and the app receive the new fields with no further door. Resetting to the built-in look is the same
-- audited save with enabled=false and the defaults; the product name and logo are never rewritten here.
-- Lexicographic order: 12612 replays after 10860_client_setup (the functions it replaces) on a fresh
-- database and before the 99xx sweeps, which stay final. Mirror:
-- apps/api/prisma/migrations/12612_client_branding_font_theme/migration.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

-- The stored branding value, made safe: a wrong shape reads as off with empty fields and the defaults.
CREATE OR REPLACE FUNCTION client_branding_value() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'client.branding';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  RETURN jsonb_build_object(
    'enabled', coalesce(jsonb_typeof(v -> 'enabled') = 'boolean' AND (v ->> 'enabled')::boolean, false),
    'client_name', CASE WHEN jsonb_typeof(v -> 'client_name') = 'string' THEN left(v ->> 'client_name', 60) ELSE '' END,
    'short_name', CASE WHEN jsonb_typeof(v -> 'short_name') = 'string' THEN left(v ->> 'short_name', 24) ELSE '' END,
    'primary_color', CASE WHEN v ->> 'primary_color' ~ '^#[0-9A-Fa-f]{6}$' THEN lower(v ->> 'primary_color') ELSE '' END,
    'accent_color', CASE WHEN v ->> 'accent_color' ~ '^#[0-9A-Fa-f]{6}$' THEN lower(v ->> 'accent_color') ELSE '' END,
    'font_family', CASE WHEN v ->> 'font_family' IN ('default', 'arabic_first', 'system', 'serif') THEN v ->> 'font_family' ELSE 'default' END,
    'default_theme', CASE WHEN v ->> 'default_theme' IN ('user', 'light', 'dark', 'system') THEN v ->> 'default_theme' ELSE 'user' END,
    'show_on_login', coalesce(jsonb_typeof(v -> 'show_on_login') <> 'boolean' OR (v ->> 'show_on_login')::boolean, true),
    'show_in_app', coalesce(jsonb_typeof(v -> 'show_in_app') <> 'boolean' OR (v ->> 'show_in_app')::boolean, true),
    'show_in_reports', coalesce(jsonb_typeof(v -> 'show_in_reports') <> 'boolean' OR (v ->> 'show_in_reports')::boolean, true),
    'show_in_emails', coalesce(jsonb_typeof(v -> 'show_in_emails') <> 'boolean' OR (v ->> 'show_in_emails')::boolean, true),
    'footer_text', CASE WHEN jsonb_typeof(v -> 'footer_text') = 'string' THEN left(v ->> 'footer_text', 200) ELSE '' END,
    'support_email', CASE WHEN jsonb_typeof(v -> 'support_email') = 'string' THEN left(v ->> 'support_email', 120) ELSE '' END,
    'website', CASE WHEN jsonb_typeof(v -> 'website') = 'string' THEN left(v ->> 'website', 200) ELSE '' END);
END $$;

CREATE OR REPLACE FUNCTION admin_set_client_branding(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb; clean jsonb; name text; short text; prim text; acc text; foot text; sup text; web text; font text; theme text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN PERFORM public.wfe_err1('/value', 'invalid', 'Send the branding settings.'); END IF;
  name := btrim(coalesce(p_value ->> 'client_name', ''));
  short := btrim(coalesce(p_value ->> 'short_name', ''));
  prim := lower(btrim(coalesce(p_value ->> 'primary_color', '')));
  acc := lower(btrim(coalesce(p_value ->> 'accent_color', '')));
  foot := btrim(coalesce(p_value ->> 'footer_text', ''));
  sup := btrim(coalesce(p_value ->> 'support_email', ''));
  web := btrim(coalesce(p_value ->> 'website', ''));
  font := coalesce(nullif(btrim(coalesce(p_value ->> 'font_family', '')), ''), 'default');
  theme := coalesce(nullif(btrim(coalesce(p_value ->> 'default_theme', '')), ''), 'user');
  IF jsonb_typeof(p_value -> 'enabled') <> 'boolean' THEN PERFORM public.wfe_err1('/enabled', 'invalid', 'Say whether client branding is on.'); END IF;
  IF (p_value ->> 'enabled')::boolean AND char_length(name) < 2 THEN PERFORM public.wfe_err1('/client_name', 'invalid', 'The client name is required while branding is on.'); END IF;
  IF char_length(name) > 60 OR name ~ '[[:cntrl:]]' THEN PERFORM public.wfe_err1('/client_name', 'invalid', 'The client name must be 60 characters at most, without control characters.'); END IF;
  IF char_length(short) > 24 OR short ~ '[[:cntrl:]]' THEN PERFORM public.wfe_err1('/short_name', 'invalid', 'The short name must be 24 characters at most.'); END IF;
  IF prim <> '' AND prim !~ '^#[0-9a-f]{6}$' THEN PERFORM public.wfe_err1('/primary_color', 'invalid', 'Use a colour like #12545c.'); END IF;
  IF acc <> '' AND acc !~ '^#[0-9a-f]{6}$' THEN PERFORM public.wfe_err1('/accent_color', 'invalid', 'Use a colour like #12545c.'); END IF;
  IF font NOT IN ('default', 'arabic_first', 'system', 'serif') THEN PERFORM public.wfe_err1('/font_family', 'invalid', 'Choose the client font: default, arabic_first, system or serif.'); END IF;
  IF theme NOT IN ('user', 'light', 'dark', 'system') THEN PERFORM public.wfe_err1('/default_theme', 'invalid', 'Choose the client default theme: user, light, dark or system.'); END IF;
  IF char_length(foot) > 200 OR foot ~ '[[:cntrl:]]' THEN PERFORM public.wfe_err1('/footer_text', 'invalid', 'The footer text must be 200 characters at most.'); END IF;
  IF sup <> '' AND sup !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN PERFORM public.wfe_err1('/support_email', 'invalid', 'Use a valid support email.'); END IF;
  IF web <> '' AND web !~ '^https?://[^[:space:]]+$' THEN PERFORM public.wfe_err1('/website', 'invalid', 'Use a website address starting with http:// or https://.'); END IF;
  clean := jsonb_build_object(
    'enabled', (p_value ->> 'enabled')::boolean, 'client_name', name, 'short_name', short,
    'primary_color', prim, 'accent_color', acc, 'font_family', font, 'default_theme', theme,
    'show_on_login', coalesce(jsonb_typeof(p_value -> 'show_on_login') = 'boolean' AND (p_value ->> 'show_on_login')::boolean, true),
    'show_in_app', coalesce(jsonb_typeof(p_value -> 'show_in_app') = 'boolean' AND (p_value ->> 'show_in_app')::boolean, true),
    'show_in_reports', coalesce(jsonb_typeof(p_value -> 'show_in_reports') = 'boolean' AND (p_value ->> 'show_in_reports')::boolean, true),
    'show_in_emails', coalesce(jsonb_typeof(p_value -> 'show_in_emails') = 'boolean' AND (p_value ->> 'show_in_emails')::boolean, true),
    'footer_text', foot, 'support_email', sup, 'website', web);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('client.branding', clean, '10860/12612: client branding (white-label) of Settings > Client Setup. Changed only through admin_set_client_branding.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'client.branding' FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('client.branding') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.client_branding_value();
  IF before = clean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the client branding settings.'));
  END IF;
  -- The client name lives only in client.branding; ui.product_name (0920) is never written here, so a
  -- surface switched off (or branding off, or a reset to the defaults) shows the product name again exactly.
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'client.branding';
  PERFORM public.log_audit_write('client_branding_update', 'setting', 'client.branding', before, clean, btrim(p_reason));
  RETURN public.client_setup_state();
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['client_branding_value()', 'admin_set_client_branding(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_set_client_branding(jsonb, text, integer) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('client_branding_font_theme_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'client.branding',
          'fields', jsonb_build_array('font_family', 'default_theme'),
          'font_family', jsonb_build_array('default', 'arabic_first', 'system', 'serif'),
          'default_theme', jsonb_build_array('user', 'light', 'dark', 'system'),
          'write', 'admin_set_client_branding', 'audit', 'client_branding_update'),
        'Client branding gains the client font and default theme from Settings > Client Setup (migration 12612).');
