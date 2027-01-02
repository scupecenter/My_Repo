-- 99985_security_completion: four security completions in one carrier.
-- Mirror: db/sql/99985_security_completion.sql (kept byte-identical).
--
-- 1. Sensitive settings protection: one permission per sealed secret
--    (secret_permissions + secret_can), a secret inventory that answers
--    has_secret/key-id/times only, and envelope get/put doors so rotation is
--    wired from one screen for every store (transport, AI write keys, mobile
--    push/build secrets, integration vault connections, bounce webhook).
-- 2. Build-trigger hardening: mobile_build_attempts audits every dispatch /
--    exchange / release attempt (refusals are recorded by the API interceptor
--    in its own transaction, because a refusal raised here would roll its own
--    audit row back); token creation gains a per-actor hourly ceiling, a
--    configurable TTL (5-30 minutes) and one live token per platform; the
--    exchange refuses after the configured burst of refused attempts. The
--    token itself stays 32 random bytes, hash-only, single-use (9985).
-- 3. Mail bounce/complaint completion: signed-webhook intake records events
--    once (dedup), writes the suppression list, notifies System Admins, and
--    suppression is enforced before sending twice over — a BEFORE INSERT
--    trigger on mail_outbox (enqueue) and the worker check (claim time).
-- 4. AI human-in-the-loop: enforced in the API policy (ai-hitl-policy.ts);
--    no schema change is needed here.
--
-- Everything is OFF by default: mail.bounce.enabled=false, no suppression
-- exists until a signed event or an admin adds one, and the build guard
-- limits only refuse bursts above the configured ceilings.

CREATE TABLE IF NOT EXISTS public.secret_permissions (
  secret_key text PRIMARY KEY CHECK (secret_key ~ '^[a-z0-9_.-]{1,120}$'),
  module_key text NOT NULL CHECK (module_key ~ '^[a-z0-9_.-]{1,80}$'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
CREATE TABLE IF NOT EXISTS public.secret_store (
  secret_key text PRIMARY KEY CHECK (secret_key ~ '^[a-z0-9_.-]{1,120}$'),
  secret_enc text,
  key_id text,
  rotated_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
CREATE TABLE IF NOT EXISTS public.mail_suppressions (
  address text PRIMARY KEY CHECK (address = lower(address) AND address ~ '^[^@\s]+@[^@\s.]+\.[^@\s]+$'),
  reason text NOT NULL CHECK (reason IN ('hard_bounce', 'soft_bounce', 'complaint', 'dropped', 'manual')),
  provider text NOT NULL DEFAULT 'generic',
  detail text NOT NULL DEFAULT '',
  active boolean NOT NULL DEFAULT true,
  hits integer NOT NULL DEFAULT 1,
  first_at timestamptz NOT NULL DEFAULT now(),
  last_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  released_by uuid,
  released_at timestamptz
);
CREATE TABLE IF NOT EXISTS public.mail_bounce_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('hard_bounce', 'soft_bounce', 'complaint', 'dropped')),
  address text NOT NULL,
  message_id text,
  detail text NOT NULL DEFAULT '',
  dedup_key text NOT NULL UNIQUE CHECK (dedup_key ~ '^[0-9a-f]{64}$'),
  suppressed boolean NOT NULL DEFAULT false,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mail_bounce_events_address_idx ON public.mail_bounce_events (address, received_at DESC);
CREATE TABLE IF NOT EXISTS public.mobile_build_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  door text NOT NULL CHECK (door IN ('dispatch', 'exchange', 'release', 'pat_verify')),
  platform text CHECK (platform IS NULL OR platform IN ('android', 'ios')),
  outcome text NOT NULL CHECK (outcome IN ('ok', 'refused', 'rate_limited')),
  reason_code text NOT NULL DEFAULT '',
  actor_id uuid,
  source_hash text CHECK (source_hash IS NULL OR source_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mobile_build_attempts_door_idx ON public.mobile_build_attempts (door, outcome, created_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['secret_permissions', 'secret_store', 'mail_suppressions', 'mail_bounce_events', 'mobile_build_attempts'] LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_definer ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_definer ON public.%I TO pmis_definer, sham_definer, pmis_reset_owner, sham_reset_owner USING (true) WITH CHECK (true)', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer, sham_definer', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app, pmis_app', t);
    ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
      EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO pmis_reset_owner', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_reset_owner') THEN
      EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO sham_reset_owner', t);
    END IF;
  END LOOP;
END $$;

-- One permission per secret. The defaults are the catalogue screens; an admin
-- may remap a secret to another module in secret_permissions (audited door).
INSERT INTO public.secret_permissions (secret_key, module_key) VALUES
  ('transport.smtp', 'admin.secret_smtp'),
  ('transport.vapid', 'admin.secret_vapid'),
  ('mail.bounce_webhook', 'admin.secret_mail_bounce'),
  ('ai.write.draft_records', 'admin.secret_ai_write'),
  ('ai.write.comments', 'admin.secret_ai_write'),
  ('ai.write.status_moves', 'admin.secret_ai_write'),
  ('ai.write.documents', 'admin.secret_ai_write'),
  ('mobile.push.apns', 'admin.secret_mobile_push'),
  ('mobile.push.fcm', 'admin.secret_mobile_push'),
  ('mobile.push.google_services', 'admin.secret_mobile_push'),
  ('mobile.push.ios_certificate', 'admin.secret_mobile_push'),
  ('mobile.push.ios_profile', 'admin.secret_mobile_push'),
  ('mobile.build.github_token', 'admin.secret_mobile_build'),
  ('mobile.signing', 'admin.secret_mobile_build')
ON CONFLICT (secret_key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.secret_module_for(p_key text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(
    (SELECT module_key FROM public.secret_permissions WHERE secret_key = p_key),
    CASE
      WHEN p_key LIKE 'integrations.%' THEN 'admin.secret_integrations'
      WHEN p_key = 'transport.smtp' THEN 'admin.secret_smtp'
      WHEN p_key = 'transport.vapid' THEN 'admin.secret_vapid'
      WHEN p_key = 'mail.bounce_webhook' THEN 'admin.secret_mail_bounce'
      WHEN p_key LIKE 'ai.write.%' THEN 'admin.secret_ai_write'
      WHEN p_key LIKE 'mobile.push.%' THEN 'admin.secret_mobile_push'
      WHEN p_key LIKE 'mobile.%' THEN 'admin.secret_mobile_build'
      ELSE NULL
    END)
$$;

CREATE OR REPLACE FUNCTION public.secret_can(p_key text, p_action text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE m text := public.secret_module_for(p_key);
BEGIN
  IF m IS NULL OR public.app_actor() IS NULL THEN RETURN false; END IF;
  RETURN coalesce(public.app_actor_is_admin(m, p_action::"PermissionAction"), false)
      OR coalesce(public.app_has_permission(public.app_actor(), m, p_action::"PermissionAction"), false);
END $$;

CREATE OR REPLACE FUNCTION public.secret_permission_set(p_key text, p_module text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF public.secret_module_for(p_key) IS NULL AND p_key NOT LIKE 'integrations.%' THEN
    PERFORM public.wf_err('not_found');
  END IF;
  INSERT INTO public.secret_permissions (secret_key, module_key, updated_by)
  VALUES (p_key, p_module, public.app_actor())
  ON CONFLICT (secret_key) DO UPDATE SET module_key = EXCLUDED.module_key,
    updated_at = now(), updated_by = public.app_actor();
  PERFORM public.log_audit_write('secret_permission_set', 'setting', p_key,
    '{}'::jsonb, jsonb_build_object('module_key', p_module), btrim(p_reason));
  RETURN jsonb_build_object('secret_key', p_key, 'module_key', p_module);
END $$;

-- Inventory: has_secret and times only, filtered to the caller's own secret
-- permissions. A secret the caller may not view is absent, not masked.
CREATE OR REPLACE FUNCTION public.secret_inventory() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE items jsonb := '[]'::jsonb; r record;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('transport.smtp', EXISTS (SELECT 1 FROM public.notification_transport_settings WHERE channel = 'smtp' AND secret_enc IS NOT NULL)),
      ('transport.vapid', EXISTS (SELECT 1 FROM public.notification_transport_settings WHERE channel = 'vapid' AND secret_enc IS NOT NULL)),
      ('mail.bounce_webhook', EXISTS (SELECT 1 FROM public.secret_store WHERE secret_key = 'mail.bounce_webhook' AND secret_enc IS NOT NULL)),
      ('ai.write.draft_records', EXISTS (SELECT 1 FROM public.ai_write_keys WHERE scope = 'draft_records')),
      ('ai.write.comments', EXISTS (SELECT 1 FROM public.ai_write_keys WHERE scope = 'comments')),
      ('ai.write.status_moves', EXISTS (SELECT 1 FROM public.ai_write_keys WHERE scope = 'status_moves')),
      ('ai.write.documents', EXISTS (SELECT 1 FROM public.ai_write_keys WHERE scope = 'documents')),
      ('mobile.push.apns', EXISTS (SELECT 1 FROM public.connect_mobile_push_secrets WHERE provider = 'apns')),
      ('mobile.push.fcm', EXISTS (SELECT 1 FROM public.connect_mobile_push_secrets WHERE provider = 'fcm')),
      ('mobile.push.google_services', EXISTS (SELECT 1 FROM public.connect_mobile_push_secrets WHERE provider = 'google_services')),
      ('mobile.push.ios_certificate', EXISTS (SELECT 1 FROM public.connect_mobile_push_secrets WHERE provider = 'ios_certificate')),
      ('mobile.push.ios_profile', EXISTS (SELECT 1 FROM public.connect_mobile_push_secrets WHERE provider = 'ios_profile')),
      ('mobile.build.github_token', EXISTS (SELECT 1 FROM public.connect_mobile_push_secrets WHERE provider = 'github_token')),
      ('mobile.signing', EXISTS (SELECT 1 FROM public.connect_mobile_signing_secret))
    ) AS t(secret_key, has_secret)
  LOOP
    IF public.secret_can(r.secret_key, 'view') THEN
      items := items || jsonb_build_object('key', r.secret_key, 'has_secret', r.has_secret,
        'module_key', public.secret_module_for(r.secret_key),
        'can_rotate', public.secret_can(r.secret_key, 'edit'));
    END IF;
  END LOOP;
  IF public.secret_can('integrations._', 'view') OR EXISTS (
       SELECT 1 FROM public.secret_permissions WHERE secret_key LIKE 'integrations.%') THEN
    SELECT items || coalesce(jsonb_agg(jsonb_build_object(
             'key', 'integrations.' || c.key, 'has_secret', c.secret_enc IS NOT NULL,
             'module_key', public.secret_module_for('integrations.' || c.key),
             'key_id', c.secret_key_id, 'provider', c.provider, 'rotated_at', c.secret_rotated_at,
             'can_rotate', public.secret_can('integrations.' || c.key, 'edit')) ORDER BY c.key), '[]'::jsonb)
      INTO items
      FROM public.intfw_connections c
     WHERE public.secret_can('integrations.' || c.key, 'view');
  END IF;
  RETURN jsonb_build_object('items', items);
END $$;

-- Envelope doors for rotation. The API unseals and re-seals inside its own
-- process; the envelope crosses only between the database and that process,
-- never to a screen. Each door checks the secret's own edit permission.
CREATE OR REPLACE FUNCTION public.secret_envelope_get(p_key text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v text;
BEGIN
  IF NOT public.secret_can(p_key, 'edit') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You do not hold the permission for this secret.'));
  END IF;
  v := CASE
    WHEN p_key = 'transport.smtp' THEN (SELECT secret_enc FROM public.notification_transport_settings WHERE channel = 'smtp')
    WHEN p_key = 'transport.vapid' THEN (SELECT secret_enc FROM public.notification_transport_settings WHERE channel = 'vapid')
    WHEN p_key = 'mail.bounce_webhook' THEN (SELECT secret_enc FROM public.secret_store WHERE secret_key = p_key)
    WHEN p_key LIKE 'ai.write.%' THEN (SELECT key_enc FROM public.ai_write_keys WHERE scope = substr(p_key, 10))
    WHEN p_key LIKE 'mobile.push.%' THEN (SELECT sealed FROM public.connect_mobile_push_secrets WHERE provider = substr(p_key, 13))
    WHEN p_key = 'mobile.build.github_token' THEN (SELECT sealed FROM public.connect_mobile_push_secrets WHERE provider = 'github_token')
    WHEN p_key LIKE 'integrations.%' THEN (SELECT secret_enc FROM public.intfw_connections WHERE key = substr(p_key, 14))
    ELSE NULL END;
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.secret_envelope_put(p_key text, p_envelope text, p_key_id text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n integer := 0;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.secret_can(p_key, 'edit') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You do not hold the permission for this secret.'));
  END IF;
  IF p_envelope IS NULL OR char_length(p_envelope) < 8 OR char_length(p_envelope) > 200000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The sealed envelope is not valid.'));
  END IF;
  IF p_key IN ('transport.smtp', 'transport.vapid') THEN
    UPDATE public.notification_transport_settings
       SET secret_enc = p_envelope, version = version + 1, updated_at = clock_timestamp(), updated_by = public.app_actor()
     WHERE channel = substr(p_key, 11);
    GET DIAGNOSTICS n = ROW_COUNT;
  ELSIF p_key = 'mail.bounce_webhook' THEN
    INSERT INTO public.secret_store (secret_key, secret_enc, key_id, rotated_at, updated_by)
    VALUES (p_key, p_envelope, p_key_id, now(), public.app_actor())
    ON CONFLICT (secret_key) DO UPDATE SET secret_enc = EXCLUDED.secret_enc, key_id = EXCLUDED.key_id,
      rotated_at = now(), updated_at = now(), updated_by = public.app_actor();
    n := 1;
  ELSIF p_key LIKE 'ai.write.%' THEN
    UPDATE public.ai_write_keys SET key_enc = p_envelope, updated_by = public.app_actor(), updated_at = clock_timestamp()
     WHERE scope = substr(p_key, 10);
    GET DIAGNOSTICS n = ROW_COUNT;
  ELSIF p_key LIKE 'mobile.push.%' OR p_key = 'mobile.build.github_token' THEN
    UPDATE public.connect_mobile_push_secrets SET sealed = p_envelope, updated_by = public.app_actor(), updated_at = now()
     WHERE provider = CASE WHEN p_key = 'mobile.build.github_token' THEN 'github_token' ELSE substr(p_key, 13) END;
    GET DIAGNOSTICS n = ROW_COUNT;
  ELSIF p_key LIKE 'integrations.%' THEN
    UPDATE public.intfw_connections
       SET secret_enc = p_envelope, secret_key_id = coalesce(p_key_id, secret_key_id),
           secret_rotated_at = now(), updated_by = public.app_actor()
     WHERE key = substr(p_key, 14);
    GET DIAGNOSTICS n = ROW_COUNT;
  ELSE
    PERFORM public.wf_err('not_found');
  END IF;
  IF n = 0 THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.log_audit_write('secret_rotated', 'setting', p_key,
    '{}'::jsonb, jsonb_build_object('key_id', p_key_id), btrim(p_reason));
  RETURN jsonb_build_object('key', p_key, 'rotated', true, 'key_id', p_key_id);
END $$;

-- ------------------------------------------------------------ mail bounce
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('mail.bounce', '{"enabled":false,"provider":"generic","suppress_hard_bounce":true,"suppress_complaint":true,"suppress_dropped":true,"soft_bounce_threshold":3,"soft_window_days":7,"notify_admins":true,"exempt_mandatory":true,"suppression_days":0,"rate_limit_per_minute":120}'::jsonb,
   'Mail bounce/complaint webhook and suppression list (99985). Off by default; the signing secret is sealed in secret_store and never shown.', now()),
  ('mobile.build_guard', '{"dispatch_per_hour":10,"exchange_per_15min":20,"release_per_hour":20,"token_ttl_minutes":30,"server_url_allowlist":[],"build_repository":"","pat_expires_at":null}'::jsonb,
   'Mobile build trigger rate limits, one-time token lifetime, server_url allowlist and the one build repository for the fine-grained Actions-only PAT (99985).', now())
ON CONFLICT (key) DO NOTHING;

DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
      ('mail.bounce', 'mail', 'object', '{"enabled":false,"provider":"generic","suppress_hard_bounce":true,"suppress_complaint":true,"suppress_dropped":true,"soft_bounce_threshold":3,"soft_window_days":7,"notify_admins":true,"exempt_mandatory":true,"suppression_days":0,"rate_limit_per_minute":120}'::jsonb,
       'mail_bounce_cfg_save', '/settings/alerts/mail',
       'Mail bounce/complaint webhook (signed), suppression list, admin notification (99985). Off by default; signing secret sealed separately, write-only, rotated from the secrets screen.',
       'security completion (99985): key seeded and declared in the same migration', now(), ARRAY['global'], '{"required_keys":["enabled"]}'::jsonb,
       '{"control":"json","section":"alerts/mail","label_en":"Mail bounce and suppression","label_ar":"ارتداد البريد وقائمة الكبح","order":103}'::jsonb,
       '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
       '[{"surface":"web","route":"/admin/settings/alerts/mail","en":"Mail settings screen","ar":"شاشة إعدادات البريد"}]'::jsonb),
      ('mobile.build_guard', 'mobile', 'object', '{"dispatch_per_hour":10,"exchange_per_15min":20,"release_per_hour":20,"token_ttl_minutes":30,"server_url_allowlist":[],"build_repository":"","pat_expires_at":null}'::jsonb,
       'build_guard_cfg_save', '/settings/alerts/mail',
       'Mobile build trigger limits, server_url allowlist (exact https origins, fail closed when empty), the one build repository and PAT expiry for the fine-grained Actions-only token (99985).',
       'security completion (99985): key seeded and declared in the same migration', now(), ARRAY['global'], '{"required_keys":["dispatch_per_hour"]}'::jsonb,
       '{"control":"json","section":"alerts/mail","label_en":"Build trigger limits","label_ar":"حدود إطلاق البناء","order":104}'::jsonb,
       '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
       '[{"surface":"web","route":"/admin/settings/alerts/mail","en":"Mail settings screen","ar":"شاشة إعدادات البريد"}]'::jsonb)
    ON CONFLICT (key) DO NOTHING;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.mail_bounce_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT '{"enabled":false,"provider":"generic","suppress_hard_bounce":true,"suppress_complaint":true,"suppress_dropped":true,"soft_bounce_threshold":3,"soft_window_days":7,"notify_admins":true,"exempt_mandatory":true,"suppression_days":0,"rate_limit_per_minute":120}'::jsonb
      || coalesce((SELECT value FROM public.settings WHERE key = 'mail.bounce'), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION public.build_guard_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT '{"dispatch_per_hour":10,"exchange_per_15min":20,"release_per_hour":20,"token_ttl_minutes":30,"server_url_allowlist":[],"build_repository":"","pat_expires_at":null}'::jsonb
      || coalesce((SELECT value FROM public.settings WHERE key = 'mobile.build_guard'), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION public.mail_bounce_cfg_save(p_cfg jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE before jsonb := public.mail_bounce_cfg();
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  IF NOT (public.secret_can('mail.bounce_webhook', 'edit')
          OR coalesce(public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction"), false)) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('mail.bounce', p_cfg, 'Mail bounce/complaint webhook and suppression list (99985).', now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = public.app_actor(), updated_at = clock_timestamp();
  PERFORM public.log_audit_write('mail_bounce_cfg_save', 'setting', 'mail.bounce', before, public.mail_bounce_cfg(), btrim(p_reason));
  RETURN public.mail_bounce_cfg() || jsonb_build_object('has_secret',
    EXISTS (SELECT 1 FROM public.secret_store WHERE secret_key = 'mail.bounce_webhook' AND secret_enc IS NOT NULL));
END $$;

CREATE OR REPLACE FUNCTION public.build_guard_cfg_save(p_cfg jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE before jsonb := public.build_guard_cfg(); origin text;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  -- server_url allowlist + the one build repository, validated again here so
  -- no door can store a free-form origin or repository (99985 completion).
  IF p_cfg ? 'server_url_allowlist' THEN
    IF jsonb_typeof(p_cfg -> 'server_url_allowlist') <> 'array'
       OR jsonb_array_length(p_cfg -> 'server_url_allowlist') > 20 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'server_url_allowlist is a list of at most 20 https origins.'));
    END IF;
    FOR origin IN SELECT value #>> '{}' FROM jsonb_array_elements(p_cfg -> 'server_url_allowlist') LOOP
      IF origin !~ '^https://(\[[0-9a-f:]+\]|[a-z0-9.-]+)(:[0-9]{1,5})?$' OR origin LIKE '%..%' THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Every server_url allowlist entry is a bare https origin.'));
      END IF;
    END LOOP;
  END IF;
  IF coalesce(p_cfg ->> 'build_repository', '') <> ''
     AND (p_cfg ->> 'build_repository') !~ '^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]{1,100}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'build_repository is owner/name.'));
  END IF;
  IF NOT (public.secret_can('mobile.build.github_token', 'edit')
          OR coalesce(public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction"), false)) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('mobile.build_guard', p_cfg, 'Mobile build trigger rate limits (99985).', now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = public.app_actor(), updated_at = clock_timestamp();
  PERFORM public.log_audit_write('build_guard_cfg_save', 'setting', 'mobile.build_guard', before, public.build_guard_cfg(), btrim(p_reason));
  RETURN public.build_guard_cfg();
END $$;

-- Server-only: the sealed webhook signing secret, unsealed in the API process
-- to verify signatures. Never returned to a person.
CREATE OR REPLACE FUNCTION public.mail_bounce_secret_for_server() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT secret_enc FROM public.secret_store WHERE secret_key = 'mail.bounce_webhook'
$$;

CREATE OR REPLACE FUNCTION public.mail_is_suppressed(p_address text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((public.mail_bounce_cfg() ->> 'enabled')::boolean, false)
     AND EXISTS (SELECT 1 FROM public.mail_suppressions
                  WHERE address = lower(trim(p_address)) AND active
                    AND (expires_at IS NULL OR expires_at > now()))
$$;

-- Record one verified provider event. Signature verification happens in the
-- API before this door is called; the door is granted to the app role only.
CREATE OR REPLACE FUNCTION public.mail_bounce_record(p_provider text, p_kind text, p_address text,
  p_message_id text, p_detail text, p_dedup text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb := public.mail_bounce_cfg(); addr text := lower(trim(p_address));
  do_suppress boolean := false; soft_count integer; inserted boolean;
BEGIN
  IF coalesce((cfg ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    RETURN jsonb_build_object('recorded', false, 'reason', 'disabled');
  END IF;
  INSERT INTO public.mail_bounce_events (provider, kind, address, message_id, detail, dedup_key)
  VALUES (left(p_provider, 40), p_kind, addr, left(p_message_id, 200), left(coalesce(p_detail, ''), 300), p_dedup)
  ON CONFLICT (dedup_key) DO NOTHING
  RETURNING true INTO inserted;
  IF inserted IS NULL THEN
    RETURN jsonb_build_object('recorded', false, 'duplicate', true);
  END IF;
  do_suppress := CASE p_kind
    WHEN 'hard_bounce' THEN coalesce((cfg ->> 'suppress_hard_bounce')::boolean, true)
    WHEN 'complaint' THEN coalesce((cfg ->> 'suppress_complaint')::boolean, true)
    WHEN 'dropped' THEN coalesce((cfg ->> 'suppress_dropped')::boolean, true)
    ELSE false END;
  IF p_kind = 'soft_bounce' THEN
    SELECT count(*) INTO soft_count FROM public.mail_bounce_events
     WHERE address = addr AND kind = 'soft_bounce'
       AND received_at > now() - make_interval(days => least(greatest(coalesce((cfg ->> 'soft_window_days')::int, 7), 1), 90));
    do_suppress := soft_count >= least(greatest(coalesce((cfg ->> 'soft_bounce_threshold')::int, 3), 1), 100);
  END IF;
  IF do_suppress THEN
    INSERT INTO public.mail_suppressions (address, reason, provider, detail, expires_at)
    VALUES (addr, p_kind, left(p_provider, 40), left(coalesce(p_detail, ''), 300),
      CASE WHEN coalesce((cfg ->> 'suppression_days')::int, 0) > 0
           THEN now() + make_interval(days => (cfg ->> 'suppression_days')::int) END)
    ON CONFLICT (address) DO UPDATE SET reason = EXCLUDED.reason, provider = EXCLUDED.provider,
      detail = EXCLUDED.detail, active = true, hits = public.mail_suppressions.hits + 1,
      last_at = now(), expires_at = EXCLUDED.expires_at, released_by = NULL, released_at = NULL;
    UPDATE public.mail_bounce_events SET suppressed = true WHERE dedup_key = p_dedup;
    -- Queued mail to the address stops now, not at its next retry.
    UPDATE public.mail_outbox SET status = 'suppressed', locked_until = NULL,
      last_error = 'suppressed: ' || p_kind
     WHERE to_address = addr AND status = 'queued';
    IF coalesce((cfg ->> 'notify_admins')::boolean, true) THEN
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
      SELECT DISTINCT gm.user_id, 'in_app'::"NotifyChannel", 'system',
        'An email address was suppressed (' || p_kind || ')',
        'Mail to ' || public.mail_mask(addr) || ' is suppressed. See Mail settings.',
        '/admin/settings/alerts/mail', 'admin.system_log'
      FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
      JOIN public.users x ON x.id = gm.user_id AND x.status = 'active'
      WHERE NOT EXISTS (SELECT 1 FROM public.notifications n
                         WHERE n.kind = 'system' AND n.link = '/admin/settings/alerts/mail'
                           AND n.title LIKE '%' || p_kind || '%'
                           AND n.created_at > now() - interval '1 hour');
    END IF;
  END IF;
  PERFORM public.log_system_write('warn', 'mail', 'mail ' || p_kind || ' recorded',
    jsonb_build_object('kind', p_kind, 'to', public.mail_mask(addr), 'provider', left(p_provider, 40),
      'suppressed', do_suppress), NULL, NULL);
  RETURN jsonb_build_object('recorded', true, 'suppressed', do_suppress, 'address', public.mail_mask(addr));
END $$;

CREATE OR REPLACE FUNCTION public.mail_suppressions_list(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT (public.secret_can('mail.bounce_webhook', 'view') OR public.mail_can_read()) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(row_to_json(s)::jsonb ORDER BY s.last_at DESC) FROM (
      SELECT address, reason, provider, detail, active, hits, first_at, last_at, expires_at
        FROM public.mail_suppressions ORDER BY last_at DESC
       LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) s), '[]'::jsonb),
    'cfg', public.mail_bounce_cfg(),
    'has_secret', EXISTS (SELECT 1 FROM public.secret_store WHERE secret_key = 'mail.bounce_webhook' AND secret_enc IS NOT NULL));
END $$;

CREATE OR REPLACE FUNCTION public.mail_suppression_set(p_address text, p_active boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE addr text := lower(trim(p_address));
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.secret_can('mail.bounce_webhook', 'edit') THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  IF p_active THEN
    INSERT INTO public.mail_suppressions (address, reason, provider, detail)
    VALUES (addr, 'manual', 'manual', left(btrim(p_reason), 300))
    ON CONFLICT (address) DO UPDATE SET active = true, reason = 'manual',
      detail = EXCLUDED.detail, last_at = now(), released_by = NULL, released_at = NULL;
  ELSE
    UPDATE public.mail_suppressions SET active = false, released_by = public.app_actor(), released_at = now()
     WHERE address = addr;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  END IF;
  PERFORM public.log_audit_write(
    CASE WHEN p_active THEN 'mail_suppression_added' ELSE 'mail_suppression_released' END,
    'setting', 'mail.suppression', '{}'::jsonb,
    jsonb_build_object('address', public.mail_mask(addr), 'active', p_active), btrim(p_reason));
  RETURN jsonb_build_object('address', addr, 'active', p_active);
END $$;

CREATE OR REPLACE FUNCTION public.mail_mark_suppressed(p_id uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE m public.mail_outbox%ROWTYPE;
BEGIN
  SELECT * INTO m FROM public.mail_outbox WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR m.status NOT IN ('queued', 'sending') THEN RETURN NULL; END IF;
  UPDATE public.mail_outbox SET status = 'suppressed', locked_until = NULL,
    last_error = 'suppressed: address on the suppression list' WHERE id = p_id;
  PERFORM public.log_system_write('warn', 'mail', 'mail suppressed (suppression list)',
    jsonb_build_object('mail_id', m.id, 'kind', m.kind, 'to', public.mail_mask(m.to_address)), m.to_user_id, NULL);
  RETURN 'suppressed';
END $$;

-- Suppression before enqueue: every producer door writes through mail_outbox,
-- so one trigger covers them all. Mandatory security mail is exempt only
-- while the setting says so.
CREATE OR REPLACE FUNCTION public.mail_outbox_suppression_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb;
BEGIN
  IF NEW.status <> 'queued' THEN RETURN NEW; END IF;
  cfg := public.mail_bounce_cfg();
  IF coalesce((cfg ->> 'enabled')::boolean, false) IS NOT TRUE THEN RETURN NEW; END IF;
  IF coalesce((NEW.source ->> 'mandatory')::boolean, false)
     AND coalesce((cfg ->> 'exempt_mandatory')::boolean, true) THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM public.mail_suppressions
              WHERE address = NEW.to_address AND active
                AND (expires_at IS NULL OR expires_at > now())) THEN
    NEW.status := 'suppressed';
    NEW.last_error := 'suppressed: address on the suppression list';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mail_outbox_suppression_bi ON public.mail_outbox;
CREATE TRIGGER mail_outbox_suppression_bi BEFORE INSERT ON public.mail_outbox
  FOR EACH ROW EXECUTE FUNCTION public.mail_outbox_suppression_guard();

-- ------------------------------------------------------------ build guard
CREATE OR REPLACE FUNCTION public.mobile_build_attempt_record(p_door text, p_platform text,
  p_outcome text, p_reason_code text, p_actor uuid, p_source_hash text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF p_door NOT IN ('dispatch', 'exchange', 'release', 'pat_verify')
     OR p_outcome NOT IN ('ok', 'refused', 'rate_limited') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  INSERT INTO public.mobile_build_attempts (door, platform, outcome, reason_code, actor_id, source_hash)
  VALUES (p_door, CASE WHEN p_platform IN ('android', 'ios') THEN p_platform END,
    p_outcome, left(coalesce(p_reason_code, ''), 80), p_actor,
    CASE WHEN p_source_hash ~ '^[0-9a-f]{64}$' THEN p_source_hash END);
  DELETE FROM public.mobile_build_attempts WHERE created_at < now() - interval '90 days';
  RETURN jsonb_build_object('recorded', true);
END $$;

CREATE OR REPLACE FUNCTION public.mobile_build_attempts_list(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT (public.secret_can('mobile.build.github_token', 'view')
          OR coalesce(public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction"), false)) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(row_to_json(a)::jsonb ORDER BY a.created_at DESC) FROM (
      SELECT door, platform, outcome, reason_code, actor_id, created_at
        FROM public.mobile_build_attempts ORDER BY created_at DESC
       LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) a), '[]'::jsonb),
    'cfg', public.build_guard_cfg());
END $$;

-- Token creation and exchange, hardened in place when the build carrier
-- (9985) is present. 99985 sorts after 9985, so on a fresh database the
-- tables exist; the guard keeps this migration safe on a database where the
-- build carrier has not landed yet (the API interceptor still limits and
-- audits, and this section applies when 99985 replays after 9985).
DO $build$
BEGIN
  IF to_regclass('public.connect_mobile_build_tokens') IS NULL
     OR to_regprocedure('public.mobile_build_config_state()') IS NULL THEN
    RETURN;
  END IF;
  EXECUTE $create$
CREATE OR REPLACE FUNCTION public.mobile_build_token_create(p_token_hash text, p_platform text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $body$
DECLARE cfg jsonb; guard jsonb := public.build_guard_cfg(); ttl integer; recent integer;
BEGIN
  PERFORM public.mobile_require_settings_admin();
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    PERFORM public.wf_err('reason_required', jsonb_build_object('detail', 'A reason is required.'));
  END IF;
  cfg := public.mobile_build_config_state();
  IF coalesce((cfg ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The release build is switched off. Turn it on in Settings > Connect > Mobile first.'));
  END IF;
  SELECT count(*) INTO recent FROM public.connect_mobile_build_tokens
   WHERE created_by = public.app_actor() AND created_at > now() - interval '1 hour';
  IF recent >= least(greatest(coalesce((guard ->> 'dispatch_per_hour')::int, 10), 1), 100) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Too many build dispatches in the last hour. Wait, then try again.'));
  END IF;
  ttl := least(greatest(coalesce((guard ->> 'token_ttl_minutes')::int, 30), 5), 30);
  DELETE FROM public.connect_mobile_build_tokens WHERE expires_at < now() - interval '1 day';
  -- One live token per platform: a new dispatch supersedes an unused one.
  UPDATE public.connect_mobile_build_tokens SET used_at = now()
   WHERE platform = p_platform AND used_at IS NULL AND expires_at > now();
  INSERT INTO public.connect_mobile_build_tokens (token_hash, platform, expires_at, created_by)
  VALUES (p_token_hash, p_platform, now() + make_interval(mins => ttl), public.app_actor());
  PERFORM public.log_audit_write('connect_mobile_build_dispatch', 'setting', 'mobile.build.' || p_platform,
    '{}'::jsonb, jsonb_build_object('platform', p_platform, 'ttl_minutes', ttl), btrim(p_reason));
  RETURN jsonb_build_object('platform', p_platform, 'expires_in_seconds', ttl * 60);
END $body$
$create$;
  EXECUTE $create$
CREATE OR REPLACE FUNCTION public.mobile_build_inventory(
  p_token_hash text, p_platform text, p_repository text, p_workflow_ref text,
  p_ref text, p_run_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $body$
DECLARE cfg jsonb; guard jsonb := public.build_guard_cfg(); v_platform text; v_workflow text; v_ref text; refused integer;
BEGIN
  -- grant-gate: the one-time build token hash plus the verified runner OIDC identity
  -- (repository/workflow/ref/run matched here) are the caller proof; a wrong, expired,
  -- reused or wrong-platform token, or a runner identity that does not match the entered
  -- build configuration, answers the same refusal and reveals nothing. Refused
  -- attempts are audited by the API interceptor (a refusal raised here would roll
  -- its own audit row back); a burst of them closes the door for 15 minutes.
  SELECT count(*) INTO refused FROM public.mobile_build_attempts
   WHERE door = 'exchange' AND outcome IN ('refused', 'rate_limited')
     AND created_at > now() - interval '15 minutes';
  IF refused >= least(greatest(coalesce((guard ->> 'exchange_per_15min')::int, 20), 1), 500) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The build token is not valid.'));
  END IF;
  SELECT s.value INTO cfg FROM public.settings s WHERE s.key = 'mobile.build';
  IF coalesce((cfg ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The build token is not valid.'));
  END IF;
  v_workflow := CASE WHEN p_platform = 'android'
    THEN coalesce(nullif(cfg ->> 'android_workflow', ''), 'mobile-android.yml')
    ELSE coalesce(nullif(cfg ->> 'ios_workflow', ''), 'mobile-ios.yml') END;
  v_ref := coalesce(nullif(cfg ->> 'ref', ''), 'main');
  IF p_repository <> coalesce(cfg ->> 'owner', '') || '/' || coalesce(cfg ->> 'repo', '')
     OR p_ref NOT IN ('refs/heads/' || v_ref, 'refs/tags/' || v_ref)
     OR p_workflow_ref <> p_repository || '/.github/workflows/' || v_workflow || '@' || p_ref
     OR coalesce(p_run_id, '') = ''
     OR EXISTS (SELECT 1 FROM public.connect_mobile_build_tokens WHERE run_id = p_run_id) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The build token is not valid.'));
  END IF;
  BEGIN
    UPDATE public.connect_mobile_build_tokens
       SET used_at = now(), run_id = p_run_id
     WHERE token_hash = p_token_hash AND platform = p_platform
       AND used_at IS NULL AND expires_at > now()
    RETURNING platform INTO v_platform;
  EXCEPTION WHEN unique_violation THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The build token is not valid.'));
  END;
  IF v_platform IS NULL THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The build token is not valid.'));
  END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, before, after, reason, actor_id)
  VALUES ('connect_mobile_build_inventory', 'setting', 'mobile.build.' || p_platform,
          '{}'::jsonb, jsonb_build_object('platform', p_platform, 'run_id', p_run_id),
          'One-time build token and runner identity exchanged for the sealed inventory.', NULL);
  INSERT INTO public.mobile_build_attempts (door, platform, outcome, reason_code)
  VALUES ('exchange', p_platform, 'ok', 'inventory_exchanged');
  RETURN public.mobile_sealed_inventory() || jsonb_build_object('platform', p_platform);
END $body$
$create$;
END $build$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'secret_module_for(text)', 'secret_can(text,text)', 'secret_permission_set(text,text,text)',
    'secret_inventory()', 'secret_envelope_get(text)', 'secret_envelope_put(text,text,text,text)',
    'mail_bounce_cfg()', 'build_guard_cfg()', 'mail_bounce_cfg_save(jsonb,text)',
    'build_guard_cfg_save(jsonb,text)', 'mail_bounce_secret_for_server()',
    'mail_is_suppressed(text)', 'mail_bounce_record(text,text,text,text,text,text)',
    'mail_suppressions_list(integer)', 'mail_suppression_set(text,boolean,text)',
    'mail_mark_suppressed(uuid)', 'mail_outbox_suppression_guard()',
    'mobile_build_attempt_record(text,text,text,text,uuid,text)',
    'mobile_build_attempts_list(integer)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

-- Data-reset classification, guarded: configuration and suppressions are
-- organisation records (KEEP), event/attempt journals are logs.
DO $$
DECLARE def text;
BEGIN
  IF to_regprocedure('public.data_reset_plan()') IS NULL THEN RETURN; END IF;
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''secret_store''' IN def) = 0 AND position('''region_aliases''' IN def) > 0 THEN
    def := replace(def, '''region_aliases''',
      '''region_aliases'', ''secret_permissions'', ''secret_store'', ''mail_suppressions''');
  END IF;
  IF position('''mail_bounce_events''' IN def) = 0 AND position('''automation_flow_fires''' IN def) > 0 THEN
    def := replace(def, '''automation_flow_fires''',
      '''automation_flow_fires'', ''mail_bounce_events'', ''mobile_build_attempts''');
  END IF;
  EXECUTE def;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
VALUES ('security_completion_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'security_completion',
          'tables', jsonb_build_array('secret_permissions', 'secret_store', 'mail_suppressions',
            'mail_bounce_events', 'mobile_build_attempts')),
        'Security completion (99985): per-secret permissions and rotation, build-trigger limits and attempt audit, signed mail bounce webhook with suppression before sending.');


-- The sessionless build doors are executed by the application role under both
-- role namings (sham_app / pmis_app); grant both, guarded by existence.
DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['mobile_build_inventory(text,text,text,text,text,text)',
    'mobile_build_release_register(text,text,text,text,text,text,text,text,bigint,text,text,boolean,text)'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app', 'sham_definer', 'pmis_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
