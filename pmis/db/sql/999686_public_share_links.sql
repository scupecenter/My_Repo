-- 999686_public_share_links (Master item 179, decision 601, contract 0.15.999686): public share links on the
-- ONE existing share engine, dashboard_share_links (0561/1120). No parallel share table or surface: the same
-- table, doors and management screen gain target_kind dashboard/report/report_pack/board_pack, a stored
-- read-only snapshot for public links, and the full guard set. Public sharing is OFF by default
-- (share_links.public_enabled=false, allowed_targets=["dashboard"] only, kill switch available); an admin
-- enables report targets explicitly. A public link is a snapshot/restricted view only: no edit, no search,
-- no internal navigation, no AI/Ask; an interactive contractor uses the External Portal, never this link.
-- Tokens are 256-bit random values from the API; only their SHA-256 hash is stored (the old plaintext token
-- column is backfilled to token_hash and dropped, so existing internal links keep working by hash).
-- expires_at is mandatory (max_ttl_days default 30, no link without expiry), revoked_at, optional/mandatory
-- passcode_hash for sensitive targets, max_views/view_count, rate_limit_per_min per IP+token, and a strict
-- snapshot allowlist scrub in the API (prices/costs/custody/margins/staff/contacts dropped unless the admin
-- setting and the link both allow them; allow_contacts defaults off, the #2859 contact surface is NOT built).
-- FORCE RLS; project_id/target_id bind the link; triggers revoke on project close/delete, report-pack
-- removal and creator deactivation; the hourly notification-policy tick warns before expiry and stops
-- expired links (no parallel cron). Every create/view/refusal/expiry/revoke/kill-switch/settings change is
-- audited (immutable audit_log, token hash + partially masked IP + user agent) and mirrored to the existing
-- integration_outbox when present. Renumbered 2026-12-25 from 99967 to 999686 (wave1):
-- 99967 is upload_ai_streaming_limits_guard in open #4080 (one number one owner, found in
-- the all-open-carriers scan); 999686 verified free on main e38d30f1e0a3, in the reservation
-- registry and in open-PR search (999681 #4412, 999682 #4414, 999683 #4417, 999685 #4456);
-- sorts after 999685 and before 999691, the 9997 policy sweep and the 9998 definer patch.
-- Mirror: db/sql/999686_public_share_links.sql (byte-identical). Additive, SAFE TO REPEAT.

SELECT set_config('app.region_ids', '*', true);

-- 1. Expand dashboard_share_links only ------------------------------------------------------------------
ALTER TABLE public.dashboard_share_links ADD COLUMN IF NOT EXISTS token_hash text;
UPDATE public.dashboard_share_links
   SET token_hash = encode(sha256(convert_to(token, 'UTF8')), 'hex')
 WHERE token_hash IS NULL AND token IS NOT NULL;
ALTER TABLE public.dashboard_share_links ALTER COLUMN token_hash SET NOT NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dashboard_share_links_token_hash_hex') THEN
    ALTER TABLE public.dashboard_share_links ADD CONSTRAINT dashboard_share_links_token_hash_hex
      CHECK (token_hash ~ '^[0-9a-f]{64}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dashboard_share_links_token_hash_key') THEN
    ALTER TABLE public.dashboard_share_links ADD CONSTRAINT dashboard_share_links_token_hash_key UNIQUE (token_hash);
  END IF;
END $$;
-- The 1120 policy reads the plaintext token column, so it must be replaced before that column can go.
-- The token_hash policy is created in the FORCE RLS block below; no CASCADE and no wider read is introduced.
DROP POLICY IF EXISTS rls_token_read ON public.dashboard_share_links;
ALTER TABLE public.dashboard_share_links DROP COLUMN IF EXISTS token;

ALTER TABLE public.dashboard_share_links ADD COLUMN IF NOT EXISTS target_kind text NOT NULL DEFAULT 'dashboard';
ALTER TABLE public.dashboard_share_links ADD COLUMN IF NOT EXISTS target_id text;
ALTER TABLE public.dashboard_share_links ADD COLUMN IF NOT EXISTS project_id uuid;
ALTER TABLE public.dashboard_share_links ADD COLUMN IF NOT EXISTS is_public boolean NOT NULL DEFAULT false;
ALTER TABLE public.dashboard_share_links ADD COLUMN IF NOT EXISTS snapshot jsonb;
ALTER TABLE public.dashboard_share_links ADD COLUMN IF NOT EXISTS snapshot_as_of timestamptz;
ALTER TABLE public.dashboard_share_links ADD COLUMN IF NOT EXISTS passcode_hash text;
ALTER TABLE public.dashboard_share_links ADD COLUMN IF NOT EXISTS sensitive boolean NOT NULL DEFAULT false;
ALTER TABLE public.dashboard_share_links ADD COLUMN IF NOT EXISTS max_views integer;
ALTER TABLE public.dashboard_share_links ADD COLUMN IF NOT EXISTS view_count integer NOT NULL DEFAULT 0;
ALTER TABLE public.dashboard_share_links ADD COLUMN IF NOT EXISTS rate_limit_per_min integer NOT NULL DEFAULT 60;
ALTER TABLE public.dashboard_share_links ADD COLUMN IF NOT EXISTS allow_contacts boolean NOT NULL DEFAULT false;
ALTER TABLE public.dashboard_share_links ADD COLUMN IF NOT EXISTS allow_prices boolean NOT NULL DEFAULT false;
ALTER TABLE public.dashboard_share_links ADD COLUMN IF NOT EXISTS expiry_warned_at timestamptz;
ALTER TABLE public.dashboard_share_links ADD COLUMN IF NOT EXISTS expired_at timestamptz;
ALTER TABLE public.dashboard_share_links ADD COLUMN IF NOT EXISTS rate_state jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.dashboard_share_links ADD COLUMN IF NOT EXISTS last_view_ip_masked text;
ALTER TABLE public.dashboard_share_links ADD COLUMN IF NOT EXISTS last_user_agent text;

UPDATE public.dashboard_share_links SET expires_at = created_at + interval '30 days' WHERE expires_at IS NULL;
ALTER TABLE public.dashboard_share_links ALTER COLUMN expires_at SET NOT NULL;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dashboard_share_links_target_kind_chk') THEN
    ALTER TABLE public.dashboard_share_links ADD CONSTRAINT dashboard_share_links_target_kind_chk
      CHECK (target_kind IN ('dashboard', 'report', 'report_pack', 'board_pack'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dashboard_share_links_max_views_chk') THEN
    ALTER TABLE public.dashboard_share_links ADD CONSTRAINT dashboard_share_links_max_views_chk
      CHECK (max_views IS NULL OR max_views BETWEEN 1 AND 100000);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dashboard_share_links_rate_chk') THEN
    ALTER TABLE public.dashboard_share_links ADD CONSTRAINT dashboard_share_links_rate_chk
      CHECK (rate_limit_per_min BETWEEN 1 AND 600);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dashboard_share_links_view_count_chk') THEN
    ALTER TABLE public.dashboard_share_links ADD CONSTRAINT dashboard_share_links_view_count_chk
      CHECK (view_count >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dashboard_share_links_public_snapshot_chk') THEN
    ALTER TABLE public.dashboard_share_links ADD CONSTRAINT dashboard_share_links_public_snapshot_chk
      CHECK (NOT is_public OR snapshot IS NOT NULL);
  END IF;
  IF to_regclass('public.projects') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dashboard_share_links_project_fk') THEN
    ALTER TABLE public.dashboard_share_links ADD CONSTRAINT dashboard_share_links_project_fk
      FOREIGN KEY (project_id) REFERENCES public.projects (id) ON DELETE SET NULL;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS dashboard_share_links_public_live
  ON public.dashboard_share_links (expires_at) WHERE is_public AND revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS dashboard_share_links_project
  ON public.dashboard_share_links (project_id) WHERE project_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS dashboard_share_links_target
  ON public.dashboard_share_links (target_kind, target_id) WHERE target_id IS NOT NULL;
COMMENT ON TABLE public.dashboard_share_links IS '0561+999686: the one share-link engine. Internal links are envelopes opened with a session (opener sees own data); public links (is_public, off by default) serve only the stored scrubbed snapshot. Only the SHA-256 token hash is stored.';

-- FORCE RLS: the app role reads a row only by its exact token hash; doors are definer-owned.
ALTER TABLE public.dashboard_share_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dashboard_share_links FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'dashboard_share_links' AND policyname = 'rls_token_read') THEN
    DROP POLICY rls_token_read ON public.dashboard_share_links;
  END IF;
  CREATE POLICY rls_token_read ON public.dashboard_share_links FOR SELECT TO pmis_app
    USING (token_hash = nullif(current_setting('app.dashboard_share_token_hash', true), ''));
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'dashboard_share_links' AND policyname = 'rls_token_read_sham') THEN
    CREATE POLICY rls_token_read_sham ON public.dashboard_share_links FOR SELECT TO sham_app
      USING (token_hash = nullif(current_setting('app.dashboard_share_token_hash', true), ''));
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'dashboard_share_links' AND policyname = 'rls_definer') THEN
    CREATE POLICY rls_definer ON public.dashboard_share_links FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;
REVOKE ALL ON public.dashboard_share_links FROM PUBLIC;
GRANT SELECT ON public.dashboard_share_links TO pmis_app;
GRANT SELECT, INSERT, UPDATE ON public.dashboard_share_links TO pmis_definer;
GRANT SELECT, UPDATE ON public.dashboard_share_links TO pmis_reset_owner;

-- 2. Settings: public off by default, dashboard target only, contacts/prices off ------------------------
INSERT INTO public.settings (key, value, description, updated_by, updated_at) VALUES
  ('share_links.public_enabled', 'false'::jsonb, 'Public share links (999686): no-sign-in snapshot links. OFF by default; a System Admin enables them in Settings > Dashboard > Share links.', NULL, now()),
  ('share_links.allowed_targets', '["dashboard"]'::jsonb, 'Public share links (999686): target kinds an admin allows (dashboard, report, report_pack, board_pack). Dashboard only by default.', NULL, now()),
  ('share_links.max_ttl_days', '30'::jsonb, 'Public share links (999686): longest life of a public link in days. No public link without expiry.', NULL, now()),
  ('share_links.kill_switch', 'false'::jsonb, 'Public share links (999686): kill switch. While on, every public link answers 403 immediately.', NULL, now()),
  ('share_links.allow_contacts', 'false'::jsonb, 'Public share links (999686): allow contact details in a public snapshot. OFF by default; no internal numbers/files/addresses without this explicit admin allowance.', NULL, now()),
  ('share_links.allow_prices', 'false'::jsonb, 'Public share links (999686): allow prices/costs/custody/margins in a public snapshot. OFF by default.', NULL, now()),
  ('share_links.passcode_required_sensitive', 'true'::jsonb, 'Public share links (999686): a sensitive target requires a passcode.', NULL, now()),
  ('share_links.rate_limit_per_min', '60'::jsonb, 'Public share links (999686): default public views per minute per IP and token.', NULL, now()),
  ('share_links.expiry_warning_days', '3'::jsonb, 'Public share links (999686): warn the creator this many days before expiry (hourly tick).', NULL, now())
ON CONFLICT (key) DO NOTHING;

-- Guarded keys: only the admin door below writes them (same pattern as reports.advanced, no trigger drops).
DO $$
DECLARE k text; trg text;
BEGIN
  FOREACH k IN ARRAY ARRAY['share_links.public_enabled','share_links.allowed_targets','share_links.max_ttl_days',
    'share_links.kill_switch','share_links.allow_contacts','share_links.allow_prices',
    'share_links.passcode_required_sensitive','share_links.rate_limit_per_min','share_links.expiry_warning_days'] LOOP
    trg := 'b_settings_' || replace(k, '.', '_');
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = trg AND NOT tgisinternal) THEN
      EXECUTE format('CREATE TRIGGER %I BEFORE INSERT ON public.settings FOR EACH ROW WHEN (NEW.key = %L) EXECUTE FUNCTION public.settings_guarded_keys()', trg, k);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = trg || '_update' AND NOT tgisinternal) THEN
      EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON public.settings FOR EACH ROW WHEN (OLD.key = %L OR NEW.key = %L) EXECUTE FUNCTION public.settings_guarded_keys()', trg || '_update', k, k);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = trg || '_delete' AND NOT tgisinternal) THEN
      EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON public.settings FOR EACH ROW WHEN (OLD.key = %L) EXECUTE FUNCTION public.settings_guarded_keys()', trg || '_delete', k);
    END IF;
  END LOOP;
END $$;

-- Settings-registry declarations (completeness check), exact seed defaults.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('share_links.public_enabled', 'dashboard', 'bool', 'false'::jsonb, 'admin_save_share_links', '/settings/dashboard', 'Public (no-sign-in) snapshot share links are enabled. Off by default.', 'public share links (999686)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"switch","section":"dashboard/share-links","label_en":"Public share links","label_ar":"روابط المشاركة العامة","order":200}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/dashboard","en":"Share links","ar":"روابط المشاركة"}]'::jsonb),
  ('share_links.allowed_targets', 'dashboard', 'array', '["dashboard"]'::jsonb, 'admin_save_share_links', '/settings/dashboard', 'Target kinds allowed for public share links.', 'public share links (999686)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"json","section":"dashboard/share-links","label_en":"Allowed public targets","label_ar":"الأهداف العامة المسموحة","order":201}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/dashboard","en":"Share links","ar":"روابط المشاركة"}]'::jsonb),
  ('share_links.max_ttl_days', 'dashboard', 'int', '30'::jsonb, 'admin_save_share_links', '/settings/dashboard', 'Longest life of a public share link in days.', 'public share links (999686)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"number","section":"dashboard/share-links","label_en":"Public link maximum days","label_ar":"أقصى مدة للرابط العام بالأيام","order":202}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/dashboard","en":"Share links","ar":"روابط المشاركة"}]'::jsonb),
  ('share_links.kill_switch', 'dashboard', 'bool', 'false'::jsonb, 'admin_save_share_links', '/settings/dashboard', 'Kill switch: every public share link answers 403 while on.', 'public share links (999686)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"switch","section":"dashboard/share-links","label_en":"Public share kill switch","label_ar":"مفتاح إيقاف المشاركة العامة","order":203}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/dashboard","en":"Share links","ar":"روابط المشاركة"}]'::jsonb),
  ('share_links.allow_contacts', 'dashboard', 'bool', 'false'::jsonb, 'admin_save_share_links', '/settings/dashboard', 'Allow contact details in public snapshots. Off by default.', 'public share links (999686)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"switch","section":"dashboard/share-links","label_en":"Allow contacts in public snapshots","label_ar":"السماح بجهات الاتصال في اللقطات العامة","order":204}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/dashboard","en":"Share links","ar":"روابط المشاركة"}]'::jsonb),
  ('share_links.allow_prices', 'dashboard', 'bool', 'false'::jsonb, 'admin_save_share_links', '/settings/dashboard', 'Allow prices/costs/custody/margins in public snapshots. Off by default.', 'public share links (999686)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"switch","section":"dashboard/share-links","label_en":"Allow prices in public snapshots","label_ar":"السماح بالأسعار في اللقطات العامة","order":205}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/dashboard","en":"Share links","ar":"روابط المشاركة"}]'::jsonb),
  ('share_links.passcode_required_sensitive', 'dashboard', 'bool', 'true'::jsonb, 'admin_save_share_links', '/settings/dashboard', 'A sensitive public target requires a passcode.', 'public share links (999686)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"switch","section":"dashboard/share-links","label_en":"Passcode for sensitive targets","label_ar":"رمز مرور للأهداف الحساسة","order":206}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/dashboard","en":"Share links","ar":"روابط المشاركة"}]'::jsonb),
  ('share_links.rate_limit_per_min', 'dashboard', 'int', '60'::jsonb, 'admin_save_share_links', '/settings/dashboard', 'Default public views per minute per IP and token.', 'public share links (999686)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"number","section":"dashboard/share-links","label_en":"Public views per minute","label_ar":"المشاهدات العامة في الدقيقة","order":207}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/dashboard","en":"Share links","ar":"روابط المشاركة"}]'::jsonb),
  ('share_links.expiry_warning_days', 'dashboard', 'int', '3'::jsonb, 'admin_save_share_links', '/settings/dashboard', 'Warn the creator this many days before a public link expires.', 'public share links (999686)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"number","section":"dashboard/share-links","label_en":"Expiry warning days","label_ar":"أيام التنبيه قبل الانتهاء","order":208}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/dashboard","en":"Share links","ar":"روابط المشاركة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- 3. Helpers --------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.share_links_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  -- grant-gate: read-only settings projection with safe defaults; no caller data is returned
  SELECT jsonb_object_agg(key, value) INTO v FROM public.settings WHERE key LIKE 'share_links.%';
  RETURN jsonb_build_object(
    'public_enabled', coalesce((v -> 'share_links.public_enabled')::boolean, false),
    'allowed_targets', coalesce(v -> 'share_links.allowed_targets', '["dashboard"]'::jsonb),
    'max_ttl_days', least(365, greatest(1, coalesce((v -> 'share_links.max_ttl_days')::integer, 30))),
    'kill_switch', coalesce((v -> 'share_links.kill_switch')::boolean, false),
    'allow_contacts', coalesce((v -> 'share_links.allow_contacts')::boolean, false),
    'allow_prices', coalesce((v -> 'share_links.allow_prices')::boolean, false),
    'passcode_required_sensitive', coalesce((v -> 'share_links.passcode_required_sensitive')::boolean, true),
    'rate_limit_per_min', least(600, greatest(1, coalesce((v -> 'share_links.rate_limit_per_min')::integer, 60))),
    'expiry_warning_days', least(30, greatest(0, coalesce((v -> 'share_links.expiry_warning_days')::integer, 3))));
END $$;

CREATE OR REPLACE FUNCTION public.share_link_outbox(p_id uuid, p_event text, p_payload jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: internal mirror of an already-audited share-link event; payload never carries a token
  IF to_regclass('public.integration_outbox') IS NOT NULL THEN
    INSERT INTO public.integration_outbox (register_key, record_id, op, payload)
    VALUES ('dashboard_share_links', p_id, 'link_changed',
            jsonb_build_object('event', p_event) || coalesce(p_payload, '{}'::jsonb));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.share_links_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN public.share_links_cfg() || jsonb_build_object(
    'version', public.settings_etag('share_links.public_enabled')
             + public.settings_etag('share_links.allowed_targets')
             + public.settings_etag('share_links.max_ttl_days')
             + public.settings_etag('share_links.kill_switch')
             + public.settings_etag('share_links.allow_contacts')
             + public.settings_etag('share_links.allow_prices')
             + public.settings_etag('share_links.passcode_required_sensitive')
             + public.settings_etag('share_links.rate_limit_per_min')
             + public.settings_etag('share_links.expiry_warning_days'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_share_links(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb; k text; targets jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN PERFORM public.wf_err('validation_failed'); END IF;
  targets := coalesce(p_body -> 'allowed_targets', '["dashboard"]'::jsonb);
  IF jsonb_typeof(targets) <> 'array' OR EXISTS (
       SELECT 1 FROM jsonb_array_elements_text(targets) x
        WHERE x NOT IN ('dashboard', 'report', 'report_pack', 'board_pack')) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/allowed_targets', 'invalid', 'Targets are dashboard, report, report_pack or board_pack.')));
  END IF;
  nxt := jsonb_build_object(
    'public_enabled', coalesce((p_body ->> 'public_enabled')::boolean, false),
    'allowed_targets', targets,
    'max_ttl_days', coalesce((p_body ->> 'max_ttl_days')::integer, 30),
    'kill_switch', coalesce((p_body ->> 'kill_switch')::boolean, false),
    'allow_contacts', coalesce((p_body ->> 'allow_contacts')::boolean, false),
    'allow_prices', coalesce((p_body ->> 'allow_prices')::boolean, false),
    'passcode_required_sensitive', coalesce((p_body ->> 'passcode_required_sensitive')::boolean, true),
    'rate_limit_per_min', coalesce((p_body ->> 'rate_limit_per_min')::integer, 60),
    'expiry_warning_days', coalesce((p_body ->> 'expiry_warning_days')::integer, 3));
  IF (nxt ->> 'max_ttl_days')::integer NOT BETWEEN 1 AND 365
     OR (nxt ->> 'rate_limit_per_min')::integer NOT BETWEEN 1 AND 600
     OR (nxt ->> 'expiry_warning_days')::integer NOT BETWEEN 0 AND 30 THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  PERFORM 1 FROM public.settings WHERE key LIKE 'share_links.%' FOR UPDATE;
  cur := public.share_links_cfg();
  IF p_version IS NOT NULL AND p_version <> ((public.share_links_settings_json()) ->> 'version')::integer THEN
    PERFORM public.wf_err('precondition_failed');
  END IF;
  IF cur = nxt THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the share-link settings.'));
  END IF;
  FOR k IN SELECT jsonb_object_keys(nxt) LOOP
    INSERT INTO public.settings (key, value, description, updated_by, updated_at)
    VALUES ('share_links.' || k, nxt -> k, 'Public share links (999686).', public.app_actor(), clock_timestamp())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  END LOOP;
  PERFORM public.log_audit_write('share_links_settings_update', 'setting', 'share_links', cur, nxt, btrim(p_reason));
  PERFORM public.share_link_outbox(NULL, 'share_links_settings_update', jsonb_build_object('kill_switch', nxt -> 'kill_switch', 'public_enabled', nxt -> 'public_enabled'));
  RETURN public.share_links_settings_json();
END $$;

-- Instant kill switch (admin, reason, audited): every public link answers 403 while it is on.
CREATE OR REPLACE FUNCTION public.share_link_kill_switch(p_on boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  cur := public.share_links_cfg();
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('share_links.kill_switch', to_jsonb(coalesce(p_on, true)), 'Public share links (999686): kill switch.', public.app_actor(), clock_timestamp())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('share_link_kill_switch', 'setting', 'share_links.kill_switch',
    jsonb_build_object('kill_switch', cur -> 'kill_switch'), jsonb_build_object('kill_switch', coalesce(p_on, true)), btrim(p_reason));
  PERFORM public.share_link_outbox(NULL, 'share_link_kill_switch', jsonb_build_object('kill_switch', coalesce(p_on, true)));
  RETURN public.share_links_settings_json();
END $$;

-- 4. Create / list / revoke / internal resolve (same doors, expanded) -----------------------------------
CREATE OR REPLACE FUNCTION public.dashboard_share_create(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor uuid := public.app_actor();
  cfg jsonb := public.share_links_cfg();
  th text := btrim(coalesce(p ->> 'token_hash', ''));
  lbl text := btrim(coalesce(p ->> 'label', ''));
  params jsonb := coalesce(p -> 'params', '{}'::jsonb);
  days int := coalesce((p ->> 'days')::int, 30);
  pub boolean := coalesce((p ->> 'is_public')::boolean, false);
  kind text := coalesce(nullif(btrim(coalesce(p ->> 'target_kind', '')), ''), 'dashboard');
  tid text := nullif(btrim(coalesce(p ->> 'target_id', '')), '');
  proj uuid := nullif(p ->> 'project_id', '')::uuid;
  allow_c boolean := coalesce((p ->> 'allow_contacts')::boolean, false) AND (cfg ->> 'allow_contacts')::boolean;
  allow_p boolean := coalesce((p ->> 'allow_prices')::boolean, false) AND (cfg ->> 'allow_prices')::boolean;
  sens boolean := coalesce((p ->> 'sensitive')::boolean, false);
  rid uuid; exp timestamptz;
BEGIN
  IF actor IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF th !~ '^[0-9a-f]{64}$' THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF char_length(lbl) > 120 THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF kind NOT IN ('dashboard', 'report', 'report_pack', 'board_pack') THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF kind = 'dashboard' AND NOT public.dashboard_share_params_ok(params) THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF kind IN ('report', 'board_pack') AND (tid IS NULL OR tid !~ '^[a-z][a-z0-9_]{1,59}$') THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF kind = 'board_pack' AND tid <> 'board_pack' THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF kind = 'report_pack' AND (tid IS NULL OR tid !~ '^[0-9a-f-]{36}$') THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF days < 1 OR days > 365 THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF kind = 'dashboard' AND coalesce(array_length(public.app_dashboard_tabs(actor), 1), 0) = 0 THEN
    RAISE EXCEPTION 'dashboard share: dashboard.view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF proj IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.projects pr WHERE pr.id = proj AND coalesce(pr.is_active, true)
                     AND pr.status NOT IN ('complete', 'terminated')) THEN
      PERFORM public.wf_err('not_found');
    END IF;
  END IF;
  IF kind = 'report_pack' AND NOT EXISTS (
       SELECT 1 FROM public.report_packs rp WHERE rp.id = tid::uuid AND rp.removed_at IS NULL
          AND (rp.owner_id = actor OR rp.shared)) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF pub THEN
    IF (cfg ->> 'kill_switch')::boolean OR NOT (cfg ->> 'public_enabled')::boolean THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail',
        'Public share links are switched off (Settings > Dashboard > Share links).'));
    END IF;
    IF NOT (cfg -> 'allowed_targets') ? kind THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail',
        'This target kind is not allowed for public share links by an admin.'));
    END IF;
    IF days > (cfg ->> 'max_ttl_days')::integer THEN PERFORM public.wf_err('validation_failed'); END IF;
    IF p -> 'snapshot' IS NULL OR jsonb_typeof(p -> 'snapshot') <> 'object' THEN PERFORM public.wf_err('validation_failed'); END IF;
    IF pg_column_size(p -> 'snapshot') > 1048576 THEN PERFORM public.wf_err('validation_failed'); END IF;
    IF sens AND (cfg ->> 'passcode_required_sensitive')::boolean
       AND nullif(btrim(coalesce(p ->> 'passcode_hash', '')), '') IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/passcode', 'required', 'A sensitive public target requires a passcode.')));
    END IF;
  END IF;
  exp := now() + make_interval(days => days);
  INSERT INTO public.dashboard_share_links
    (token_hash, label, params, created_by, expires_at, target_kind, target_id, project_id, is_public,
     snapshot, snapshot_as_of, passcode_hash, sensitive, max_views, rate_limit_per_min, allow_contacts, allow_prices)
  VALUES (th, lbl, params, actor, exp, kind, tid, proj, pub,
     CASE WHEN pub THEN p -> 'snapshot' END,
     CASE WHEN pub THEN coalesce(nullif(p ->> 'snapshot_as_of', '')::timestamptz, now()) END,
     nullif(btrim(coalesce(p ->> 'passcode_hash', '')), ''), sens,
     nullif(p ->> 'max_views', '')::integer,
     least(600, greatest(1, coalesce(nullif(p ->> 'rate_limit_per_min', '')::integer, (cfg ->> 'rate_limit_per_min')::integer))),
     allow_c, allow_p)
  RETURNING id INTO rid;
  PERFORM public.idm_audit('dashboard_share_created', 'dashboard_share_link', rid::text, NULL,
    jsonb_build_object('label', lbl, 'target_kind', kind, 'target_id', tid, 'project_id', proj,
      'is_public', pub, 'days', days, 'expires_at', exp, 'token_hash', th,
      'allow_contacts', allow_c, 'allow_prices', allow_p, 'sensitive', sens), p_reason);
  PERFORM public.share_link_outbox(rid, 'share_link_created',
    jsonb_build_object('target_kind', kind, 'target_id', tid, 'project_id', proj, 'is_public', pub, 'expires_at', exp));
  RETURN jsonb_build_object('id', rid, 'label', lbl, 'params', params, 'expires_at', exp,
    'target_kind', kind, 'target_id', tid, 'project_id', proj, 'is_public', pub,
    'allow_contacts', allow_c, 'allow_prices', allow_p, 'sensitive', sens,
    'max_views', nullif(p ->> 'max_views', '')::integer, 'view_count', 0);
END $$;

CREATE OR REPLACE FUNCTION public.dashboard_share_list() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC), '[]'::jsonb)
    FROM (SELECT s.id, s.label, s.params, s.created_at, s.expires_at, s.revoked_at, s.open_count, s.last_opened_at,
                 s.target_kind, s.target_id, s.project_id, s.is_public, s.view_count, s.max_views,
                 s.rate_limit_per_min, s.allow_contacts, s.allow_prices, s.sensitive,
                 (s.passcode_hash IS NOT NULL) AS has_passcode, s.snapshot_as_of,
                 CASE WHEN s.revoked_at IS NOT NULL THEN 'revoked'
                      WHEN s.expires_at <= now() THEN 'expired'
                      WHEN s.max_views IS NOT NULL AND s.view_count >= s.max_views THEN 'exhausted'
                      ELSE 'active' END AS state,
                 u.display_name AS created_by_name,
                 (s.created_by = public.app_actor()) AS mine
            FROM public.dashboard_share_links s JOIN public.users u ON u.id = s.created_by
           WHERE s.created_by = public.app_actor() OR public.app_actor_is_system_admin()
           ORDER BY s.created_at DESC LIMIT 200) q
$$;

CREATE OR REPLACE FUNCTION public.dashboard_share_revoke(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); r public.dashboard_share_links%ROWTYPE;
BEGIN
  IF actor IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO r FROM public.dashboard_share_links WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF r.created_by <> actor AND NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'dashboard share: only the creator or a System Admin revokes a link' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF r.revoked_at IS NOT NULL THEN PERFORM public.wf_err('conflict'); END IF;
  UPDATE public.dashboard_share_links SET revoked_at = now(), revoked_by = actor, revoke_reason = p_reason WHERE id = p_id;
  PERFORM public.idm_audit('dashboard_share_revoked', 'dashboard_share_link', p_id::text,
    jsonb_build_object('label', r.label, 'target_kind', r.target_kind, 'target_id', r.target_id, 'token_hash', r.token_hash),
    jsonb_build_object('revoked', true), p_reason);
  PERFORM public.share_link_outbox(p_id, 'share_link_revoked', jsonb_build_object('target_kind', r.target_kind, 'target_id', r.target_id));
  RETURN jsonb_build_object('id', p_id, 'revoked', true);
END $$;

-- Internal resolve: the API passes the SHA-256 hash; a raw token is hashed here too, never stored or logged.
CREATE OR REPLACE FUNCTION public.dashboard_share_resolve(p_token text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor uuid := public.app_actor();
  th text := CASE WHEN p_token ~ '^[0-9a-f]{64}$' THEN p_token
                  ELSE encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex') END;
  r public.dashboard_share_links%ROWTYPE;
BEGIN
  IF actor IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  SELECT * INTO r FROM public.dashboard_share_links WHERE token_hash = th;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF r.revoked_at IS NOT NULL OR r.expires_at <= now() THEN
    PERFORM public.idm_audit('dashboard_share_refused', 'dashboard_share_link', r.id::text, NULL,
      jsonb_build_object('reason', CASE WHEN r.revoked_at IS NOT NULL THEN 'revoked' ELSE 'expired' END, 'token_hash', th), NULL);
    PERFORM public.wf_err('gone');
  END IF;
  UPDATE public.dashboard_share_links SET open_count = open_count + 1, last_opened_at = now() WHERE id = r.id;
  PERFORM public.idm_audit('dashboard_share_opened', 'dashboard_share_link', r.id::text, NULL,
    jsonb_build_object('label', r.label, 'target_kind', r.target_kind, 'token_hash', th), NULL);
  RETURN jsonb_build_object('id', r.id, 'label', r.label, 'params', r.params, 'expires_at', r.expires_at,
    'target_kind', r.target_kind, 'target_id', r.target_id, 'project_id', r.project_id, 'is_public', r.is_public,
    'created_by', (SELECT display_name FROM public.users WHERE id = r.created_by));
END $$;

-- 5. Public open: peek (state + passcode hash for the API only) then open (counts, audits, snapshot) ------
-- Statuses are returned, not raised, so the refusal audit and the rate window commit with the answer.
CREATE OR REPLACE FUNCTION public.share_link_public_check(
  p_token_hash text, p_ip_masked text, p_ip_hash text, p_user_agent text, p_expect jsonb, p_count_view boolean)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.share_links_cfg();
  r public.dashboard_share_links%ROWTYPE;
  now_ts timestamptz := clock_timestamp();
  window_arr jsonb; kept jsonb; hits integer; creator_ok boolean;
  refuse text; status text;
BEGIN
  -- grant-gate: token hash match is the credential; every refusal is audited and no snapshot leaves on refusal
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN jsonb_build_object('status', 'not_found');
  END IF;
  SELECT * INTO r FROM public.dashboard_share_links WHERE token_hash = p_token_hash FOR UPDATE;
  IF NOT FOUND OR NOT r.is_public THEN RETURN jsonb_build_object('status', 'not_found'); END IF;

  -- Rate limit per IP+token (window kept on the link row; only the IP hash is stored).
  -- Counted once per HTTP request, on the peek call: the count-view call of the same
  -- request must not append again (a limit of 1 would refuse the first open), while a
  -- wrong-passcode attempt still counts because it ends at the peek.
  IF NOT p_count_view THEN
  window_arr := coalesce(r.rate_state -> coalesce(p_ip_hash, 'unknown'), '[]'::jsonb);
  SELECT coalesce(jsonb_agg(x), '[]'::jsonb) INTO kept
    FROM jsonb_array_elements(window_arr) x
   WHERE (x::text)::bigint > extract(epoch FROM now_ts)::bigint - 60;
  hits := jsonb_array_length(kept);
  kept := kept || to_jsonb(extract(epoch FROM now_ts)::bigint);
  UPDATE public.dashboard_share_links
     SET rate_state = jsonb_build_object(coalesce(p_ip_hash, 'unknown'), kept),
         last_view_ip_masked = left(coalesce(p_ip_masked, ''), 64),
         last_user_agent = left(coalesce(p_user_agent, ''), 200)
   WHERE id = r.id;
  IF hits >= r.rate_limit_per_min THEN
    PERFORM public.idm_audit('share_link_refused', 'dashboard_share_link', r.id::text, NULL,
      jsonb_build_object('reason', 'rate_limited', 'token_hash', p_token_hash,
        'ip_masked', left(coalesce(p_ip_masked, ''), 64), 'user_agent', left(coalesce(p_user_agent, ''), 200)), NULL);
    RETURN jsonb_build_object('status', 'rate_limited', 'retry_after', 60);
  END IF;
  END IF;

  -- A guessed/swapped target or project never crosses: the stored binding is the only target served.
  IF p_expect IS NOT NULL AND jsonb_typeof(p_expect) = 'object' AND (
       (p_expect ? 'target_kind' AND coalesce(p_expect ->> 'target_kind', '') <> r.target_kind)
    OR (p_expect ? 'target_id' AND coalesce(p_expect ->> 'target_id', '') IS DISTINCT FROM coalesce(r.target_id, ''))
    OR (p_expect ? 'project_id' AND coalesce(p_expect ->> 'project_id', '') IS DISTINCT FROM coalesce(r.project_id::text, ''))) THEN
    PERFORM public.idm_audit('share_link_refused', 'dashboard_share_link', r.id::text, NULL,
      jsonb_build_object('reason', 'target_mismatch', 'token_hash', p_token_hash,
        'ip_masked', left(coalesce(p_ip_masked, ''), 64), 'user_agent', left(coalesce(p_user_agent, ''), 200)), NULL);
    RETURN jsonb_build_object('status', 'not_found');
  END IF;

  IF (cfg ->> 'kill_switch')::boolean OR NOT (cfg ->> 'public_enabled')::boolean
     OR NOT (cfg -> 'allowed_targets') ? r.target_kind THEN
    status := 'forbidden'; refuse := 'kill_switch_or_disabled';
  ELSIF r.revoked_at IS NOT NULL THEN
    status := 'gone'; refuse := 'revoked';
  ELSIF r.expires_at <= now_ts THEN
    status := 'gone'; refuse := 'expired';
    IF r.expired_at IS NULL THEN
      UPDATE public.dashboard_share_links SET expired_at = now_ts WHERE id = r.id;
      PERFORM public.idm_audit('share_link_expired', 'dashboard_share_link', r.id::text, NULL,
        jsonb_build_object('token_hash', p_token_hash, 'expires_at', r.expires_at), NULL);
      PERFORM public.share_link_outbox(r.id, 'share_link_expired', jsonb_build_object('target_kind', r.target_kind));
    END IF;
  ELSIF r.max_views IS NOT NULL AND r.view_count >= r.max_views THEN
    status := 'gone'; refuse := 'max_views';
  ELSIF r.project_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.projects pr WHERE pr.id = r.project_id AND coalesce(pr.is_active, true)
          AND pr.status NOT IN ('complete', 'terminated')) THEN
    status := 'gone'; refuse := 'project_closed';
    UPDATE public.dashboard_share_links SET revoked_at = now_ts, revoke_reason = 'project closed' WHERE id = r.id AND revoked_at IS NULL;
    PERFORM public.share_link_outbox(r.id, 'share_link_revoked', jsonb_build_object('reason', 'project_closed'));
  ELSIF r.target_kind = 'report_pack' AND NOT EXISTS (
       SELECT 1 FROM public.report_packs rp WHERE rp.id = r.target_id::uuid AND rp.removed_at IS NULL) THEN
    status := 'gone'; refuse := 'report_deleted';
    UPDATE public.dashboard_share_links SET revoked_at = now_ts, revoke_reason = 'report deleted' WHERE id = r.id AND revoked_at IS NULL;
    PERFORM public.share_link_outbox(r.id, 'share_link_revoked', jsonb_build_object('reason', 'report_deleted'));
  ELSE
    SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = r.created_by AND u.status = 'active' AND u.deleted_at IS NULL)
      INTO creator_ok;
    IF NOT creator_ok
       OR (r.target_kind = 'dashboard' AND coalesce(array_length(public.app_dashboard_tabs(r.created_by), 1), 0) = 0) THEN
      status := 'gone'; refuse := 'creator_permission_withdrawn';
      UPDATE public.dashboard_share_links SET revoked_at = now_ts, revoke_reason = 'creator permission withdrawn'
       WHERE id = r.id AND revoked_at IS NULL;
      PERFORM public.share_link_outbox(r.id, 'share_link_revoked', jsonb_build_object('reason', 'creator_permission_withdrawn'));
    END IF;
  END IF;

  IF status IS NOT NULL THEN
    PERFORM public.idm_audit('share_link_refused', 'dashboard_share_link', r.id::text, NULL,
      jsonb_build_object('reason', refuse, 'token_hash', p_token_hash,
        'ip_masked', left(coalesce(p_ip_masked, ''), 64), 'user_agent', left(coalesce(p_user_agent, ''), 200)), NULL);
    RETURN jsonb_build_object('status', status, 'reason', refuse);
  END IF;

  IF NOT p_count_view THEN
    RETURN jsonb_build_object('status', 'ok', 'id', r.id, 'label', r.label, 'target_kind', r.target_kind,
      'target_id', r.target_id, 'project_id', r.project_id, 'expires_at', r.expires_at,
      'snapshot_as_of', r.snapshot_as_of, 'has_passcode', r.passcode_hash IS NOT NULL,
      'passcode_hash', r.passcode_hash, 'allow_contacts', r.allow_contacts, 'allow_prices', r.allow_prices);
  END IF;

  UPDATE public.dashboard_share_links
     SET view_count = view_count + 1, open_count = open_count + 1, last_opened_at = now_ts
   WHERE id = r.id RETURNING * INTO r;
  PERFORM public.idm_audit('share_link_viewed', 'dashboard_share_link', r.id::text, NULL,
    jsonb_build_object('target_kind', r.target_kind, 'target_id', r.target_id, 'project_id', r.project_id,
      'token_hash', p_token_hash, 'view_count', r.view_count,
      'ip_masked', left(coalesce(p_ip_masked, ''), 64), 'user_agent', left(coalesce(p_user_agent, ''), 200)), NULL);
  RETURN jsonb_build_object('status', 'ok', 'id', r.id, 'label', r.label, 'target_kind', r.target_kind,
    'target_id', r.target_id, 'project_id', r.project_id, 'expires_at', r.expires_at,
    'snapshot_as_of', r.snapshot_as_of, 'view_count', r.view_count, 'max_views', r.max_views,
    'allow_contacts', r.allow_contacts, 'allow_prices', r.allow_prices, 'snapshot', r.snapshot);
END $$;

-- 6. Hourly tick (rides the existing notification-policy step; no parallel cron) -------------------------
CREATE OR REPLACE FUNCTION public.share_link_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.share_links_cfg(); warned integer := 0; expired integer := 0; revoked integer := 0; r record;
BEGIN
  IF public.app_ctx_get('job_name') NOT IN ('notification_policy', 'daily')
     AND NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'permission denied: share_link_tick runs only as the signed notification_policy/daily job or a System Admin'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- Warn creators before expiry (once per link), in-app through the central notifications table.
  FOR r IN SELECT s.id, s.label, s.created_by, s.expires_at FROM public.dashboard_share_links s
            WHERE s.is_public AND s.revoked_at IS NULL AND s.expiry_warned_at IS NULL
              AND s.expires_at > now()
              AND s.expires_at <= now() + make_interval(days => (cfg ->> 'expiry_warning_days')::integer)
            FOR UPDATE SKIP LOCKED LOOP
    INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
    VALUES (r.created_by, 'in_app', 'system', 'Public share link expiring soon',
            coalesce(nullif(r.label, ''), 'Public share link') || ' expires at ' || to_char(r.expires_at, 'YYYY-MM-DD HH24:MI') || ' UTC.',
            '/settings/dashboard');
    UPDATE public.dashboard_share_links SET expiry_warned_at = now() WHERE id = r.id;
    PERFORM public.idm_audit('share_link_expiry_warning', 'dashboard_share_link', r.id::text, NULL,
      jsonb_build_object('expires_at', r.expires_at), NULL);
    PERFORM public.share_link_outbox(r.id, 'share_link_expiry_warning', jsonb_build_object('expires_at', r.expires_at));
    warned := warned + 1;
  END LOOP;
  -- Stop expired links (the public door already answers 410; this stamps and audits the transition once).
  FOR r IN SELECT s.id, s.target_kind FROM public.dashboard_share_links s
            WHERE s.is_public AND s.revoked_at IS NULL AND s.expired_at IS NULL AND s.expires_at <= now()
            FOR UPDATE SKIP LOCKED LOOP
    UPDATE public.dashboard_share_links SET expired_at = now() WHERE id = r.id;
    PERFORM public.idm_audit('share_link_expired', 'dashboard_share_link', r.id::text, NULL,
      jsonb_build_object('target_kind', r.target_kind), NULL);
    PERFORM public.share_link_outbox(r.id, 'share_link_expired', jsonb_build_object('target_kind', r.target_kind));
    expired := expired + 1;
  END LOOP;
  -- Revoke links whose project closed, pack was removed, or creator was deactivated / lost dashboard view.
  FOR r IN SELECT s.id FROM public.dashboard_share_links s
            WHERE s.is_public AND s.revoked_at IS NULL AND s.expires_at > now() AND (
              (s.project_id IS NOT NULL AND NOT EXISTS (
                 SELECT 1 FROM public.projects pr WHERE pr.id = s.project_id AND coalesce(pr.is_active, true)
                    AND pr.status NOT IN ('complete', 'terminated')))
              OR (s.target_kind = 'report_pack' AND NOT EXISTS (
                 SELECT 1 FROM public.report_packs rp WHERE rp.id = s.target_id::uuid AND rp.removed_at IS NULL))
              OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = s.created_by AND u.status = 'active' AND u.deleted_at IS NULL)
              OR (s.target_kind = 'dashboard' AND coalesce(array_length(public.app_dashboard_tabs(s.created_by), 1), 0) = 0))
            FOR UPDATE SKIP LOCKED LOOP
    UPDATE public.dashboard_share_links SET revoked_at = now(), revoke_reason = 'target or creator no longer available'
     WHERE id = r.id;
    PERFORM public.idm_audit('dashboard_share_revoked', 'dashboard_share_link', r.id::text, NULL,
      jsonb_build_object('revoked', true, 'reason', 'target_or_creator_unavailable'), NULL);
    PERFORM public.share_link_outbox(r.id, 'share_link_revoked', jsonb_build_object('reason', 'target_or_creator_unavailable'));
    revoked := revoked + 1;
  END LOOP;
  RETURN jsonb_build_object('warned', warned, 'expired', expired, 'revoked', revoked);
END $$;

-- 7. Revoke triggers: project close/delete, pack removal, creator deactivation ---------------------------
CREATE OR REPLACE FUNCTION public.share_link_revoke_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  -- grant-gate: trigger on the writer's own statement; revokes only public links bound to the changed row
  IF TG_TABLE_NAME = 'projects' THEN
    IF TG_OP = 'DELETE' OR coalesce(NEW.is_active, true) IS NOT TRUE OR NEW.status IN ('complete', 'terminated') THEN
      UPDATE public.dashboard_share_links SET revoked_at = now(), revoke_reason = 'project closed'
       WHERE project_id = OLD.id AND is_public AND revoked_at IS NULL;
      GET DIAGNOSTICS n = ROW_COUNT;
      IF n > 0 THEN PERFORM public.share_link_outbox(NULL, 'share_link_revoked', jsonb_build_object('reason', 'project_closed', 'project_id', OLD.id, 'links', n)); END IF;
    END IF;
    RETURN coalesce(NEW, OLD);
  ELSIF TG_TABLE_NAME = 'report_packs' THEN
    IF NEW.removed_at IS NOT NULL AND OLD.removed_at IS NULL THEN
      UPDATE public.dashboard_share_links SET revoked_at = now(), revoke_reason = 'report deleted'
       WHERE target_kind = 'report_pack' AND target_id = OLD.id::text AND is_public AND revoked_at IS NULL;
      GET DIAGNOSTICS n = ROW_COUNT;
      IF n > 0 THEN PERFORM public.share_link_outbox(NULL, 'share_link_revoked', jsonb_build_object('reason', 'report_deleted', 'target_id', OLD.id, 'links', n)); END IF;
    END IF;
    RETURN NEW;
  ELSIF TG_TABLE_NAME = 'users' THEN
    IF NEW.status <> 'active' OR NEW.deleted_at IS NOT NULL THEN
      UPDATE public.dashboard_share_links SET revoked_at = now(), revoke_reason = 'creator permission withdrawn'
       WHERE created_by = OLD.id AND is_public AND revoked_at IS NULL;
      GET DIAGNOSTICS n = ROW_COUNT;
      IF n > 0 THEN PERFORM public.share_link_outbox(NULL, 'share_link_revoked', jsonb_build_object('reason', 'creator_permission_withdrawn', 'links', n)); END IF;
    END IF;
    RETURN NEW;
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;

DO $$ BEGIN
  IF to_regclass('public.projects') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'share_link_project_guard' AND NOT tgisinternal) THEN
    CREATE TRIGGER share_link_project_guard AFTER UPDATE OR DELETE ON public.projects
      FOR EACH ROW EXECUTE FUNCTION public.share_link_revoke_guard();
  END IF;
  IF to_regclass('public.report_packs') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'share_link_pack_guard' AND NOT tgisinternal) THEN
    CREATE TRIGGER share_link_pack_guard AFTER UPDATE ON public.report_packs
      FOR EACH ROW EXECUTE FUNCTION public.share_link_revoke_guard();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'share_link_creator_guard' AND NOT tgisinternal) THEN
    CREATE TRIGGER share_link_creator_guard AFTER UPDATE ON public.users
      FOR EACH ROW EXECUTE FUNCTION public.share_link_revoke_guard();
  END IF;
END $$;

-- 8. Grants (explicit; no undisclosed grant, nothing public by default) ----------------------------------
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'share_links_cfg()', 'share_link_outbox(uuid,text,jsonb)', 'share_links_settings_json()',
    'admin_save_share_links(jsonb,text,integer)', 'share_link_kill_switch(boolean,text)',
    'dashboard_share_create(jsonb,text)', 'dashboard_share_list()', 'dashboard_share_revoke(uuid,text)',
    'dashboard_share_resolve(text)', 'share_link_public_check(text,text,text,text,jsonb,boolean)',
    'share_link_tick()', 'share_link_revoke_guard()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION share_links_settings_json() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_save_share_links(jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION share_link_kill_switch(boolean, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION dashboard_share_create(jsonb, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION dashboard_share_list() TO pmis_app;
    GRANT EXECUTE ON FUNCTION dashboard_share_revoke(uuid, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION dashboard_share_resolve(text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION share_link_public_check(text, text, text, text, jsonb, boolean) TO pmis_app;
    GRANT EXECUTE ON FUNCTION share_link_tick() TO pmis_app;
    REVOKE ALL ON FUNCTION share_links_cfg() FROM pmis_app;
    REVOKE ALL ON FUNCTION share_link_outbox(uuid, text, jsonb) FROM pmis_app;
    REVOKE ALL ON FUNCTION share_link_revoke_guard() FROM pmis_app;
  END IF;
END $$;
