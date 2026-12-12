-- ---------------------------------------------------------------------------------------------------------------------
-- 10144_report_signed_embeds: signed embed for the executive portal (H-16, P1-12; R1-9, wave 6).
-- Mirror: db/sql/10144_report_signed_embeds.sql (kept identical to prisma/migrations/10144_report_signed_embeds/migration.sql).
--
-- WHY. The public link (R1-10) is refused: no report may be reachable without a session. The executive portal still
-- needs a hand-on link, so this is the rule-3 replacement: a SIGNED embed. An embed is an envelope for one saved-view
-- report (a report is a saved view: POST /exports/master with `view`, migration 0065), created by a signed-in caller
-- with a reason, carrying a per-embed secret the server never returns. The public token is `<handle>.<signature>`
-- where the signature is HMAC-SHA256 of the handle under that secret, so a tampered token fails verification;
-- the expiry, the revoke and the view cap live server-side in the row and are enforced from it on every open.
-- The row scope (region / portfolio / project) lives server-side in the row, never in the URL, so a
-- viewer cannot widen it. Opening needs a session and the data is always the opener's own: the portal replays the
-- export as the viewer, so the viewer's own reports.view grant, regions and the embed row scope all apply.
--
-- WHAT THIS ADDS.
--   1. report_embeds: one row per embed (saved-view report, label, export params, row scope, token, per-embed
--      secret, expiry, view cap, revoke). RLS: pmis_app reads a row only by its exact token (the 1120 pattern).
--   2. report_embed_opens: the detailed open log (time + hashed network address + opener), a security event, not
--      counters only. View counts live on the embed row for the list.
--   3. The guarded setting `reports.embed` (default OFF: enabled false, default 90 days, at most 365, at most 20
--      active embeds per user, default view cap 1000, roles_allowed_to_create empty = nobody until named,
--      notify_admin_on_create and notify_creator_on_first_open true). Changed only through
--      admin_set_report_embed_config (System Admin or full settings delegate + reason + If-Match + before/after audit).
--   4. The definer doors: report_embed_create / report_embed_revoke / report_embed_list / report_embed_resolve /
--      report_embed_open. Create asserts the sharing lock (Settings > Security > Lock keys) and the export lock in
--      the API (an embed is a hand-on of data); resolve re-checks the creator still holds reports.view (auto-revoke
--      when the creator lost the grant), the expiry, the revoke and the view cap; open enforces 30 opens per minute
--      per hashed address.
--   5. Data-reset: both tables are KEEP (access evidence, like dashboard_share_links).
-- Not touched: the public link (refused, never built); the reports permission actions (R1-1, m-42, adds
-- reports.share — until it lands, creation needs reports.view plus a named role in roles_allowed_to_create).
-- ---------------------------------------------------------------------------------------------------------------------
SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('reports.embed',
        '{"enabled": false, "default_days": 90, "max_days": 365, "max_embeds_per_user": 20, "max_views_default": 1000, "roles_allowed_to_create": [], "notify_admin_on_create": true, "notify_creator_on_first_open": true, "min_password_length": 8, "max_failed_attempts": 5, "lock_minutes": 30}'::jsonb,
        'Signed embeds for the executive portal (10144, P1-12): the switch and defaults. Changed only through admin_set_report_embed_config.',
        now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_reports_embed ON settings;
DROP TRIGGER IF EXISTS b_settings_reports_embed_update ON settings;
DROP TRIGGER IF EXISTS b_settings_reports_embed_delete ON settings;
CREATE TRIGGER b_settings_reports_embed BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'reports.embed') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_reports_embed_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.embed' OR NEW.key = 'reports.embed') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_reports_embed_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.embed') EXECUTE FUNCTION settings_guarded_keys();

CREATE TABLE report_embeds (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_view_id  uuid NOT NULL REFERENCES saved_views(id) ON DELETE RESTRICT,
  label           text NOT NULL DEFAULT '' CHECK (length(label) <= 120),
  params          jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(params) = 'object' AND length(params::text) <= 8000),
  row_scope       jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(row_scope) = 'object' AND length(row_scope::text) <= 2000),
  token           text NOT NULL UNIQUE CHECK (length(token) BETWEEN 40 AND 200),
  secret          text NOT NULL CHECK (length(secret) = 64),
  created_by      uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at      timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL,
  max_views       integer CHECK (max_views IS NULL OR max_views BETWEEN 1 AND 100000),
  view_count      integer NOT NULL DEFAULT 0 CHECK (view_count >= 0),
  last_opened_at  timestamptz,
  revoked_at      timestamptz,
  revoked_reason  text CHECK (revoked_reason IS NULL OR length(btrim(revoked_reason)) BETWEEN 3 AND 500),
  revoked_by      uuid REFERENCES users(id) ON DELETE RESTRICT,
  password_hash   text CHECK (password_hash IS NULL OR length(password_hash) = 128),
  password_salt   text CHECK (password_salt IS NULL OR length(password_salt) = 32),
  failed_attempts integer NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  locked_until    timestamptz,
  CONSTRAINT report_embeds_password_pair CHECK ((password_hash IS NULL) = (password_salt IS NULL)),
  CONSTRAINT report_embeds_revoked_stamp CHECK ((revoked_at IS NULL) = (revoked_reason IS NULL)),
  CONSTRAINT report_embeds_expiry CHECK (expires_at > created_at)
);
CREATE INDEX report_embeds_creator ON report_embeds (created_by, created_at DESC);
CREATE INDEX report_embeds_view ON report_embeds (report_view_id);

CREATE TABLE report_embed_opens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  embed_id    uuid NOT NULL REFERENCES report_embeds(id) ON DELETE CASCADE,
  opened_at   timestamptz NOT NULL DEFAULT now(),
  opened_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  addr_hash   text NOT NULL CHECK (length(addr_hash) = 64),
  user_agent  text CHECK (user_agent IS NULL OR length(user_agent) <= 500)
);
CREATE INDEX report_embed_opens_embed ON report_embed_opens (embed_id, opened_at DESC);
CREATE INDEX report_embed_opens_addr ON report_embed_opens (addr_hash, opened_at DESC);

ALTER TABLE report_embeds ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_embed_opens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_token_read ON report_embeds;
CREATE POLICY rls_token_read ON report_embeds FOR SELECT TO pmis_app
  USING (token = nullif(current_setting('app.report_embed_token', true), ''));

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    DROP POLICY IF EXISTS rls_definer ON report_embeds;
    CREATE POLICY rls_definer ON report_embeds FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
    DROP POLICY IF EXISTS rls_definer_opens ON report_embed_opens;
    CREATE POLICY rls_definer_opens ON report_embed_opens FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

-- The effective configuration: the stored value over the defaults (a missing key behaves as the defaults).
CREATE OR REPLACE FUNCTION report_embed_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT '{"enabled": false, "default_days": 90, "max_days": 365, "max_embeds_per_user": 20, "max_views_default": 1000, "roles_allowed_to_create": [], "notify_admin_on_create": true, "notify_creator_on_first_open": true, "min_password_length": 8, "max_failed_attempts": 5, "lock_minutes": 30}'::jsonb
    || coalesce((SELECT value FROM public.settings WHERE key = 'reports.embed'), '{}'::jsonb)
$$;
REVOKE ALL ON FUNCTION report_embed_cfg() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION report_embed_cfg() TO pmis_app;

-- The guarded write of reports.embed (System Admin or full settings delegate + reason + If-Match + audit).
CREATE OR REPLACE FUNCTION admin_set_report_embed_config(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; roles text[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x NOT IN ('enabled','default_days','max_days','max_embeds_per_user','max_views_default','roles_allowed_to_create','notify_admin_on_create','notify_creator_on_first_open','min_password_length','max_failed_attempts','lock_minutes'))
     OR jsonb_typeof(p_body -> 'enabled') <> 'boolean'
     OR jsonb_typeof(p_body -> 'notify_admin_on_create') <> 'boolean'
     OR jsonb_typeof(p_body -> 'notify_creator_on_first_open') <> 'boolean'
     OR (p_body ->> 'default_days')::int NOT BETWEEN 1 AND 365
     OR (p_body ->> 'max_days')::int NOT BETWEEN 1 AND 365
     OR (p_body ->> 'default_days')::int > (p_body ->> 'max_days')::int
     OR (p_body ->> 'max_embeds_per_user')::int NOT BETWEEN 1 AND 50
     OR ((p_body -> 'max_views_default') IS NOT NULL AND jsonb_typeof(p_body -> 'max_views_default') <> 'number')
     OR ((p_body -> 'max_views_default') IS NOT NULL AND (p_body ->> 'max_views_default')::int NOT BETWEEN 1 AND 100000)
     OR jsonb_typeof(p_body -> 'roles_allowed_to_create') <> 'array'
     OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_body -> 'roles_allowed_to_create') e WHERE e !~ '^[A-Z][A-Z0-9_]{1,40}$') THEN
    PERFORM public.wfe_err1('/config', 'invalid', 'The embed configuration is {enabled, default_days 1..365, max_days 1..365, max_embeds_per_user 1..50, max_views_default 1..100000 or null, roles_allowed_to_create (role codes, empty = nobody), notify_admin_on_create, notify_creator_on_first_open}.');
  END IF;
  SELECT array_agg(e) INTO roles FROM jsonb_array_elements_text(p_body -> 'roles_allowed_to_create') e;
  IF roles IS NOT NULL AND EXISTS (SELECT 1 FROM unnest(roles) r WHERE NOT EXISTS (SELECT 1 FROM public.roles WHERE code = r)) THEN
    PERFORM public.wfe_err1('/roles_allowed_to_create', 'invalid', 'Every named role exists.');
  END IF;
  PERFORM 1 FROM public.settings WHERE key = 'reports.embed' FOR UPDATE;
  cur := public.report_embed_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('reports.embed') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = p_body THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the embed configuration.')); END IF;
  UPDATE public.settings SET value = p_body, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'reports.embed';
  PERFORM public.log_audit_write('report_embed_config_update', 'setting', 'reports.embed', cur, public.report_embed_cfg(), btrim(p_reason));
  RETURN public.report_embed_cfg();
END $$;
REVOKE ALL ON FUNCTION admin_set_report_embed_config(jsonb, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_set_report_embed_config(jsonb, text, integer) TO pmis_app;

-- The caller's live role codes (current assignments only).
CREATE OR REPLACE FUNCTION report_embed_actor_roles() RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(array_agg(r.code), ARRAY[]::text[])
    FROM public.user_role_assignments ura JOIN public.roles r ON r.id = ura.role_id
   WHERE ura.user_id = public.app_actor() AND ura.valid_from <= now() AND (ura.valid_to IS NULL OR ura.valid_to > now())
$$;
REVOKE ALL ON FUNCTION report_embed_actor_roles() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION report_embed_actor_roles() TO pmis_app;

-- Creates an embed. The token and the secret are made by the API (Node crypto) and passed in; the door checks the
-- switch, the named-role list (empty = nobody), the saved view (exists, active, readable by the creator), the row
-- scope keys and the per-user cap. The token is returned once only, with the path; it is never listed afterwards.
CREATE OR REPLACE FUNCTION report_embed_create(p_body jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cfg jsonb := public.report_embed_cfg(); v record; roles text[]; allowed text[];
        days int; maxv int; id uuid; exp timestamptz;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Signed embeds are switched off (reports.embed).'));
  END IF;
  IF NOT public.app_has_permission(a, 'reports', 'view') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'No right to read reports.'));
  END IF;
  SELECT array_agg(e) INTO allowed FROM jsonb_array_elements_text(cfg -> 'roles_allowed_to_create') e;
  roles := public.report_embed_actor_roles();
  IF allowed IS NULL OR cardinality(allowed) = 0 OR NOT (roles && allowed) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'No named role of yours may create signed embeds.'));
  END IF;
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR jsonb_typeof(p_body -> 'report_view_id') <> 'string'
     OR (p_body ->> 'report_view_id') !~ '^[0-9a-f-]{36}$'
     OR jsonb_typeof(p_body -> 'token') <> 'string' OR length(p_body ->> 'token') NOT BETWEEN 40 AND 200
     OR jsonb_typeof(p_body -> 'secret') <> 'string' OR length(p_body ->> 'secret') <> 64
     OR jsonb_typeof(p_body -> 'params') <> 'object'
     OR jsonb_typeof(p_body -> 'row_scope') <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body -> 'row_scope') x WHERE x NOT IN ('region_id','portfolio_key','project_key'))
     OR ((p_body -> 'row_scope' -> 'region_id') IS NOT NULL AND ((p_body -> 'row_scope' ->> 'region_id')::int NOT BETWEEN 1 AND 99))
     OR ((p_body -> 'days') IS NOT NULL AND ((p_body ->> 'days')::int NOT BETWEEN 1 AND (cfg ->> 'max_days')::int))
     OR ((p_body -> 'max_views') IS NOT NULL AND (p_body -> 'max_views')::text <> 'null' AND (p_body ->> 'max_views')::int NOT BETWEEN 1 AND 100000)
     OR length(coalesce(p_body ->> 'label', '')) > 120 THEN
    PERFORM public.wfe_err1('/', 'invalid', 'An embed is {report_view_id (a saved view), token, secret, label (at most 120), params, row_scope {region_id 1..99, portfolio_key, project_key}, days 1..max_days, max_views 1..100000 or null}.');
  END IF;
  SELECT * INTO v FROM public.saved_views WHERE id = (p_body ->> 'report_view_id')::uuid;
  IF v.id IS NULL THEN PERFORM public.wfe_err1('/report_view_id', 'invalid', 'No such saved view.'); END IF;
  IF NOT v.is_active THEN PERFORM public.wfe_err1('/report_view_id', 'invalid', 'The saved view is deactivated.'); END IF;
  IF NOT (v.owner_id = a OR v.share_everyone
          OR EXISTS (SELECT 1 FROM public.saved_view_targets t WHERE t.view_id = v.id AND ((t.target_kind = 'user' AND t.target_id = a)
              OR (t.target_kind = 'role' AND t.target_id IN (SELECT ura.role_id FROM public.user_role_assignments ura WHERE ura.user_id = a AND ura.valid_from <= now() AND (ura.valid_to IS NULL OR ura.valid_to > now())))))) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You cannot read this saved view.'));
  END IF;
  IF (SELECT count(*) FROM public.report_embeds WHERE created_by = a AND revoked_at IS NULL AND expires_at > now()) >= (cfg ->> 'max_embeds_per_user')::int THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The active embed limit for a user is reached.'));
  END IF;
  days := coalesce((p_body ->> 'days')::int, (cfg ->> 'default_days')::int);
  maxv := CASE WHEN (p_body -> 'max_views') IS NULL THEN (cfg ->> 'max_views_default')::int
               WHEN (p_body -> 'max_views')::text = 'null' THEN NULL ELSE (p_body ->> 'max_views')::int END;
  INSERT INTO public.report_embeds (report_view_id, label, params, row_scope, token, secret, created_by, expires_at, max_views, password_hash, password_salt)
  VALUES (v.id, coalesce(p_body ->> 'label', ''), coalesce(p_body -> 'params', '{}'::jsonb), coalesce(p_body -> 'row_scope', '{}'::jsonb),
          p_body ->> 'token', p_body ->> 'secret', a, now() + make_interval(days => days), maxv,
          nullif(p_body ->> 'password_hash', ''), nullif(p_body ->> 'password_salt', ''))
  RETURNING report_embeds.id, report_embeds.expires_at INTO id, exp;
  PERFORM public.log_audit_write('report_embed_created', 'report_embed', id, NULL,
    jsonb_build_object('report_view_id', v.id, 'label', coalesce(p_body ->> 'label', ''), 'expires_at', exp, 'max_views', maxv), btrim(p_reason));
  RETURN jsonb_build_object('id', id, 'report_view_id', v.id, 'label', coalesce(p_body ->> 'label', ''),
    'expires_at', exp, 'max_views', maxv, 'token', p_body ->> 'token');
END $$;
REVOKE ALL ON FUNCTION report_embed_create(jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION report_embed_create(jsonb, text) TO pmis_app;

-- Revokes an embed (creator or System Admin). Opening it afterwards answers 410.
CREATE OR REPLACE FUNCTION report_embed_revoke(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); v record;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO v FROM public.report_embeds WHERE id = p_id;
  IF v.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF v.created_by <> a AND NOT public.app_actor_is_system_admin() THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the creator or a System Admin revokes an embed.'));
  END IF;
  IF v.revoked_at IS NOT NULL THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The embed is already revoked.')); END IF;
  UPDATE public.report_embeds SET revoked_at = now(), revoked_reason = btrim(p_reason), revoked_by = a WHERE id = p_id;
  PERFORM public.log_audit_write('report_embed_revoked', 'report_embed', p_id, jsonb_build_object('revoked_at', v.revoked_at), jsonb_build_object('revoked_at', now(), 'reason', btrim(p_reason)), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'revoked_at', now());
END $$;
REVOKE ALL ON FUNCTION report_embed_revoke(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION report_embed_revoke(uuid, text) TO pmis_app;

-- The caller's embeds; a System Admin sees every embed (the token and the secret are never listed).
CREATE OR REPLACE FUNCTION report_embed_list() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC), '[]'::jsonb)
    FROM (SELECT e.id, e.report_view_id, sv.name AS report_name, e.label, e.row_scope, e.created_by, u.display_name AS created_by_name,
                 e.created_at, e.expires_at, e.max_views, e.view_count, e.last_opened_at, e.revoked_at, e.revoked_reason, e.locked_until, (e.password_hash IS NOT NULL) AS has_password,
                 (e.created_by = public.app_actor()) AS mine
            FROM public.report_embeds e JOIN public.saved_views sv ON sv.id = e.report_view_id
            JOIN public.users u ON u.id = e.created_by
           WHERE e.created_by = public.app_actor() OR public.app_actor_is_system_admin()
           ORDER BY e.created_at DESC LIMIT 200) q
$$;
REVOKE ALL ON FUNCTION report_embed_list() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION report_embed_list() TO pmis_app;

-- Resolves a token to its envelope (never the secret's other half: the API verifies the signature with the secret).
-- Answers 404 unknown, 410 expired / revoked / view cap reached / creator lost reports.view. No open is counted here.
CREATE OR REPLACE FUNCTION report_embed_resolve(p_token text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v record;
BEGIN
  IF p_token IS NULL OR length(p_token) NOT BETWEEN 40 AND 200 THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO v FROM public.report_embeds WHERE token = p_token;
  IF v.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF v.revoked_at IS NOT NULL THEN PERFORM public.wf_err('gone', jsonb_build_object('detail', 'The embed was revoked.')); END IF;
  IF v.expires_at <= now() THEN PERFORM public.wf_err('gone', jsonb_build_object('detail', 'The embed expired.')); END IF;
  IF v.max_views IS NOT NULL AND v.view_count >= v.max_views THEN PERFORM public.wf_err('gone', jsonb_build_object('detail', 'The embed reached its view limit.')); END IF;
  IF v.locked_until IS NOT NULL AND v.locked_until > now() THEN PERFORM public.wf_err('gone', jsonb_build_object('detail', 'The embed is locked after failed password attempts.')); END IF;
  IF NOT public.app_has_permission(v.created_by, 'reports', 'view') THEN
    PERFORM public.wf_err('gone', jsonb_build_object('detail', 'The embed creator no longer holds the report right.'));
  END IF;
  RETURN jsonb_build_object('id', v.id, 'report_view_id', v.report_view_id, 'label', v.label, 'params', v.params,
    'row_scope', v.row_scope, 'secret', v.secret, 'expires_at', v.expires_at, 'max_views', v.max_views,
    'view_count', v.view_count, 'created_by', v.created_by, 'has_password', v.password_hash IS NOT NULL,
    'password_hash', v.password_hash, 'password_salt', v.password_salt);
END $$;
REVOKE ALL ON FUNCTION report_embed_resolve(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION report_embed_resolve(text) TO pmis_app;

-- Counts one open: 30 opens per minute per hashed address at most, then rate_limited. Writes the detailed open log
-- (time + hashed address + opener) and the audit row for the first open; updates the view count and last-opened stamp.
CREATE OR REPLACE FUNCTION report_embed_open(p_id uuid, p_addr_hash text, p_user_agent text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); v record; first_open boolean;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_addr_hash IS NULL OR length(p_addr_hash) <> 64 OR p_addr_hash !~ '^[0-9a-f]{64}$' THEN
    PERFORM public.wfe_err1('/addr_hash', 'invalid', 'The address hash is 64 hex characters.');
  END IF;
  IF (SELECT count(*) FROM public.report_embed_opens WHERE addr_hash = p_addr_hash AND opened_at >= now() - interval '1 minute') >= 30 THEN
    PERFORM public.wf_err('rate_limited', jsonb_build_object('detail', 'Too many embed opens from this address.'));
  END IF;
  SELECT * INTO v FROM public.report_embeds WHERE id = p_id FOR UPDATE;
  IF v.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF v.revoked_at IS NOT NULL OR v.expires_at <= now() OR (v.max_views IS NOT NULL AND v.view_count >= v.max_views) THEN
    PERFORM public.wf_err('gone', jsonb_build_object('detail', 'The embed is no longer open.'));
  END IF;
  first_open := v.view_count = 0;
  INSERT INTO public.report_embed_opens (embed_id, opened_at, opened_by, addr_hash, user_agent)
  VALUES (p_id, now(), a, p_addr_hash, left(p_user_agent, 500));
  UPDATE public.report_embeds SET view_count = view_count + 1, last_opened_at = now() WHERE id = p_id;
  IF first_open THEN
    PERFORM public.log_audit_write('report_embed_opened', 'report_embed', p_id, jsonb_build_object('view_count', 0), jsonb_build_object('view_count', 1, 'opened_by', a), 'First open of a signed embed.');
  END IF;
  RETURN jsonb_build_object('id', p_id, 'view_count', v.view_count + 1);
END $$;
REVOKE ALL ON FUNCTION report_embed_open(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION report_embed_open(uuid, text, text) TO pmis_app;

-- Optional password + view-limit management (creator or System Admin). Rotating the password invalidates the old
-- one at once (one hash on the row) and clears the lockout. Plaintext never reaches the database.
CREATE OR REPLACE FUNCTION report_embed_set_password(p_id uuid, p_hash text, p_salt text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); v record;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF length(coalesce(p_hash, '')) <> 128 OR length(coalesce(p_salt, '')) <> 32 THEN
    PERFORM public.wfe_err1('/password', 'invalid', 'A password hash and salt are required.');
  END IF;
  SELECT * INTO v FROM public.report_embeds WHERE id = p_id FOR UPDATE;
  IF v.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF v.created_by <> a AND NOT public.app_actor_is_system_admin() THEN PERFORM public.wf_err('action_forbidden'); END IF;
  UPDATE public.report_embeds SET password_hash = p_hash, password_salt = p_salt, failed_attempts = 0, locked_until = NULL WHERE id = p_id;
  PERFORM public.log_audit_write('report_embed_password_set', 'report_embed', p_id, NULL, jsonb_build_object('has_password', true), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'has_password', true);
END $$;
REVOKE ALL ON FUNCTION report_embed_set_password(uuid, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION report_embed_set_password(uuid, text, text, text) TO pmis_app;

CREATE OR REPLACE FUNCTION report_embed_remove_password(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); v record;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO v FROM public.report_embeds WHERE id = p_id FOR UPDATE;
  IF v.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF v.created_by <> a AND NOT public.app_actor_is_system_admin() THEN PERFORM public.wf_err('action_forbidden'); END IF;
  UPDATE public.report_embeds SET password_hash = NULL, password_salt = NULL, failed_attempts = 0, locked_until = NULL WHERE id = p_id;
  PERFORM public.log_audit_write('report_embed_password_removed', 'report_embed', p_id, NULL, jsonb_build_object('has_password', false), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'has_password', false);
END $$;
REVOKE ALL ON FUNCTION report_embed_remove_password(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION report_embed_remove_password(uuid, text) TO pmis_app;

CREATE OR REPLACE FUNCTION report_embed_set_limit(p_id uuid, p_max_views integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); v record;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_max_views IS NOT NULL AND p_max_views NOT BETWEEN 1 AND 100000 THEN
    PERFORM public.wfe_err1('/max_views', 'invalid', 'The view limit is 1 to 100000 or null.');
  END IF;
  SELECT * INTO v FROM public.report_embeds WHERE id = p_id FOR UPDATE;
  IF v.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF v.created_by <> a AND NOT public.app_actor_is_system_admin() THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF p_max_views IS NOT NULL AND p_max_views < v.view_count THEN
    PERFORM public.wfe_err1('/max_views', 'invalid', 'The view limit is not below the opens already counted.');
  END IF;
  UPDATE public.report_embeds SET max_views = p_max_views WHERE id = p_id;
  PERFORM public.log_audit_write('report_embed_limit_set', 'report_embed', p_id, jsonb_build_object('max_views', v.max_views), jsonb_build_object('max_views', p_max_views), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'max_views', p_max_views, 'view_count', v.view_count);
END $$;
REVOKE ALL ON FUNCTION report_embed_set_limit(uuid, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION report_embed_set_limit(uuid, integer, text) TO pmis_app;

-- Password attempt bookkeeping: a failure counts towards the lockout in reports.embed; a success clears it.
CREATE OR REPLACE FUNCTION report_embed_password_attempt(p_id uuid, p_ok boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.report_embed_cfg(); v record; n int;
BEGIN
  SELECT * INTO v FROM public.report_embeds WHERE id = p_id FOR UPDATE;
  IF v.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_ok THEN
    UPDATE public.report_embeds SET failed_attempts = 0, locked_until = NULL WHERE id = p_id;
    RETURN jsonb_build_object('locked', false, 'failed_attempts', 0);
  END IF;
  n := v.failed_attempts + 1;
  IF n >= coalesce((cfg ->> 'max_failed_attempts')::int, 5) THEN
    UPDATE public.report_embeds SET failed_attempts = n,
      locked_until = now() + make_interval(mins => coalesce((cfg ->> 'lock_minutes')::int, 30)) WHERE id = p_id;
    PERFORM public.log_audit_write('report_embed_locked', 'report_embed', p_id, NULL, jsonb_build_object('failed_attempts', n), 'Embed locked after failed password attempts.');
    RETURN jsonb_build_object('locked', true, 'failed_attempts', n);
  END IF;
  UPDATE public.report_embeds SET failed_attempts = n WHERE id = p_id;
  RETURN jsonb_build_object('locked', false, 'failed_attempts', n);
END $$;
REVOKE ALL ON FUNCTION report_embed_password_attempt(uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION report_embed_password_attempt(uuid, boolean) TO pmis_app;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('report_signed_embed_applied', 'workflow', NULL,
        jsonb_build_object('migration', 10144, 'setting', 'reports.embed',
          'note', 'Signed embeds for the executive portal (P1-12): a signed, revocable, expiring envelope for one saved-view report, read-only and row-restricted per viewer. The refused public link is never built. Off by default.'),
        'Signed embed for the executive portal (migration 10144, R1-9).');
