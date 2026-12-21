-- 10860: Client Setup (Settings > Client Setup): client branding (white-label) and the trial period, both admin settings, off by default (contract 0.15.10860).
--
-- WHY. At installation the admin gives the client its own fingerprint once: client name, logo and colours shown on the sign-in page, in the
-- app, in reports and in emails. Display layer only: the internal identifier never changes and is never shown. The logo itself stays the
-- existing workspace logo (ui_assets 'logo', migration 0243), the design themes stay ui.identity (0130) and the product name stays
-- ui.product_name (0920): the client name is stored separately in client.branding and replaces the product name only on the surfaces
-- switched on, so turning a surface (or branding) off restores the product name exactly and never rewrites it.
-- The trial period is settings only, no separate system: the admin enables it, sets the duration, the demo data choice, what the trial
-- client sees (banner, audience) and what happens at expiry: read_only refuses writes and block_signin refuses sign-in and existing
-- sessions (a System Admin is always exempt, so the setting can always be reached and changed). Nothing activates by itself.
--
-- WHAT THIS ADDS.
--   1. The guarded settings client.branding and client.trial (settings_guarded_keys, 0072), both off by default.
--   2. client_branding_public(): the no-session read for the sign-in page (enabled, names, colours, surface flags, footer, support,
--      website, and the logo version when the logo may show on login), served only while branding is on AND may show on login;
--      otherwise the minimal {enabled: false, version}, so no client field reaches an unauthenticated caller the admin hid it from.
--      An organization label only, nothing about people. Signed-in surfaces read the branding from client_setup_state() instead.
--   3. client_setup_state(): the signed-in read (branding + trial + derived trial status + versions + can_edit). While the trial
--      audience is admins, a caller without the settings read (System Admin, or an all-regions settings delegate) gets the trial
--      redacted to the disabled defaults; the branding stays readable so the in-app fingerprint keeps working for everyone.
--   4. client_trial_status(): the light signed-in read for the trial banner, with the same admins-audience redaction server-side.
--   5. admin_set_client_branding / admin_set_client_trial: System Admin or an all-regions delegate of `settings` edit, a reason of 3+
--      characters, If-Match on the setting version, validated values (422 wfe_err1), invalid_transition when nothing changes, one audit
--      row each (client_branding_update / client_trial_update) with before and after. Enabling the trial with no start date starts it now.
-- No new table, no permission key, no role or grant change beyond the function EXECUTE grants below. Additive: nothing changes until an
-- admin saves in Settings > Client Setup.

SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
GRANT SELECT ON ui_assets TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('client.branding',
        '{"enabled": false, "client_name": "", "short_name": "", "primary_color": "", "accent_color": "", "show_on_login": true, "show_in_app": true, "show_in_reports": true, "show_in_emails": true, "footer_text": "", "support_email": "", "website": ""}'::jsonb,
        '10860: client branding (white-label) of Settings > Client Setup {enabled, client_name, short_name, primary_color, accent_color, show_on_login, show_in_app, show_in_reports, show_in_emails, footer_text, support_email, website}. Changed only through admin_set_client_branding.', now()),
       ('client.trial',
        '{"enabled": false, "duration_days": 30, "started_at": null, "demo_data": "none", "demo_seeded_at": null, "show_banner": true, "banner_text": "", "warn_days": 7, "expiry_behaviour": "notify_only", "visible_to": "all"}'::jsonb,
        '10860: trial period of Settings > Client Setup {enabled, duration_days, started_at, demo_data, demo_seeded_at, show_banner, banner_text, warn_days, expiry_behaviour, visible_to}. Changed only through admin_set_client_trial.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_client_branding ON settings;
DROP TRIGGER IF EXISTS b_settings_client_branding_update ON settings;
DROP TRIGGER IF EXISTS b_settings_client_branding_delete ON settings;
CREATE TRIGGER b_settings_client_branding BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'client.branding') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_client_branding_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'client.branding' OR NEW.key = 'client.branding') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_client_branding_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'client.branding') EXECUTE FUNCTION settings_guarded_keys();
DROP TRIGGER IF EXISTS b_settings_client_trial ON settings;
DROP TRIGGER IF EXISTS b_settings_client_trial_update ON settings;
DROP TRIGGER IF EXISTS b_settings_client_trial_delete ON settings;
CREATE TRIGGER b_settings_client_trial BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'client.trial') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_client_trial_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'client.trial' OR NEW.key = 'client.trial') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_client_trial_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'client.trial') EXECUTE FUNCTION settings_guarded_keys();

-- The stored branding value, made safe: a wrong shape reads as off with empty fields.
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
    'show_on_login', coalesce(jsonb_typeof(v -> 'show_on_login') <> 'boolean' OR (v ->> 'show_on_login')::boolean, true),
    'show_in_app', coalesce(jsonb_typeof(v -> 'show_in_app') <> 'boolean' OR (v ->> 'show_in_app')::boolean, true),
    'show_in_reports', coalesce(jsonb_typeof(v -> 'show_in_reports') <> 'boolean' OR (v ->> 'show_in_reports')::boolean, true),
    'show_in_emails', coalesce(jsonb_typeof(v -> 'show_in_emails') <> 'boolean' OR (v ->> 'show_in_emails')::boolean, true),
    'footer_text', CASE WHEN jsonb_typeof(v -> 'footer_text') = 'string' THEN left(v ->> 'footer_text', 200) ELSE '' END,
    'support_email', CASE WHEN jsonb_typeof(v -> 'support_email') = 'string' THEN left(v ->> 'support_email', 120) ELSE '' END,
    'website', CASE WHEN jsonb_typeof(v -> 'website') = 'string' THEN left(v ->> 'website', 200) ELSE '' END);
END $$;

-- The stored trial value, made safe: a wrong shape reads as off with the defaults.
CREATE OR REPLACE FUNCTION client_trial_value() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; started timestamptz; seeded timestamptz;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'client.trial';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  BEGIN started := (v ->> 'started_at')::timestamptz; EXCEPTION WHEN others THEN started := NULL; END;
  BEGIN seeded := (v ->> 'demo_seeded_at')::timestamptz; EXCEPTION WHEN others THEN seeded := NULL; END;
  RETURN jsonb_build_object(
    'enabled', coalesce(jsonb_typeof(v -> 'enabled') = 'boolean' AND (v ->> 'enabled')::boolean, false),
    'duration_days', CASE WHEN jsonb_typeof(v -> 'duration_days') = 'number' THEN least(365, greatest(1, (v ->> 'duration_days')::integer)) ELSE 30 END,
    'started_at', CASE WHEN started IS NULL THEN 'null'::jsonb ELSE to_jsonb(started) END,
    'demo_data', CASE WHEN v ->> 'demo_data' IN ('none', 'sample', 'full') THEN v ->> 'demo_data' ELSE 'none' END,
    'demo_seeded_at', CASE WHEN seeded IS NULL THEN 'null'::jsonb ELSE to_jsonb(seeded) END,
    'show_banner', coalesce(jsonb_typeof(v -> 'show_banner') <> 'boolean' OR (v ->> 'show_banner')::boolean, true),
    'banner_text', CASE WHEN jsonb_typeof(v -> 'banner_text') = 'string' THEN left(v ->> 'banner_text', 200) ELSE '' END,
    'warn_days', CASE WHEN jsonb_typeof(v -> 'warn_days') = 'number' THEN least(90, greatest(0, (v ->> 'warn_days')::integer)) ELSE 7 END,
    'expiry_behaviour', CASE WHEN v ->> 'expiry_behaviour' IN ('notify_only', 'read_only', 'block_signin') THEN v ->> 'expiry_behaviour' ELSE 'notify_only' END,
    'visible_to', CASE WHEN v ->> 'visible_to' IN ('all', 'admins') THEN v ->> 'visible_to' ELSE 'all' END);
END $$;

-- May the signed-in actor read the trial at all? Everyone while the audience is all; while it is admins, only the System Admin
-- or an all-regions delegate of the settings read/edit (the same settings permission that opens Settings > Client Setup).
CREATE OR REPLACE FUNCTION client_trial_visible_to_actor(v jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF coalesce(v ->> 'visible_to', 'all') <> 'admins' THEN RETURN true; END IF;
  RETURN coalesce(public.app_actor_is_system_admin(), false)
    OR (coalesce(public.app_actor_is_admin('settings', 'view') OR public.app_actor_is_admin('settings', 'edit'), false)
        AND public.app_actor_region_filter('settings', 'view') IS NULL)
    OR (coalesce(public.app_actor_is_admin('settings', 'edit'), false)
        AND public.app_actor_region_filter('settings', 'edit') IS NULL)
    OR (coalesce(public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit'), false)
        AND public.app_actor_region_filter('admin.settings', 'view') IS NULL);
END $$;

-- The trial as a caller outside its audience sees it: the disabled defaults, no dates, banner text, demo or expiry detail.
CREATE OR REPLACE FUNCTION client_trial_redacted() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'enabled', false, 'duration_days', 30, 'started_at', 'null'::jsonb, 'demo_data', 'none',
    'demo_seeded_at', 'null'::jsonb, 'show_banner', false, 'banner_text', '', 'warn_days', 7,
    'expiry_behaviour', 'notify_only', 'visible_to', 'admins', 'status', 'disabled',
    'ends_at', 'null'::jsonb, 'days_remaining', 'null'::jsonb);
$$;

-- The derived trial status: disabled, not_started, active, expiring (inside warn_days) or expired, with the end and the days left.
CREATE OR REPLACE FUNCTION client_trial_status() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb := public.client_trial_value(); started timestamptz; ends timestamptz; days_left integer; st text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.client_trial_visible_to_actor(v) THEN RETURN public.client_trial_redacted(); END IF;
  started := (v ->> 'started_at')::timestamptz;
  IF NOT (v ->> 'enabled')::boolean THEN st := 'disabled';
  ELSIF started IS NULL THEN st := 'not_started';
  ELSE
    ends := started + make_interval(days => (v ->> 'duration_days')::integer);
    days_left := ceil(extract(epoch FROM ends - clock_timestamp()) / 86400)::integer;
    IF clock_timestamp() >= ends THEN st := 'expired'; days_left := 0;
    ELSIF days_left <= (v ->> 'warn_days')::integer THEN st := 'expiring';
    ELSE st := 'active'; END IF;
  END IF;
  RETURN v || jsonb_build_object(
    'status', st,
    'ends_at', CASE WHEN ends IS NULL THEN 'null'::jsonb ELSE to_jsonb(ends) END,
    'days_remaining', CASE WHEN days_left IS NULL THEN 'null'::jsonb ELSE to_jsonb(days_left) END);
END $$;

-- What an expired trial does to this user: '' (nothing), 'read_only' or 'block_signin'. A System Admin is always
-- exempt so the trial setting stays reachable; notify_only and a trial that has not expired enforce nothing.
CREATE OR REPLACE FUNCTION client_trial_enforcement(p_user uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb := public.client_trial_value(); started timestamptz;
BEGIN
  IF p_user IS NULL OR coalesce(public.app_user_is_system_admin(p_user), false) THEN RETURN ''; END IF;
  IF NOT (v ->> 'enabled')::boolean OR (v ->> 'expiry_behaviour') NOT IN ('read_only', 'block_signin') THEN RETURN ''; END IF;
  started := (v ->> 'started_at')::timestamptz;
  IF started IS NULL OR clock_timestamp() < started + make_interval(days => (v ->> 'duration_days')::integer) THEN RETURN ''; END IF;
  RETURN v ->> 'expiry_behaviour';
END $$;

-- The client fingerprint appended to every outbound email while branding is on and may show in emails:
-- client name, short name, footer text, support email and website, one per line; '' while off or hidden.
CREATE OR REPLACE FUNCTION client_branding_email_footer() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb := public.client_branding_value(); lines text[];
BEGIN
  IF NOT (v ->> 'enabled')::boolean OR NOT (v ->> 'show_in_emails')::boolean THEN RETURN ''; END IF;
  SELECT array_agg(x) INTO lines FROM unnest(ARRAY[
    btrim(v ->> 'client_name'), btrim(v ->> 'short_name'), btrim(v ->> 'footer_text'),
    btrim(v ->> 'support_email'), btrim(v ->> 'website')]) AS x WHERE x <> '';
  RETURN coalesce(array_to_string(lines, chr(10)), '');
END $$;

-- The no-session read of the sign-in page: the client fingerprint only while branding is on and may show on login.
CREATE OR REPLACE FUNCTION client_branding_public() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb := public.client_branding_value(); a public.ui_assets%ROWTYPE; logo jsonb := 'null'::jsonb;
BEGIN
  -- The public door serves the fingerprint only while branding is on and may show on login; with show_on_login off the
  -- unauthenticated caller gets nothing but the version (name, support email, website and footer stay behind sign-in).
  IF NOT (v ->> 'enabled')::boolean OR NOT (v ->> 'show_on_login')::boolean THEN
    RETURN jsonb_build_object('enabled', false, 'version', public.settings_etag('client.branding'));
  END IF;
  SELECT * INTO a FROM public.ui_assets WHERE key = 'logo' AND enabled AND show_on_login;
  IF a.key IS NOT NULL THEN logo := jsonb_build_object('version', a.version, 'mime', a.mime); END IF;
  RETURN v || jsonb_build_object('logo', logo, 'version', public.settings_etag('client.branding'));
END $$;

CREATE OR REPLACE FUNCTION client_setup_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE b public.settings%ROWTYPE; t public.settings%ROWTYPE; trial_visible boolean;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  trial_visible := public.client_trial_visible_to_actor(public.client_trial_value());
  SELECT * INTO b FROM public.settings WHERE key = 'client.branding';
  SELECT * INTO t FROM public.settings WHERE key = 'client.trial';
  RETURN jsonb_build_object(
    'branding', public.client_branding_value() || jsonb_build_object(
      'logo', coalesce(public.ui_asset_state('logo'), 'null'::jsonb),
      'updated_at', CASE WHEN b.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(b.updated_at) END,
      'updated_by', coalesce(public.wfe_user_ref(b.updated_by), 'null'::jsonb),
      'version', public.settings_etag('client.branding')),
    'trial', public.client_trial_status() || jsonb_build_object(
      'updated_at', CASE WHEN NOT trial_visible OR t.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(t.updated_at) END,
      'updated_by', CASE WHEN trial_visible THEN coalesce(public.wfe_user_ref(t.updated_by), 'null'::jsonb) ELSE 'null'::jsonb END,
      'version', public.settings_etag('client.trial')),
    'can_edit', coalesce(public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL, false));
END $$;

CREATE OR REPLACE FUNCTION admin_set_client_branding(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb; clean jsonb; name text; short text; prim text; acc text; foot text; sup text; web text;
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
  IF jsonb_typeof(p_value -> 'enabled') <> 'boolean' THEN PERFORM public.wfe_err1('/enabled', 'invalid', 'Say whether client branding is on.'); END IF;
  IF (p_value ->> 'enabled')::boolean AND char_length(name) < 2 THEN PERFORM public.wfe_err1('/client_name', 'invalid', 'The client name is required while branding is on.'); END IF;
  IF char_length(name) > 60 OR name ~ '[[:cntrl:]]' THEN PERFORM public.wfe_err1('/client_name', 'invalid', 'The client name must be 60 characters at most, without control characters.'); END IF;
  IF char_length(short) > 24 OR short ~ '[[:cntrl:]]' THEN PERFORM public.wfe_err1('/short_name', 'invalid', 'The short name must be 24 characters at most.'); END IF;
  IF prim <> '' AND prim !~ '^#[0-9a-f]{6}$' THEN PERFORM public.wfe_err1('/primary_color', 'invalid', 'Use a colour like #12545c.'); END IF;
  IF acc <> '' AND acc !~ '^#[0-9a-f]{6}$' THEN PERFORM public.wfe_err1('/accent_color', 'invalid', 'Use a colour like #12545c.'); END IF;
  IF char_length(foot) > 200 OR foot ~ '[[:cntrl:]]' THEN PERFORM public.wfe_err1('/footer_text', 'invalid', 'The footer text must be 200 characters at most.'); END IF;
  IF sup <> '' AND sup !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN PERFORM public.wfe_err1('/support_email', 'invalid', 'Use a valid support email.'); END IF;
  IF web <> '' AND web !~ '^https?://[^[:space:]]+$' THEN PERFORM public.wfe_err1('/website', 'invalid', 'Use a website address starting with http:// or https://.'); END IF;
  clean := jsonb_build_object(
    'enabled', (p_value ->> 'enabled')::boolean, 'client_name', name, 'short_name', short,
    'primary_color', prim, 'accent_color', acc,
    'show_on_login', coalesce(jsonb_typeof(p_value -> 'show_on_login') = 'boolean' AND (p_value ->> 'show_on_login')::boolean, true),
    'show_in_app', coalesce(jsonb_typeof(p_value -> 'show_in_app') = 'boolean' AND (p_value ->> 'show_in_app')::boolean, true),
    'show_in_reports', coalesce(jsonb_typeof(p_value -> 'show_in_reports') = 'boolean' AND (p_value ->> 'show_in_reports')::boolean, true),
    'show_in_emails', coalesce(jsonb_typeof(p_value -> 'show_in_emails') = 'boolean' AND (p_value ->> 'show_in_emails')::boolean, true),
    'footer_text', foot, 'support_email', sup, 'website', web);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('client.branding', clean, '10860: client branding (white-label) of Settings > Client Setup. Changed only through admin_set_client_branding.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'client.branding' FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('client.branding') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.client_branding_value();
  IF before = clean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the client branding settings.'));
  END IF;
  -- The client name lives only in client.branding; ui.product_name (0920) is never written here, so a
  -- surface switched off (or branding off) shows the product name again exactly as it was.
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'client.branding';
  PERFORM public.log_audit_write('client_branding_update', 'setting', 'client.branding', before, clean, btrim(p_reason));
  RETURN public.client_setup_state();
END $$;

CREATE OR REPLACE FUNCTION admin_set_client_trial(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb; clean jsonb; dur integer; warn integer; banner text; started timestamptz; seeded timestamptz;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN PERFORM public.wfe_err1('/value', 'invalid', 'Send the trial settings.'); END IF;
  IF jsonb_typeof(p_value -> 'enabled') <> 'boolean' THEN PERFORM public.wfe_err1('/enabled', 'invalid', 'Say whether the trial period is on.'); END IF;
  dur := CASE WHEN jsonb_typeof(p_value -> 'duration_days') = 'number' THEN (p_value ->> 'duration_days')::integer ELSE NULL END;
  IF dur IS NULL OR dur < 1 OR dur > 365 THEN PERFORM public.wfe_err1('/duration_days', 'invalid', 'The trial duration must be 1 to 365 days.'); END IF;
  warn := CASE WHEN jsonb_typeof(p_value -> 'warn_days') = 'number' THEN (p_value ->> 'warn_days')::integer ELSE NULL END;
  IF warn IS NULL OR warn < 0 OR warn > 90 THEN PERFORM public.wfe_err1('/warn_days', 'invalid', 'The warning window must be 0 to 90 days.'); END IF;
  IF coalesce(p_value ->> 'demo_data', '') NOT IN ('none', 'sample', 'full') THEN PERFORM public.wfe_err1('/demo_data', 'invalid', 'Choose the demo data: none, sample or full.'); END IF;
  IF coalesce(p_value ->> 'expiry_behaviour', '') NOT IN ('notify_only', 'read_only', 'block_signin') THEN PERFORM public.wfe_err1('/expiry_behaviour', 'invalid', 'Choose what happens at expiry.'); END IF;
  IF coalesce(p_value ->> 'visible_to', '') NOT IN ('all', 'admins') THEN PERFORM public.wfe_err1('/visible_to', 'invalid', 'Choose who sees the trial banner.'); END IF;
  banner := btrim(coalesce(p_value ->> 'banner_text', ''));
  IF char_length(banner) > 200 OR banner ~ '[[:cntrl:]]' THEN PERFORM public.wfe_err1('/banner_text', 'invalid', 'The banner text must be 200 characters at most.'); END IF;
  BEGIN started := (p_value ->> 'started_at')::timestamptz; EXCEPTION WHEN others THEN PERFORM public.wfe_err1('/started_at', 'invalid', 'Use a valid start date.'); END;
  BEGIN seeded := (p_value ->> 'demo_seeded_at')::timestamptz; EXCEPTION WHEN others THEN seeded := NULL; END;
  before := public.client_trial_value();
  -- Enabling with no start date starts the trial now; the stored start never moves on its own afterwards.
  IF (p_value ->> 'enabled')::boolean AND started IS NULL THEN
    started := coalesce((before ->> 'started_at')::timestamptz, clock_timestamp());
  END IF;
  clean := jsonb_build_object(
    'enabled', (p_value ->> 'enabled')::boolean, 'duration_days', dur,
    'started_at', CASE WHEN started IS NULL THEN 'null'::jsonb ELSE to_jsonb(started) END,
    'demo_data', p_value ->> 'demo_data',
    'demo_seeded_at', CASE WHEN seeded IS NULL THEN 'null'::jsonb ELSE to_jsonb(seeded) END,
    'show_banner', coalesce(jsonb_typeof(p_value -> 'show_banner') = 'boolean' AND (p_value ->> 'show_banner')::boolean, true),
    'banner_text', banner, 'warn_days', warn,
    'expiry_behaviour', p_value ->> 'expiry_behaviour', 'visible_to', p_value ->> 'visible_to');
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('client.trial', clean, '10860: trial period of Settings > Client Setup. Changed only through admin_set_client_trial.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'client.trial' FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('client.trial') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF before = clean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the trial settings.'));
  END IF;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'client.trial';
  PERFORM public.log_audit_write('client_trial_update', 'setting', 'client.trial', before, clean, btrim(p_reason));
  RETURN public.client_setup_state();
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['client_branding_value()', 'client_trial_value()', 'client_trial_visible_to_actor(jsonb)', 'client_trial_redacted()', 'client_trial_status()', 'client_trial_enforcement(uuid)', 'client_branding_email_footer()', 'client_branding_public()', 'client_setup_state()', 'admin_set_client_branding(jsonb,text,integer)', 'admin_set_client_trial(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION client_trial_status(), client_trial_enforcement(uuid), client_branding_email_footer(), client_branding_public(), client_setup_state(),
      admin_set_client_branding(jsonb, text, integer), admin_set_client_trial(jsonb, text, integer) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('client_setup_applied', 'workflow', NULL,
        jsonb_build_object('settings', jsonb_build_array('client.branding', 'client.trial'), 'section', 'client-setup',
          'read', jsonb_build_array('client_setup_state', 'client_branding_public', 'client_trial_status', 'client_trial_enforcement', 'client_branding_email_footer'),
          'write', jsonb_build_array('admin_set_client_branding', 'admin_set_client_trial'),
          'audit', jsonb_build_array('client_branding_update', 'client_trial_update')),
        'Client Setup: client branding and the trial period are admin settings, off by default (migration 10860).');
