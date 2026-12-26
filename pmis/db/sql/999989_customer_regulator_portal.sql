-- 999989_customer_regulator_portal (item 24): customer/regulator portal over the
-- ONE share engine (dashboard_share_links, 999686) and QR labels (999685).
-- No parallel portal table: a portal link is a public snapshot link with
-- audience customer|regulator, bound to one project and one external party,
-- read-only, prices/contacts always hidden, passcode mandatory, expiry/revoke/
-- audit/rate-limit inherited from the share engine. Both audiences OFF by
-- default (share_links.customer_portal_enabled / regulator_portal_enabled);
-- an admin enables each from Settings > Dashboard > Share links. The database
-- trigger below is the authoritative guard, the API checks first for a clean 403.
-- Mirror: db/sql/999989_customer_regulator_portal.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);
ALTER TABLE public.dashboard_share_links ADD COLUMN IF NOT EXISTS audience text NOT NULL DEFAULT 'internal';
ALTER TABLE public.dashboard_share_links ADD COLUMN IF NOT EXISTS external_party_id uuid;
ALTER TABLE public.dashboard_share_links ADD COLUMN IF NOT EXISTS portal_scope jsonb NOT NULL DEFAULT '{}'::jsonb;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dashboard_share_links_audience_chk') THEN
    ALTER TABLE public.dashboard_share_links ADD CONSTRAINT dashboard_share_links_audience_chk
      CHECK (audience IN ('internal', 'customer', 'regulator'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dashboard_share_links_external_party_fk') THEN
    ALTER TABLE public.dashboard_share_links ADD CONSTRAINT dashboard_share_links_external_party_fk
      FOREIGN KEY (external_party_id) REFERENCES public.external_parties(id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dashboard_share_links_portal_chk') THEN
    ALTER TABLE public.dashboard_share_links ADD CONSTRAINT dashboard_share_links_portal_chk
      CHECK (audience = 'internal' OR (is_public AND project_id IS NOT NULL AND external_party_id IS NOT NULL
             AND allow_prices = false AND allow_contacts = false AND passcode_hash IS NOT NULL));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS dashboard_share_links_audience_idx
  ON public.dashboard_share_links (audience, project_id) WHERE audience <> 'internal';

INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('share_links.customer_portal_enabled', 'false'::jsonb, 'Customer portal share links (item 24). Off by default.', now()),
  ('share_links.regulator_portal_enabled', 'false'::jsonb, 'Regulator portal share links (item 24). Off by default.', now())
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('share_links.customer_portal_enabled', 'dashboard', 'bool', 'false'::jsonb, 'admin_save_share_links', '/settings/dashboard', 'Customer portal snapshot links are enabled. Off by default.', 'customer/regulator portal (999989)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"switch","section":"dashboard/share-links","label_en":"Customer portal links","label_ar":"روابط بوابة العميل","order":209}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/dashboard","en":"Share links","ar":"روابط المشاركة"}]'::jsonb),
  ('share_links.regulator_portal_enabled', 'dashboard', 'bool', 'false'::jsonb, 'admin_save_share_links', '/settings/dashboard', 'Regulator portal snapshot links are enabled. Off by default.', 'customer/regulator portal (999989)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"switch","section":"dashboard/share-links","label_en":"Regulator portal links","label_ar":"روابط بوابة المنظم","order":210}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/dashboard","en":"Share links","ar":"روابط المشاركة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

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
    'expiry_warning_days', least(30, greatest(0, coalesce((v -> 'share_links.expiry_warning_days')::integer, 3))),
    'customer_portal_enabled', coalesce((v -> 'share_links.customer_portal_enabled')::boolean, false),
    'regulator_portal_enabled', coalesce((v -> 'share_links.regulator_portal_enabled')::boolean, false));
END $$;

CREATE OR REPLACE FUNCTION public.dashboard_share_portal_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.share_links_cfg();
BEGIN
  IF NEW.audience IN ('customer', 'regulator') THEN
    IF (cfg ->> 'kill_switch')::boolean OR NOT (cfg ->> 'public_enabled')::boolean
       OR NOT coalesce((cfg ->> (NEW.audience || '_portal_enabled'))::boolean, false) THEN
      RAISE EXCEPTION 'customer/regulator portal links are switched off' USING ERRCODE = 'insufficient_privilege';
    END IF;
    -- Explicit portal binding (not only the CHECK constraint): public, one
    -- project, one external party and a passcode are all mandatory.
    IF NOT NEW.is_public OR NEW.project_id IS NULL OR NEW.external_party_id IS NULL
       OR NEW.passcode_hash IS NULL OR btrim(NEW.passcode_hash) = '' THEN
      RAISE EXCEPTION 'customer/regulator portal link requires a public project/party binding and a passcode'
        USING ERRCODE = 'check_violation';
    END IF;
    -- The stored snapshot must be the bound project's portal snapshot; a
    -- swapped portfolio/other-project snapshot never rides a portal link.
    IF NEW.snapshot IS NOT NULL AND (
         coalesce(NEW.snapshot ->> 'audience', '') <> NEW.audience
      OR coalesce(NEW.snapshot #>> '{project,id}', '') <> NEW.project_id::text
      OR coalesce(NEW.snapshot #>> '{external_party,id}', '') <> NEW.external_party_id::text
      OR coalesce(NEW.snapshot ->> 'read_only', '') <> 'true') THEN
      RAISE EXCEPTION 'customer/regulator portal snapshot is not bound to its project and external party'
        USING ERRCODE = 'check_violation';
    END IF;
    NEW.allow_prices := false;
    NEW.allow_contacts := false;
    NEW.sensitive := true;
    NEW.portal_scope := jsonb_build_object('audience', NEW.audience, 'project_id', NEW.project_id,
      'external_party_id', NEW.external_party_id, 'target_kind', NEW.target_kind, 'read_only', true);
  ELSE
    NEW.external_party_id := NULL;
    NEW.portal_scope := '{}'::jsonb;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS dashboard_share_portal_guard ON public.dashboard_share_links;
CREATE TRIGGER dashboard_share_portal_guard
  BEFORE INSERT OR UPDATE OF audience, is_public, allow_prices, allow_contacts, external_party_id, project_id,
    passcode_hash, portal_scope, sensitive, snapshot, target_kind
  ON public.dashboard_share_links FOR EACH ROW EXECUTE FUNCTION public.dashboard_share_portal_guard();

-- Same create door, expanded with audience/external_party_id (999686 body otherwise unchanged).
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
  aud text := coalesce(nullif(btrim(coalesce(p ->> 'audience', '')), ''), 'internal');
  party uuid := nullif(p ->> 'external_party_id', '')::uuid;
  rid uuid; exp timestamptz; scope jsonb;
BEGIN
  IF actor IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF th !~ '^[0-9a-f]{64}$' THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF char_length(lbl) > 120 THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF kind NOT IN ('dashboard', 'report', 'report_pack', 'board_pack') THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF aud NOT IN ('internal', 'customer', 'regulator') THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF aud <> 'internal' AND (NOT pub OR proj IS NULL OR party IS NULL) THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF aud <> 'internal' AND kind <> 'dashboard' THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF aud <> 'internal' AND nullif(btrim(coalesce(p ->> 'passcode_hash', '')), '') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/passcode', 'required', 'A customer/regulator portal link requires a passcode.')));
  END IF;
  -- Enforced values from here on: audit and the return below report these,
  -- never the raw request, for a portal link.
  IF aud <> 'internal' THEN allow_c := false; allow_p := false; sens := true;
  ELSE party := NULL; END IF;
  scope := CASE WHEN aud = 'internal' THEN '{}'::jsonb
    ELSE jsonb_build_object('audience', aud, 'project_id', proj,
      'external_party_id', party, 'target_kind', kind, 'read_only', true) END;
  IF aud <> 'internal' AND NOT EXISTS (SELECT 1 FROM public.external_parties ep WHERE ep.id = party AND ep.is_active) THEN
    PERFORM public.wf_err('not_found');
  END IF;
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
    IF aud <> 'internal' AND (
         coalesce(p -> 'snapshot' ->> 'audience', '') <> aud
      OR coalesce(p -> 'snapshot' #>> '{project,id}', '') <> proj::text
      OR coalesce(p -> 'snapshot' #>> '{external_party,id}', '') <> party::text
      OR coalesce(p -> 'snapshot' ->> 'read_only', '') <> 'true') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/snapshot', 'portal_snapshot_mismatch',
          'A portal snapshot must be the bound project/external-party summary.')));
    END IF;
    IF sens AND (cfg ->> 'passcode_required_sensitive')::boolean
       AND nullif(btrim(coalesce(p ->> 'passcode_hash', '')), '') IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/passcode', 'required', 'A sensitive public target requires a passcode.')));
    END IF;
  END IF;
  exp := now() + make_interval(days => days);
  INSERT INTO public.dashboard_share_links
    (token_hash, label, params, created_by, expires_at, target_kind, target_id, project_id, is_public,
     snapshot, snapshot_as_of, passcode_hash, sensitive, max_views, rate_limit_per_min, allow_contacts, allow_prices, audience, external_party_id, portal_scope)
  VALUES (th, lbl, params, actor, exp, kind, tid, proj, pub,
     CASE WHEN pub THEN p -> 'snapshot' END,
     CASE WHEN pub THEN coalesce(nullif(p ->> 'snapshot_as_of', '')::timestamptz, now()) END,
     nullif(btrim(coalesce(p ->> 'passcode_hash', '')), ''), sens,
     nullif(p ->> 'max_views', '')::integer,
     least(600, greatest(1, coalesce(nullif(p ->> 'rate_limit_per_min', '')::integer, (cfg ->> 'rate_limit_per_min')::integer))),
     allow_c, allow_p, aud, party, scope)
  RETURNING id INTO rid;
  PERFORM public.idm_audit('dashboard_share_created', 'dashboard_share_link', rid::text, NULL,
    jsonb_build_object('label', lbl, 'target_kind', kind, 'target_id', tid, 'project_id', proj,
      'is_public', pub, 'days', days, 'expires_at', exp, 'token_hash', th,
      'allow_contacts', allow_c, 'allow_prices', allow_p, 'sensitive', sens, 'audience', aud, 'external_party_id', party, 'portal_scope', scope), p_reason);
  PERFORM public.share_link_outbox(rid, 'share_link_created',
    jsonb_build_object('target_kind', kind, 'target_id', tid, 'project_id', proj, 'is_public', pub, 'expires_at', exp));
  RETURN jsonb_build_object('id', rid, 'label', lbl, 'params', params, 'expires_at', exp,
    'target_kind', kind, 'target_id', tid, 'project_id', proj, 'is_public', pub,
    'allow_contacts', allow_c, 'allow_prices', allow_p, 'sensitive', sens, 'audience', aud, 'external_party_id', party,
    'portal_scope', scope, 'max_views', nullif(p ->> 'max_views', '')::integer, 'view_count', 0);
END $$;

CREATE OR REPLACE FUNCTION public.dashboard_share_list() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC), '[]'::jsonb)
    FROM (SELECT s.id, s.label, s.params, s.created_at, s.expires_at, s.revoked_at, s.open_count, s.last_opened_at,
                 s.target_kind, s.target_id, s.project_id, s.is_public, s.view_count, s.max_views,
                 s.rate_limit_per_min, s.allow_contacts, s.allow_prices, s.sensitive,
                 s.audience, s.external_party_id, s.portal_scope,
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

-- Settings save/read doors carry the portal switches (999686 bodies otherwise unchanged):
-- without this the screen switches could never persist and the portal could never activate.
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
             + public.settings_etag('share_links.expiry_warning_days')
             + public.settings_etag('share_links.customer_portal_enabled')
             + public.settings_etag('share_links.regulator_portal_enabled'),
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
  cur := public.share_links_cfg();
  nxt := jsonb_build_object(
    'public_enabled', coalesce((p_body ->> 'public_enabled')::boolean, false),
    'allowed_targets', targets,
    'max_ttl_days', coalesce((p_body ->> 'max_ttl_days')::integer, 30),
    'kill_switch', coalesce((p_body ->> 'kill_switch')::boolean, false),
    'allow_contacts', coalesce((p_body ->> 'allow_contacts')::boolean, false),
    'allow_prices', coalesce((p_body ->> 'allow_prices')::boolean, false),
    'passcode_required_sensitive', coalesce((p_body ->> 'passcode_required_sensitive')::boolean, true),
    'rate_limit_per_min', coalesce((p_body ->> 'rate_limit_per_min')::integer, 60),
    'expiry_warning_days', coalesce((p_body ->> 'expiry_warning_days')::integer, 3),
    'customer_portal_enabled', coalesce((p_body ->> 'customer_portal_enabled')::boolean, (cur ->> 'customer_portal_enabled')::boolean, false),
    'regulator_portal_enabled', coalesce((p_body ->> 'regulator_portal_enabled')::boolean, (cur ->> 'regulator_portal_enabled')::boolean, false));
  IF (nxt ->> 'max_ttl_days')::integer NOT BETWEEN 1 AND 365
     OR (nxt ->> 'rate_limit_per_min')::integer NOT BETWEEN 1 AND 600
     OR (nxt ->> 'expiry_warning_days')::integer NOT BETWEEN 0 AND 30 THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  PERFORM 1 FROM public.settings WHERE key LIKE 'share_links.%' FOR UPDATE;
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

-- Public door enforces the per-audience switch and party activity on EXISTING links too
-- (999686 body otherwise unchanged), so switching a portal off stops its links at once.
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
  ELSIF r.audience IN ('customer', 'regulator')
     AND NOT coalesce((cfg ->> (r.audience || '_portal_enabled'))::boolean, false) THEN
    status := 'forbidden'; refuse := 'portal_disabled';
  ELSIF r.audience IN ('customer', 'regulator') AND NOT EXISTS (
       SELECT 1 FROM public.external_parties ep WHERE ep.id = r.external_party_id AND ep.is_active) THEN
    status := 'gone'; refuse := 'external_party_inactive';
  ELSIF r.audience IN ('customer', 'regulator')
     AND (r.passcode_hash IS NULL OR btrim(r.passcode_hash) = '') THEN
    status := 'forbidden'; refuse := 'portal_passcode_missing';
  ELSIF r.audience IN ('customer', 'regulator') AND (
       coalesce(r.snapshot ->> 'audience', '') <> r.audience
    OR coalesce(r.snapshot #>> '{project,id}', '') <> coalesce(r.project_id::text, '')
    OR coalesce(r.snapshot #>> '{external_party,id}', '') <> coalesce(r.external_party_id::text, '')
    OR coalesce(r.snapshot ->> 'read_only', '') <> 'true') THEN
    status := 'gone'; refuse := 'portal_snapshot_mismatch';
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
      'passcode_hash', r.passcode_hash,
      'allow_contacts', CASE WHEN r.audience = 'internal' THEN r.allow_contacts ELSE false END,
      'allow_prices', CASE WHEN r.audience = 'internal' THEN r.allow_prices ELSE false END,
      'audience', r.audience, 'external_party_id', r.external_party_id,
      'portal_scope', CASE WHEN r.audience = 'internal' THEN '{}'::jsonb ELSE r.portal_scope END);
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
    'allow_contacts', CASE WHEN r.audience = 'internal' THEN r.allow_contacts ELSE false END,
    'allow_prices', CASE WHEN r.audience = 'internal' THEN r.allow_prices ELSE false END,
    'audience', r.audience, 'external_party_id', r.external_party_id,
    'portal_scope', CASE WHEN r.audience = 'internal' THEN '{}'::jsonb ELSE r.portal_scope END,
    'snapshot', r.snapshot);
END $$;

-- 6. Hourly tick (rides the existing notification-policy step; no parallel cron) -------------------------

-- Internal resolve (999686 body) now also returns the portal binding, so the
-- envelope names its audience/external party/scope instead of hiding them.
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
    jsonb_build_object('label', r.label, 'target_kind', r.target_kind, 'token_hash', th,
      'audience', r.audience, 'external_party_id', r.external_party_id), NULL);
  RETURN jsonb_build_object('id', r.id, 'label', r.label, 'params', r.params, 'expires_at', r.expires_at,
    'target_kind', r.target_kind, 'target_id', r.target_id, 'project_id', r.project_id, 'is_public', r.is_public,
    'audience', r.audience, 'external_party_id', r.external_party_id,
    'portal_scope', CASE WHEN r.audience = 'internal' THEN '{}'::jsonb ELSE r.portal_scope END,
    'created_by', (SELECT display_name FROM public.users WHERE id = r.created_by));
END $$;

-- Project-scoped portal snapshot (item 24): the ONLY snapshot a customer/regulator
-- link serves. Bound to one project + one active external party by construction;
-- no prices, contacts, addresses or coordinates ever leave through this door.
CREATE OR REPLACE FUNCTION public.dashboard_share_portal_snapshot(p_project uuid, p_party uuid, p_audience text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pr record; ep record; sites_total integer; by_status jsonb;
BEGIN
  -- grant-gate: signed-in creator only; returns the one bound project/party summary, nothing else
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_audience NOT IN ('customer', 'regulator') OR p_project IS NULL OR p_party IS NULL THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  SELECT id, code, name_en, name_ar, status, project_type, region_id INTO pr
    FROM public.projects WHERE id = p_project AND coalesce(is_active, true)
      AND status NOT IN ('complete', 'terminated');
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT id, name, type INTO ep FROM public.external_parties WHERE id = p_party AND is_active;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT count(*) INTO sites_total FROM public.sites WHERE project_id = p_project AND is_active;
  SELECT coalesce(jsonb_object_agg(overall_status, n), '{}'::jsonb) INTO by_status FROM (
    SELECT overall_status::text AS overall_status, count(*) AS n FROM public.sites
     WHERE project_id = p_project AND is_active GROUP BY overall_status) s;
  RETURN jsonb_build_object(
    'audience', p_audience, 'read_only', true,
    'project', jsonb_build_object('id', pr.id, 'code', pr.code, 'name_en', pr.name_en,
      'name_ar', pr.name_ar, 'status', pr.status, 'project_type', pr.project_type, 'region_id', pr.region_id),
    'external_party', jsonb_build_object('id', ep.id, 'name', ep.name, 'type', ep.type),
    'sites_total', sites_total, 'sites_by_status', by_status,
    'snapshot_as_of', now());
END $$;

-- Grants for the two NEW functions above (999686 pattern: nothing public by
-- default). The snapshot door is called by the API (pmis_app) and owned by
-- pmis_definer; the guard is a trigger function, so pmis_app gets nothing.
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'dashboard_share_portal_guard()',
    'dashboard_share_portal_snapshot(uuid,uuid,text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.dashboard_share_portal_snapshot(uuid, uuid, text) TO pmis_app;
    REVOKE ALL ON FUNCTION public.dashboard_share_portal_guard() FROM pmis_app;
  END IF;
END $$;
