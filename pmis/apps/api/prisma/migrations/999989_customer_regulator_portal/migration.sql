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
    NEW.allow_prices := false;
    NEW.allow_contacts := false;
    NEW.sensitive := true;
  END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'dashboard_share_portal_guard'
                   AND tgrelid = 'public.dashboard_share_links'::regclass) THEN
    CREATE TRIGGER dashboard_share_portal_guard
  BEFORE INSERT OR UPDATE OF audience, is_public, allow_prices, allow_contacts
  ON public.dashboard_share_links FOR EACH ROW EXECUTE FUNCTION public.dashboard_share_portal_guard();
  END IF;
END $$;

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
  rid uuid; exp timestamptz;
BEGIN
  IF actor IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF th !~ '^[0-9a-f]{64}$' THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF char_length(lbl) > 120 THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF kind NOT IN ('dashboard', 'report', 'report_pack', 'board_pack') THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF aud NOT IN ('internal', 'customer', 'regulator') THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF aud <> 'internal' AND (NOT pub OR proj IS NULL OR party IS NULL) THEN PERFORM public.wf_err('validation_failed'); END IF;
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
     snapshot, snapshot_as_of, passcode_hash, sensitive, max_views, rate_limit_per_min, allow_contacts, allow_prices, audience, external_party_id)
  VALUES (th, lbl, params, actor, exp, kind, tid, proj, pub,
     CASE WHEN pub THEN p -> 'snapshot' END,
     CASE WHEN pub THEN coalesce(nullif(p ->> 'snapshot_as_of', '')::timestamptz, now()) END,
     nullif(btrim(coalesce(p ->> 'passcode_hash', '')), ''), sens,
     nullif(p ->> 'max_views', '')::integer,
     least(600, greatest(1, coalesce(nullif(p ->> 'rate_limit_per_min', '')::integer, (cfg ->> 'rate_limit_per_min')::integer))),
     CASE WHEN aud = 'internal' THEN allow_c ELSE false END, CASE WHEN aud = 'internal' THEN allow_p ELSE false END, aud, party)
  RETURNING id INTO rid;
  PERFORM public.idm_audit('dashboard_share_created', 'dashboard_share_link', rid::text, NULL,
    jsonb_build_object('label', lbl, 'target_kind', kind, 'target_id', tid, 'project_id', proj,
      'is_public', pub, 'days', days, 'expires_at', exp, 'token_hash', th,
      'allow_contacts', allow_c, 'allow_prices', allow_p, 'sensitive', sens, 'audience', aud, 'external_party_id', party), p_reason);
  PERFORM public.share_link_outbox(rid, 'share_link_created',
    jsonb_build_object('target_kind', kind, 'target_id', tid, 'project_id', proj, 'is_public', pub, 'expires_at', exp));
  RETURN jsonb_build_object('id', rid, 'label', lbl, 'params', params, 'expires_at', exp,
    'target_kind', kind, 'target_id', tid, 'project_id', proj, 'is_public', pub,
    'allow_contacts', allow_c, 'allow_prices', allow_p, 'sensitive', sens, 'audience', aud, 'external_party_id', party,
    'max_views', nullif(p ->> 'max_views', '')::integer, 'view_count', 0);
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

