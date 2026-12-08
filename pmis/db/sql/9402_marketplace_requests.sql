-- 9402_marketplace_requests (contract 0.15.5073, FT-32 PART 2): the App Marketplace approval workflow.
-- Mirror: db/sql/9402_marketplace_requests.sql (kept byte-identical).
--
-- Role separation (requester / approver / installer), modeled on 0873 access_requests: anyone signed in asks for a part
-- to be installed, removed, suspended, resumed or rolled back; a System Admin other than the requester approves or
-- declines with a reason; a System Admin other than the requester applies an approved request (the flip itself stays
-- with the owning route's existing door, exactly as 0873 leaves the grant to the profile editor). A requester may
-- withdraw an open request; open requests expire after marketplace.approvals.request_ttl_days (default 30), computed
-- lazily at read/decision time (no background job). A rollback apply restores the target release's settings snapshot
-- (updates only, never deletes; data is never lost). The request row, every decision and every apply are audited.
-- Notices reuse the existing assignment_request kind. No new permission key. Additive, SAFE TO REPEAT.

CREATE TABLE IF NOT EXISTS marketplace_requests (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  card_key         text NOT NULL CHECK (card_key ~ '^[a-z]+:[a-z0-9_.-]{1,79}$'),
  action           text NOT NULL CHECK (action IN ('install', 'remove', 'suspend', 'resume', 'rollback')),
  release_id       uuid REFERENCES marketplace_releases (id) ON UPDATE CASCADE,
  requested_by     uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  note             text CHECK (note IS NULL OR char_length(note) <= 300),
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'approved', 'declined', 'withdrawn', 'expired', 'applied')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  expires_at       timestamptz NOT NULL,
  decided_by       uuid REFERENCES users (id) ON UPDATE CASCADE,
  decided_at       timestamptz,
  decision_reason  text CHECK (decision_reason IS NULL OR char_length(decision_reason) BETWEEN 3 AND 1000),
  applied_by       uuid REFERENCES users (id) ON UPDATE CASCADE,
  applied_at       timestamptz,
  row_version      integer NOT NULL DEFAULT 1,
  CONSTRAINT marketplace_requests_decided_pair CHECK ((status = 'open') = (decided_at IS NULL)),
  CONSTRAINT marketplace_requests_applied_pair CHECK ((status = 'applied') = (applied_at IS NOT NULL)),
  CONSTRAINT marketplace_requests_rollback_target CHECK (action <> 'rollback' OR release_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS marketplace_requests_status ON marketplace_requests (status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS marketplace_requests_one_open ON marketplace_requests (requested_by, card_key, action) WHERE status = 'open';
ALTER TABLE marketplace_requests ENABLE ROW LEVEL SECURITY;   -- no policy: only the doors below (owner pmis_definer, BYPASSRLS)
GRANT SELECT, INSERT, UPDATE ON marketplace_requests TO pmis_definer;

-- The approvals settings (Settings; System Admin writes; view with admin.settings). Defaults: a request lives 30 days,
-- approvers are alerted (the 0873 precedent notifies unconditionally), records are kept 365 days and never deleted
-- (the retention figure is informational; the data reset keeps the table).
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('marketplace.approvals', '{"request_ttl_days": 30, "alerts": true, "retention_days": 365, "version": 1}'::jsonb,
        'FT-32 PART 2: approval workflow of the App Marketplace (migration 9402). System Admin writes.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.marketplace_approvals_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'marketplace approvals: admin.settings view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'marketplace.approvals';
  RETURN jsonb_build_object('request_ttl_days', coalesce((v ->> 'request_ttl_days')::int, 30),
                            'alerts', coalesce((v ->> 'alerts')::boolean, true),
                            'retention_days', coalesce((v ->> 'retention_days')::int, 365),
                            'version', coalesce((v ->> 'version')::int, 1));
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_marketplace_approvals(p_request_ttl_days integer, p_alerts boolean, p_retention_days integer, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur jsonb; v int; before jsonb; nv jsonb;
BEGIN
  IF a IS NULL OR NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'marketplace approvals: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_request_ttl_days IS NULL OR p_request_ttl_days < 1 OR p_request_ttl_days > 365 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/request_ttl_days', 'code', 'out_of_range', 'message', '1 to 365 days.'))));
  END IF;
  IF p_alerts IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/alerts', 'code', 'required', 'message', 'true or false.')))); END IF;
  IF p_retention_days IS NULL OR p_retention_days < 30 OR p_retention_days > 3650 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/retention_days', 'code', 'out_of_range', 'message', '30 to 3650 days.'))));
  END IF;
  SELECT s.value INTO cur FROM public.settings s WHERE s.key = 'marketplace.approvals' FOR UPDATE;
  v := coalesce((cur ->> 'version')::int, 1);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := jsonb_build_object('request_ttl_days', coalesce((cur ->> 'request_ttl_days')::int, 30),
                               'alerts', coalesce((cur ->> 'alerts')::boolean, true),
                               'retention_days', coalesce((cur ->> 'retention_days')::int, 365),
                               'version', v);
  nv := jsonb_build_object('request_ttl_days', p_request_ttl_days, 'alerts', p_alerts, 'retention_days', p_retention_days, 'version', v + 1);
  UPDATE public.settings SET value = nv, updated_by = a, updated_at = clock_timestamp() WHERE key = 'marketplace.approvals';
  PERFORM public.log_audit_write('marketplace_approvals_update', 'setting', 'marketplace.approvals', before, nv, btrim(p_reason));
  RETURN jsonb_build_object('request_ttl_days', p_request_ttl_days, 'alerts', p_alerts, 'retention_days', p_retention_days, 'version', v + 1);
END $$;

-- Lazily expires open requests past their ttl (no background job; runs at the top of each door).
-- grant-gate: SECURITY DEFINER write with no caller check; definer-only, never granted to the app role (audit batch 2, 1c75c3ed4e).
CREATE OR REPLACE FUNCTION public.marketplace_requests_expire() RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.marketplace_requests SET status = 'expired', decided_at = now(), row_version = row_version + 1
  WHERE status = 'open' AND expires_at < now()
$$;

-- The parts a request can name: the modules of the registers, the custom registers, the interface features and the
-- switches (weather, ocr, outbound) - the same catalogue the Settings marketplace page shows (audit 2026-12-08: no fake part keys).
CREATE OR REPLACE FUNCTION public.marketplace_card_key_known(p_card_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE split_part(p_card_key, ':', 1)
    WHEN 'module' THEN EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.module_key = split_part(p_card_key, ':', 2))
    WHEN 'register' THEN EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = split_part(p_card_key, ':', 2))
    WHEN 'ui' THEN EXISTS (SELECT 1 FROM public.settings s WHERE s.key = 'ui.features' AND s.value -> 'sections' ? split_part(p_card_key, ':', 2))
    WHEN 'switch' THEN split_part(p_card_key, ':', 2) IN ('weather', 'ocr', 'outbound')
    ELSE false
  END
$$;

-- The caller asks for a part change. One open request per person, card and action (a second call returns the open one).
CREATE OR REPLACE FUNCTION public.me_marketplace_request(p_card_key text, p_action text, p_note text, p_release uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE uid uuid := public.app_ctx_user(); u public.users%ROWTYPE; note text; rid uuid; adm uuid; who text; ttl int;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'no signed-in user' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO u FROM public.users WHERE id = uid;
  IF NOT FOUND OR u.deleted_at IS NOT NULL OR u.is_break_glass OR u.status <> 'active' THEN
    RAISE EXCEPTION 'no signed-in user' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_card_key IS NULL OR p_card_key !~ '^[a-z]+:[a-z0-9_.-]{1,79}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/card_key', 'code', 'invalid', 'message', 'A part key such as switch:weather.'))));
  END IF;
  IF NOT public.marketplace_card_key_known(p_card_key) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/card_key', 'code', 'unknown', 'message', 'No part with this key.'))));
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('install', 'remove', 'suspend', 'resume', 'rollback') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/action', 'code', 'invalid', 'message', 'install, remove, suspend, resume or rollback.'))));
  END IF;
  IF p_action = 'rollback' AND p_release IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/release_id', 'code', 'required', 'message', 'A rollback names the release to return to.'))));
  END IF;
  note := nullif(btrim(regexp_replace(coalesce(p_note, ''), '[\x01-\x1F\x7F]', ' ', 'g')), '');
  IF note IS NOT NULL AND (char_length(note) > 300 OR note ~ '[<>]') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/note', 'code', 'invalid', 'message', 'At most 300 characters of plain text.'))));
  END IF;
  PERFORM public.marketplace_requests_expire();
  PERFORM pg_advisory_xact_lock(hashtextextended('pmis.marketplace_request:' || uid::text, 0));
  SELECT r.id INTO rid FROM public.marketplace_requests r
  WHERE r.requested_by = uid AND r.card_key = p_card_key AND r.action = p_action AND r.status = 'open';
  IF FOUND THEN RETURN rid; END IF;
  ttl := coalesce((SELECT (s.value ->> 'request_ttl_days')::int FROM public.settings s WHERE s.key = 'marketplace.approvals'), 30);
  INSERT INTO public.marketplace_requests (card_key, action, release_id, requested_by, note, expires_at)
  VALUES (p_card_key, p_action, p_release, uid, note, now() + make_interval(days => ttl)) RETURNING id INTO rid;
  IF coalesce((SELECT (s.value ->> 'alerts')::boolean FROM public.settings s WHERE s.key = 'marketplace.approvals'), true) THEN
    who := u.display_name;
    FOR adm IN SELECT DISTINCT x.id FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
               JOIN public.users x ON x.id = gm.user_id AND x.status = 'active' AND x.deleted_at IS NULL WHERE x.id <> uid ORDER BY x.id LOOP
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
      VALUES (adm, 'in_app', 'assignment_request', left('Marketplace: ' || p_action || ' requested', 200),
        left(who || ' asks to ' || p_action || ' ' || p_card_key || coalesce(E'\n' || note, ''), 2000), '/admin/settings/screens/marketplace-approvals');
    END LOOP;
  END IF;
  PERFORM public.log_audit_write('marketplace_requested', 'marketplace_request', rid::text, NULL,
    jsonb_build_object('card_key', p_card_key, 'action', p_action, 'release_id', p_release), note);
  RETURN rid;
END $$;

-- The caller withdraws an own open request.
CREATE OR REPLACE FUNCTION public.me_marketplace_request_withdraw(p_id uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE uid uuid := public.app_ctx_user(); r public.marketplace_requests%ROWTYPE;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'no signed-in user' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.marketplace_requests_expire();
  SELECT * INTO r FROM public.marketplace_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The request does not exist.')); END IF;
  IF r.requested_by <> uid THEN RAISE EXCEPTION 'only the requester withdraws' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF r.status <> 'open' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only an open request can be withdrawn.')); END IF;
  UPDATE public.marketplace_requests SET status = 'withdrawn', decided_at = now(), decided_by = uid, row_version = row_version + 1 WHERE id = p_id;
  PERFORM public.log_audit_write('marketplace_withdrawn', 'marketplace_request', p_id::text,
    jsonb_build_object('status', 'open'), jsonb_build_object('status', 'withdrawn'), nullif(btrim(coalesce(p_reason, '')), ''));
END $$;

-- The requests, newest first, with the requester, the decider and the installer named (the role separation is visible).
-- p_status: open, approved, declined, withdrawn, expired, applied or null for all. admin.settings view.
CREATE OR REPLACE FUNCTION public.marketplace_requests_json(p_status text)
RETURNS TABLE (id uuid, card_key text, action text, release_id uuid, requested_by uuid, requester_name text, note text,
               status text, created_at timestamptz, expires_at timestamptz, decided_by uuid, decider_name text, decided_at timestamptz,
               decision_reason text, applied_by uuid, applier_name text, applied_at timestamptz, row_version integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'marketplace requests: admin.settings view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.marketplace_requests_expire();
  RETURN QUERY
  SELECT r.id, r.card_key, r.action, r.release_id, r.requested_by, ru.display_name, r.note,
         r.status, r.created_at, r.expires_at, r.decided_by, du.display_name, r.decided_at,
         r.decision_reason, r.applied_by, au.display_name, r.applied_at, r.row_version
  FROM public.marketplace_requests r
  JOIN public.users ru ON ru.id = r.requested_by
  LEFT JOIN public.users du ON du.id = r.decided_by
  LEFT JOIN public.users au ON au.id = r.applied_by
  WHERE p_status IS NULL OR r.status = p_status
  ORDER BY r.created_at DESC, r.id LIMIT 200;
END $$;

-- Approves or declines an open request (System Admin only; the requester may not decide an own request). Reason, If-Match, audited.
CREATE OR REPLACE FUNCTION public.marketplace_request_decide(p_id uuid, p_approve boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r public.marketplace_requests%ROWTYPE; why text := nullif(btrim(coalesce(p_reason, '')), ''); ns text;
BEGIN
  IF a IS NULL OR NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'marketplace requests: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_approve IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/approve', 'code', 'required', 'message', 'true or false.')))); END IF;
  IF why IS NULL OR char_length(why) > 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'invalid', 'message', 'A reason of 3 to 1000 characters.'))));
  END IF;
  PERFORM public.marketplace_requests_expire();
  SELECT * INTO r FROM public.marketplace_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The request does not exist.')); END IF;
  IF p_version IS NOT NULL AND p_version <> r.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF r.status <> 'open' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The request was already decided.')); END IF;
  IF r.requested_by = a THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The requester may not decide an own request.')); END IF;
  ns := CASE WHEN p_approve THEN 'approved' ELSE 'declined' END;
  UPDATE public.marketplace_requests SET status = ns, decided_by = a, decided_at = now(), decision_reason = why, row_version = row_version + 1 WHERE id = p_id;
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
  VALUES (r.requested_by, 'in_app', 'assignment_request', left('Marketplace: request ' || ns, 200),
    left('Your request to ' || r.action || ' ' || r.card_key || ' was ' || ns || E'.\n' || why, 2000), '/admin/settings/screens/marketplace-approvals');
  PERFORM public.log_audit_write('marketplace_decided', 'marketplace_request', p_id::text,
    jsonb_build_object('status', 'open'), jsonb_build_object('status', ns), why);
  RETURN jsonb_build_object('id', p_id, 'status', ns, 'row_version', r.row_version + 1);
END $$;

-- Applies an approved request (System Admin only; the installer differs from the requester). The flip of the part itself
-- stays with the owning route's existing door; for a rollback the target release's settings snapshot is restored here
-- (updates only, nothing is deleted) and the release must pass the compatibility check.
CREATE OR REPLACE FUNCTION public.marketplace_request_apply(p_id uuid, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r public.marketplace_requests%ROWTYPE; rel public.marketplace_releases%ROWTYPE; c jsonb; k text; old jsonb;
BEGIN
  IF a IS NULL OR NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'marketplace requests: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO r FROM public.marketplace_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The request does not exist.')); END IF;
  IF p_version IS NOT NULL AND p_version <> r.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF r.status <> 'approved' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only an approved request can be applied.')); END IF;
  IF r.requested_by = a THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The requester may not apply an own request.')); END IF;
  IF r.decided_by = a THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The approver may not apply an own decision.')); END IF;
  IF r.action = 'rollback' THEN
    SELECT * INTO rel FROM public.marketplace_releases WHERE id = r.release_id;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The rollback target release does not exist.')); END IF;
    IF rel.card_key <> r.card_key THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/release_id', 'code', 'invalid', 'message', 'The release belongs to another part.')))); END IF;
    c := public.marketplace_release_compatible(rel.id);
    IF NOT coalesce((c ->> 'compatible')::boolean, false) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/release_id', 'code', 'incompatible', 'message', c -> 'reasons'))));
    END IF;
    IF rel.settings_snapshot IS NOT NULL THEN
      FOR k IN SELECT jsonb_object_keys(rel.settings_snapshot) LOOP
        IF NOT public.marketplace_snapshot_key_allowed(k) THEN
          PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/release_id', 'code', 'invalid', 'message', 'The snapshot holds a key a card cannot own: ' || k))));
        END IF;
        FOR old IN SELECT s.value FROM public.settings s WHERE s.key = k LOOP
          UPDATE public.settings SET value = rel.settings_snapshot -> k, updated_by = a, updated_at = clock_timestamp() WHERE key = k;
          PERFORM public.log_audit_write('marketplace_rollback_setting', 'setting', k, old, rel.settings_snapshot -> k, r.decision_reason);
        END LOOP;
      END LOOP;
    END IF;
  END IF;
  UPDATE public.marketplace_requests SET status = 'applied', applied_by = a, applied_at = now(), row_version = row_version + 1 WHERE id = p_id;
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
  VALUES (r.requested_by, 'in_app', 'assignment_request', left('Marketplace: request applied', 200),
    left('Your request to ' || r.action || ' ' || r.card_key || ' was applied.', 2000), '/admin/settings/screens/marketplace-approvals');
  PERFORM public.log_audit_write('marketplace_applied', 'marketplace_request', p_id::text,
    jsonb_build_object('status', 'approved'), jsonb_build_object('status', 'applied', 'action', r.action, 'card_key', r.card_key, 'release_id', r.release_id),
    r.decision_reason);
  RETURN jsonb_build_object('id', p_id, 'status', 'applied', 'row_version', r.row_version + 1);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['marketplace_approvals_json()', 'admin_save_marketplace_approvals(integer,boolean,integer,text,integer)',
                           'marketplace_requests_expire()', 'marketplace_card_key_known(text)', 'me_marketplace_request(text,text,text,uuid)', 'me_marketplace_request_withdraw(uuid,text)',
                           'marketplace_requests_json(text)', 'marketplace_request_decide(uuid,boolean,text,integer)', 'marketplace_request_apply(uuid,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    -- marketplace_requests_expire and marketplace_card_key_known are internal steps of the doors, never app calls (audit 2026-12-08).
    IF f NOT IN ('marketplace_requests_expire()', 'marketplace_card_key_known(text)') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- Data reset coverage (0152): approval requests are decision records tied to users (who are deactivated, never deleted), so KEEP, next to access_requests.
-- data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''marketplace_requests''' IN def) = 0 THEN
    IF position('''access_requests''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: access_requests anchor was not found'; END IF;
    def := replace(def, '''access_requests''', '''access_requests'', ''marketplace_requests''');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, UPDATE ON public.marketplace_requests TO pmis_reset_owner;
