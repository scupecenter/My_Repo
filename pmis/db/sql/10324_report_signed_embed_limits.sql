-- 10324_report_signed_embed_limits: C1-17 share tightening for the Report Center
-- (combined proposal v2, wave 0; depends on R1-9 for the signed embed).
--
-- Items: view limit per signed embed; optional password on a signed embed.
-- The public link is REFUSED (ADR 0016 §7): both items apply to the SIGNED
-- EMBED only, never to a public link.
--
-- Contracts honoured (group-1 report-center research):
--   * A signed embed is a durable, revocable envelope for a frozen report
--     snapshot (snapshot JSON + as_of + row_count + expires_at), like the
--     dashboard share links (0561): a random token, revocation with a
--     reason, and a definer door for every write. Opening it needs NO
--     session; the snapshot is the data (the opener sees the frozen rows,
--     never live data).
--   * View limit: set at creation (default no limit, at most the configured
--     cap), the current count shows in "my embeds", and at the limit the
--     embed answers "not found" and revokes itself automatically. The
--     counter increments atomically (one UPDATE ... WHERE open_count <
--     max_views) so concurrent opens cannot pass the limit. The creator is
--     notified at 80% of the limit and when it is reached.
--   * Password: optional at creation, stored as a salted scrypt hash —
--     never as plaintext — with a strength hint in the UI and a copy
--     button. The embed page asks for the password before showing the
--     snapshot. Five failed attempts lock the embed temporarily; the open
--     rate is 30/minute per address; failed opens are security audit events
--     (never with the password). Rotating the password invalidates the old
--     one immediately.
--   * The public page answers Cache-Control: no-store, X-Robots-Tag:
--     noindex, nofollow, and a strict CSP (set by the API layer).
--   * Settings live in reports.config when R1-2 lands; until then this key
--     (reports.signed_embed) carries the same section, and the read door
--     prefers reports.config -> 'signed_embed' when present.
-- Additive: one settings key, two tables, ten functions. No table is
-- dropped, no existing row is changed.
-- Mirror: db/sql/10324_report_signed_embed_limits.sql (kept identical).
--
-- NOTE for R1-9 (wave 6): this table (report_signed_embeds) is the signed
-- embed store the executive portal (H-16) reads. If R1-9 names its table
-- report_shares, the merge reconciles the two names into one table; the
-- doors and the token/snapshot shape are the same either way.

-- The reports.share action is new: extend the PermissionAction enum so the
-- doors below (and app_actor_is_admin) can check it. Guarded.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typname = 'PermissionAction' AND e.enumlabel = 'share') THEN
    ALTER TYPE "PermissionAction" ADD VALUE 'share';
  END IF;
END $$;

SELECT set_config('app.region_ids', '*', true);
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('reports.signed_embed',
        '{"max_views_cap": 1000, "min_password_length": 8, "max_failed_attempts": 5, "lock_minutes": 30, "rate_per_minute": 30, "notify_at_pct": 80}'::jsonb,
        'C1-17 (10324): signed embed limits (view limit, optional password). Changed only through admin_set_report_signed_embed; merged into reports.config (signed_embed) when R1-2 lands.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_report_signed_embed ON settings;
DROP TRIGGER IF EXISTS b_settings_report_signed_embed_update ON settings;
DROP TRIGGER IF EXISTS b_settings_report_signed_embed_delete ON settings;
CREATE TRIGGER b_settings_report_signed_embed BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'reports.signed_embed') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_report_signed_embed_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.signed_embed' OR NEW.key = 'reports.signed_embed') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_report_signed_embed_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.signed_embed') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION report_signed_embed_normalize(p jsonb, p_strict boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d jsonb := '{"max_views_cap": 1000, "min_password_length": 8, "max_failed_attempts": 5, "lock_minutes": 30, "rate_per_minute": 30, "notify_at_pct": 80}'::jsonb;
  bad text; out jsonb := '{}'::jsonb; k text;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    IF p_strict THEN PERFORM public.wfe_err1('/', 'invalid', 'The signed embed settings must be an object.'); END IF;
    RETURN d;
  END IF;
  IF p_strict THEN
    SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p) key
     WHERE key NOT IN ('max_views_cap', 'min_password_length', 'max_failed_attempts', 'lock_minutes', 'rate_per_minute', 'notify_at_pct');
    IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  END IF;
  FOREACH k IN ARRAY ARRAY['max_views_cap', 'max_failed_attempts', 'lock_minutes', 'rate_per_minute'] LOOP
    IF jsonb_typeof(p -> k) = 'number' AND (p ->> k)::numeric = trunc((p ->> k)::numeric) AND (p ->> k)::numeric BETWEEN 1 AND 10000 THEN
      out := out || jsonb_build_object(k, (p ->> k)::int);
    ELSIF p_strict THEN PERFORM public.wfe_err1('/' || k, 'invalid', k || ' is a whole number from 1 to 10000.');
    ELSE out := out || jsonb_build_object(k, d -> k); END IF;
  END LOOP;
  IF jsonb_typeof(p -> 'min_password_length') = 'number' AND (p ->> 'min_password_length')::numeric = trunc((p ->> 'min_password_length')::numeric) AND (p ->> 'min_password_length')::numeric BETWEEN 4 AND 64 THEN
    out := out || jsonb_build_object('min_password_length', (p ->> 'min_password_length')::int);
  ELSIF p_strict THEN PERFORM public.wfe_err1('/min_password_length', 'invalid', 'min_password_length is a whole number from 4 to 64.');
  ELSE out := out || jsonb_build_object('min_password_length', d -> 'min_password_length'); END IF;
  IF jsonb_typeof(p -> 'notify_at_pct') = 'number' AND (p ->> 'notify_at_pct')::numeric BETWEEN 1 AND 99 THEN
    out := out || jsonb_build_object('notify_at_pct', (p ->> 'notify_at_pct')::int);
  ELSIF p_strict THEN PERFORM public.wfe_err1('/notify_at_pct', 'invalid', 'notify_at_pct is a whole number from 1 to 99.');
  ELSE out := out || jsonb_build_object('notify_at_pct', d -> 'notify_at_pct'); END IF;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION report_signed_embed_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.report_signed_embed_normalize(
    coalesce((SELECT value -> 'signed_embed' FROM public.settings WHERE key = 'reports.config'),
             (SELECT value FROM public.settings WHERE key = 'reports.signed_embed')), false)
$$;

CREATE OR REPLACE FUNCTION report_signed_embed_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'reports.signed_embed';
  RETURN public.report_signed_embed_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('reports.signed_embed'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_report_signed_embed(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; nxt jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  nxt := public.report_signed_embed_normalize(p_body, true);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('reports.signed_embed', public.report_signed_embed_normalize(NULL, false), 'C1-17 (10324): signed embed limits.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'reports.signed_embed' FOR UPDATE;
  cur := public.report_signed_embed_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('reports.signed_embed') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the signed embed settings.'));
  END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'reports.signed_embed';
  res := public.report_signed_embed_state();
  PERFORM public.log_audit_write('report_signed_embed_update', 'setting', 'reports.signed_embed', cur, public.report_signed_embed_cfg(), btrim(p_reason));
  RETURN res;
END $$;

-- A signed embed: a durable, revocable envelope for a frozen snapshot.
-- The password is a salted scrypt hash (hash + salt) — never plaintext.
CREATE TABLE IF NOT EXISTS report_signed_embeds (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token            text NOT NULL UNIQUE CHECK (char_length(token) BETWEEN 20 AND 64),
  report_key       text NOT NULL CHECK (char_length(btrim(report_key)) BETWEEN 1 AND 120),
  label            text NOT NULL DEFAULT '' CHECK (char_length(label) <= 120),
  snapshot         jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  as_of            timestamptz NOT NULL DEFAULT now(),
  row_count        integer NOT NULL DEFAULT 0 CHECK (row_count >= 0),
  created_by       uuid NOT NULL REFERENCES users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  expires_at       timestamptz,
  revoked_at       timestamptz,
  revoked_by       uuid REFERENCES users(id),
  revoke_reason    text,
  max_views        integer CHECK (max_views IS NULL OR max_views BETWEEN 1 AND 1000),
  open_count       integer NOT NULL DEFAULT 0 CHECK (open_count >= 0),
  last_opened_at   timestamptz,
  limit_notified_at timestamptz,
  password_hash    text CHECK (password_hash IS NULL OR char_length(password_hash) = 128),
  password_salt    text CHECK (password_salt IS NULL OR char_length(password_salt) = 32),
  failed_attempts  integer NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  locked_until     timestamptz
);
CREATE INDEX IF NOT EXISTS report_signed_embeds_creator ON report_signed_embeds (created_by);

-- Open attempts per (hashed address, token) for the 30/minute rate limit.
-- The address is stored hashed, never raw.
CREATE TABLE IF NOT EXISTS report_embed_open_attempts (
  ip_hash      text NOT NULL,
  token        text NOT NULL,
  attempts     integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  window_start timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (ip_hash, token)
);

ALTER TABLE report_signed_embeds ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_signed_embeds FORCE ROW LEVEL SECURITY;
ALTER TABLE report_embed_open_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_embed_open_attempts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON report_signed_embeds;
CREATE POLICY rls_select ON report_signed_embeds FOR SELECT USING (app_is_seeding() OR created_by = app_actor() OR public.app_actor_is_system_admin());
DROP POLICY IF EXISTS rls_select ON report_embed_open_attempts;
CREATE POLICY rls_select ON report_embed_open_attempts FOR SELECT USING (app_is_seeding());
DROP POLICY IF EXISTS rls_seed_write ON report_signed_embeds;
CREATE POLICY rls_seed_write ON report_signed_embeds FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
DROP POLICY IF EXISTS rls_seed_write ON report_embed_open_attempts;
CREATE POLICY rls_seed_write ON report_embed_open_attempts FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

COMMENT ON TABLE report_signed_embeds IS 'C1-17 (10324): signed embeds (frozen report snapshots) with a view limit and an optional salted-hash password. No public link exists.';
COMMENT ON TABLE report_embed_open_attempts IS 'C1-17 (10324): per-address open rate limiting for signed embeds (30/minute). Addresses are hashed.';

-- Create an embed. reports.share (or a System Admin); the share lock
-- ("block public sharing") is asserted by the API layer, as for dashboard
-- shares. The token is generated by the API (24 random bytes, base64url).
CREATE OR REPLACE FUNCTION report_embed_create(p_token text, p_report_key text, p_label text, p_snapshot jsonb, p_days integer, p_max_views integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); cfg jsonb := public.report_signed_embed_cfg(); rid uuid;
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT (public.app_actor_is_admin('reports', 'share') OR public.app_actor_is_system_admin()) THEN
    RAISE EXCEPTION 'signed embed: reports.share required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_token IS NULL OR char_length(p_token) < 20 OR char_length(p_token) > 64 THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF p_report_key IS NULL OR char_length(btrim(p_report_key)) < 1 OR char_length(btrim(p_report_key)) > 120 THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF p_snapshot IS NULL OR jsonb_typeof(p_snapshot) <> 'object' THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF p_days IS NULL OR p_days < 1 OR p_days > 365 THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF p_max_views IS NOT NULL AND (p_max_views < 1 OR p_max_views > (cfg ->> 'max_views_cap')::int) THEN PERFORM public.wf_err('validation_failed'); END IF;
  INSERT INTO report_signed_embeds (token, report_key, label, snapshot, as_of, row_count, created_by, expires_at, max_views)
  VALUES (p_token, btrim(p_report_key), btrim(coalesce(p_label, '')), p_snapshot, now(),
    coalesce(jsonb_array_length(p_snapshot -> 'rows'), 0), me, now() + make_interval(days => p_days), p_max_views)
  RETURNING id INTO rid;
  PERFORM public.log_audit_write('report_embed_created', 'report_signed_embed', rid::text, NULL,
    jsonb_build_object('report_key', btrim(p_report_key), 'max_views', p_max_views, 'days', p_days), btrim(p_reason));
  RETURN (SELECT jsonb_build_object('id', e.id, 'token', e.token, 'report_key', e.report_key, 'label', e.label,
    'as_of', e.as_of, 'row_count', e.row_count, 'expires_at', e.expires_at, 'max_views', e.max_views,
    'open_count', e.open_count, 'has_password', (e.password_hash IS NOT NULL)) FROM report_signed_embeds e WHERE e.id = rid);
END $$;

-- The caller's embeds, with the live counter and the password flag (never the hash).
CREATE OR REPLACE FUNCTION report_embed_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'report_key', e.report_key, 'label', e.label,
      'as_of', e.as_of, 'row_count', e.row_count, 'expires_at', e.expires_at, 'revoked_at', e.revoked_at,
      'max_views', e.max_views, 'open_count', e.open_count, 'last_opened_at', e.last_opened_at,
      'has_password', (e.password_hash IS NOT NULL), 'locked_until', e.locked_until, 'created_at', e.created_at)
      ORDER BY e.created_at DESC)
    FROM report_signed_embeds e WHERE e.created_by = me OR public.app_actor_is_system_admin()), '[]'::jsonb);
END $$;

-- Set (or rotate) the password: the API passes the scrypt hash + salt, so
-- plaintext never reaches the database. Rotating invalidates the old one
-- immediately (the row holds one hash only) and clears the lockout.
CREATE OR REPLACE FUNCTION report_embed_set_password(p_id uuid, p_hash text, p_salt text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); r report_signed_embeds%ROWTYPE;
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_hash IS NULL OR char_length(p_hash) <> 128 OR p_salt IS NULL OR char_length(p_salt) <> 32 THEN PERFORM public.wf_err('validation_failed'); END IF;
  SELECT * INTO r FROM report_signed_embeds WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF r.created_by <> me AND NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'signed embed: only the creator sets its password' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE report_signed_embeds SET password_hash = p_hash, password_salt = p_salt, failed_attempts = 0, locked_until = NULL WHERE id = p_id;
  PERFORM public.log_audit_write('report_embed_password_set', 'report_signed_embed', p_id::text,
    jsonb_build_object('has_password', (r.password_hash IS NOT NULL)), jsonb_build_object('has_password', true), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'has_password', true);
END $$;

-- Remove the password (the embed opens without one again).
CREATE OR REPLACE FUNCTION report_embed_remove_password(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); r report_signed_embeds%ROWTYPE;
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO r FROM report_signed_embeds WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF r.created_by <> me AND NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'signed embed: only the creator removes its password' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE report_signed_embeds SET password_hash = NULL, password_salt = NULL, failed_attempts = 0, locked_until = NULL WHERE id = p_id;
  PERFORM public.log_audit_write('report_embed_password_removed', 'report_signed_embed', p_id::text,
    jsonb_build_object('has_password', true), jsonb_build_object('has_password', false), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'has_password', false);
END $$;

-- Set (or clear, with NULL) the view limit. At most the configured cap.
CREATE OR REPLACE FUNCTION report_embed_set_limit(p_id uuid, p_max_views integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); cfg jsonb := public.report_signed_embed_cfg(); r report_signed_embeds%ROWTYPE;
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_max_views IS NOT NULL AND (p_max_views < 1 OR p_max_views > (cfg ->> 'max_views_cap')::int) THEN PERFORM public.wf_err('validation_failed'); END IF;
  SELECT * INTO r FROM report_signed_embeds WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF r.created_by <> me AND NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'signed embed: only the creator sets its view limit' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_max_views IS NOT NULL AND p_max_views < r.open_count THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  UPDATE report_signed_embeds SET max_views = p_max_views WHERE id = p_id;
  PERFORM public.log_audit_write('report_embed_limit_set', 'report_signed_embed', p_id::text,
    jsonb_build_object('max_views', r.max_views), jsonb_build_object('max_views', p_max_views), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'max_views', p_max_views, 'open_count', r.open_count);
END $$;

-- Revoke an embed (creator or System Admin). A revoked embed answers "not found".
CREATE OR REPLACE FUNCTION report_embed_revoke(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); r report_signed_embeds%ROWTYPE;
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO r FROM report_signed_embeds WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF r.created_by <> me AND NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'signed embed: only the creator or a System Admin revokes an embed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF r.revoked_at IS NOT NULL THEN PERFORM public.wf_err('conflict'); END IF;
  UPDATE report_signed_embeds SET revoked_at = now(), revoked_by = me, revoke_reason = p_reason WHERE id = p_id;
  PERFORM public.log_audit_write('report_embed_revoked', 'report_signed_embed', p_id::text,
    jsonb_build_object('label', r.label), jsonb_build_object('revoked', true), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'revoked', true);
END $$;

-- Notify the creator of an embed (in-app): the limit is near, the limit was
-- reached, or the embed locked after failed password attempts.
CREATE OR REPLACE FUNCTION report_embed_notify(p_embed_id uuid, p_kind text, p_title_en text, p_title_ar text, p_body_en text, p_body_ar text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE creator uuid;
BEGIN
  SELECT created_by INTO creator FROM report_signed_embeds WHERE id = p_embed_id;
  IF creator IS NULL THEN RETURN; END IF;
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
  SELECT creator, 'in_app', p_kind,
    CASE WHEN coalesce(u.locale, 'en') = 'ar' THEN p_title_ar ELSE p_title_en END,
    CASE WHEN coalesce(u.locale, 'en') = 'ar' THEN p_body_ar ELSE p_body_en END,
    '/reports/embeds', 'reports' FROM users u WHERE u.id = creator;
END $$;

-- Open an embed: no session. Unknown token is not_found; revoked, expired
-- or limit-reached is gone (410). The rate limit (30/minute per address)
-- is checked first and refuses with rate_limited. A password, when set,
-- must match: a wrong password counts a failed attempt (audited, never with
-- the password), five failures lock the embed temporarily and notify the
-- creator; a locked embed answers locked without counting an open. A good
-- open increments the counter atomically — concurrent opens cannot pass
-- the limit — and notifies the creator at 80% of the limit (once).
CREATE OR REPLACE FUNCTION report_embed_resolve(p_token text, p_password_hash text, p_ip_hash text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.report_signed_embed_cfg();
  r report_signed_embeds%ROWTYPE;
  att report_embed_open_attempts%ROWTYPE;
  rate int := (cfg ->> 'rate_per_minute')::int;
  max_fail int := (cfg ->> 'max_failed_attempts')::int;
  lock_min int := (cfg ->> 'lock_minutes')::int;
  notify_pct int := (cfg ->> 'notify_at_pct')::int;
  counted int;
BEGIN
  IF p_token IS NULL OR char_length(p_token) < 20 OR char_length(p_token) > 64 THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_ip_hash IS NULL OR char_length(p_ip_hash) <> 64 THEN PERFORM public.wf_err('validation_failed'); END IF;
  INSERT INTO report_embed_open_attempts (ip_hash, token, attempts, window_start) VALUES (p_ip_hash, p_token, 1, now())
  ON CONFLICT (ip_hash, token) DO UPDATE SET
    attempts = CASE WHEN report_embed_open_attempts.window_start < now() - interval '1 minute' THEN 1 ELSE report_embed_open_attempts.attempts + 1 END,
    window_start = CASE WHEN report_embed_open_attempts.window_start < now() - interval '1 minute' THEN now() ELSE report_embed_open_attempts.window_start END
  RETURNING * INTO att;
  IF att.attempts > rate THEN PERFORM public.wf_err('rate_limited'); END IF;

  SELECT * INTO r FROM report_signed_embeds WHERE token = p_token;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF r.revoked_at IS NOT NULL OR (r.expires_at IS NOT NULL AND r.expires_at <= now()) THEN
    PERFORM public.idm_audit('report_embed_refused', 'report_signed_embed', r.id::text, NULL,
      jsonb_build_object('reason', CASE WHEN r.revoked_at IS NOT NULL THEN 'revoked' ELSE 'expired' END), NULL);
    PERFORM public.wf_err('gone');
  END IF;
  IF r.locked_until IS NOT NULL AND r.locked_until > now() THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'locked', 'locked_until', r.locked_until);
  END IF;
  IF r.password_hash IS NOT NULL THEN
    IF p_password_hash IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'password_required', 'has_password', true);
    END IF;
    IF p_password_hash <> r.password_hash THEN
      UPDATE report_signed_embeds SET failed_attempts = failed_attempts + 1,
        locked_until = CASE WHEN failed_attempts + 1 >= max_fail THEN now() + make_interval(mins => lock_min) ELSE locked_until END
        WHERE id = r.id RETURNING failed_attempts, locked_until INTO r.failed_attempts, r.locked_until;
      PERFORM public.idm_audit('report_embed_password_failed', 'report_signed_embed', r.id::text, NULL,
        jsonb_build_object('failed_attempts', r.failed_attempts), NULL);
      IF r.locked_until IS NOT NULL AND r.locked_until > now() THEN
        PERFORM public.report_embed_notify(r.id, 'report_embed_locked',
          'A signed embed locked after failed password attempts', 'تضمين موقَّع أُقفل بعد محاولات كلمة مرور فاشلة',
          format('Embed "%s" locked after %s failed password attempts.', r.label, max_fail),
          format('التضمين "%s" أُقفل بعد %s محاولات كلمة مرور فاشلة.', r.label, max_fail));
      END IF;
      RETURN jsonb_build_object('ok', false, 'reason', 'wrong_password',
        'attempts_left', greatest(max_fail - r.failed_attempts, 0), 'locked_until', r.locked_until);
    END IF;
    UPDATE report_signed_embeds SET failed_attempts = 0, locked_until = NULL WHERE id = r.id;
  END IF;
  IF r.max_views IS NOT NULL THEN
    UPDATE report_signed_embeds SET open_count = open_count + 1, last_opened_at = now()
      WHERE id = r.id AND open_count < r.max_views RETURNING open_count INTO counted;
    IF counted IS NULL THEN
      UPDATE report_signed_embeds SET revoked_at = now(), revoked_by = NULL, revoke_reason = 'View limit reached.' WHERE id = r.id;
      PERFORM public.log_audit_write('report_embed_limit_reached', 'report_signed_embed', r.id::text,
        jsonb_build_object('open_count', r.open_count, 'max_views', r.max_views),
        jsonb_build_object('revoked', true, 'reason', 'view limit reached'), 'View limit reached.');
      PERFORM public.report_embed_notify(r.id, 'report_embed_limit_reached',
        'A signed embed reached its view limit', 'تضمين موقَّع بلغ حد المشاهدات',
        format('Embed "%s" reached its view limit (%s views) and was revoked automatically.', r.label, r.max_views),
        format('التضمين "%s" بلغ حد المشاهدات (%s مشاهدة) وأُلغي تلقائيًا.', r.label, r.max_views));
      PERFORM public.wf_err('gone');
    END IF;
    IF r.limit_notified_at IS NULL AND counted::numeric / r.max_views::numeric * 100 >= notify_pct THEN
      UPDATE report_signed_embeds SET limit_notified_at = now() WHERE id = r.id;
      PERFORM public.report_embed_notify(r.id, 'report_embed_limit_reached',
        'A signed embed is near its view limit', 'تضمين موقَّع يقترب من حد المشاهدات',
        format('Embed "%s" has been opened %s of %s times.', r.label, counted, r.max_views),
        format('التضمين "%s" فُتح %s من %s مرة.', r.label, counted, r.max_views));
    END IF;
  ELSE
    UPDATE report_signed_embeds SET open_count = open_count + 1, last_opened_at = now() WHERE id = r.id RETURNING open_count INTO counted;
  END IF;
  PERFORM public.idm_audit('report_embed_opened', 'report_signed_embed', r.id::text, NULL,
    jsonb_build_object('label', r.label, 'open_count', counted), NULL);
  RETURN jsonb_build_object('ok', true, 'report_key', r.report_key, 'label', r.label, 'snapshot', r.snapshot,
    'as_of', r.as_of, 'row_count', r.row_count, 'open_count', counted, 'max_views', r.max_views,
    'has_password', (r.password_hash IS NOT NULL));
END $$;

-- Metadata of an embed for the public page: label + whether a password is
-- set, without counting an open and without the snapshot. Unknown token is
-- not_found; revoked or expired is gone.
CREATE OR REPLACE FUNCTION report_embed_meta(p_token text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r report_signed_embeds%ROWTYPE;
BEGIN
  IF p_token IS NULL OR char_length(p_token) < 20 OR char_length(p_token) > 64 THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO r FROM report_signed_embeds WHERE token = p_token;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF r.revoked_at IS NOT NULL OR (r.expires_at IS NOT NULL AND r.expires_at <= now()) THEN PERFORM public.wf_err('gone'); END IF;
  RETURN jsonb_build_object('report_key', r.report_key, 'label', r.label, 'has_password', (r.password_hash IS NOT NULL),
    'max_views', r.max_views, 'open_count', r.open_count, 'expires_at', r.expires_at, 'as_of', r.as_of, 'row_count', r.row_count);
END $$;

-- The password salt of an embed (public resolve path only): the API hashes
-- the supplied password with this salt and passes the hash to
-- report_embed_resolve, so plaintext never reaches the database and the
-- hash never leaves the API. Unknown token is not_found; revoked or expired
-- is gone.
CREATE OR REPLACE FUNCTION report_embed_password_salt(p_token text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r report_signed_embeds%ROWTYPE;
BEGIN
  IF p_token IS NULL OR char_length(p_token) < 20 OR char_length(p_token) > 64 THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO r FROM report_signed_embeds WHERE token = p_token;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF r.revoked_at IS NOT NULL OR (r.expires_at IS NOT NULL AND r.expires_at <= now()) THEN PERFORM public.wf_err('gone'); END IF;
  RETURN jsonb_build_object('has_password', (r.password_hash IS NOT NULL), 'salt', r.password_salt);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'report_signed_embed_normalize(jsonb,boolean)', 'report_signed_embed_cfg()', 'report_signed_embed_state()',
    'admin_set_report_signed_embed(jsonb,text,integer)',
    'report_embed_create(text,text,text,jsonb,integer,integer,text)', 'report_embed_list()',
    'report_embed_set_password(uuid,text,text,text)', 'report_embed_remove_password(uuid,text)',
    'report_embed_set_limit(uuid,integer,text)', 'report_embed_revoke(uuid,text)',
    'report_embed_notify(uuid,text,text,text,text,text)',
    'report_embed_resolve(text,text,text)',
    'report_embed_meta(text)', 'report_embed_password_salt(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION report_signed_embed_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_report_signed_embed(jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_embed_create(text, text, text, jsonb, integer, integer, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_embed_list() TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_embed_set_password(uuid, text, text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_embed_remove_password(uuid, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_embed_set_limit(uuid, integer, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_embed_revoke(uuid, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_embed_notify(uuid, text, text, text, text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_embed_resolve(text, text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_embed_meta(text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_embed_password_salt(text) TO pmis_app;
    REVOKE ALL ON FUNCTION report_signed_embed_normalize(jsonb, boolean) FROM pmis_app;
    REVOKE ALL ON FUNCTION report_signed_embed_cfg() FROM pmis_app;
  END IF;
END $$;

GRANT SELECT ON report_signed_embeds, report_embed_open_attempts TO pmis_definer;
GRANT SELECT ON report_signed_embeds, report_embed_open_attempts TO pmis_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON report_signed_embeds, report_embed_open_attempts FROM pmis_app;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('report_signed_embed_limits_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'reports.signed_embed',
          'tables', jsonb_build_array('report_signed_embeds', 'report_embed_open_attempts'),
          'read', 'report_signed_embed_state', 'write', 'admin_set_report_signed_embed',
          'audit', jsonb_build_array('report_signed_embed_update', 'report_embed_created', 'report_embed_revoked', 'report_embed_limit_reached', 'report_embed_password_set')),
        'C1-17: signed embed view limit + optional password (signed embed only; no public link) — migration 10324.');
