-- 999842_marketplace_approver_apply (carrier #3345): two marketplace doors.
-- Full row delete for marketplace.remote_catalog (delete means the settings
-- row is gone, not emptied; the one catalog door is MarketplaceService), and
-- the marketplace approval workflow drops the separate installer role:
-- requester != approver stays, and the approver applies (two-person rule).
-- No payment engine, checkout table or licence record lives here: payments
-- are the one Activation payment gateway, never a parallel marketplace one.
-- Mirror: db/sql/999842_marketplace_approver_apply.sql (byte-identical).

-- Full delete: the settings row itself is deleted (whitelisted keys only).
CREATE OR REPLACE FUNCTION public.admin_delete_marketplace_setting(
  p_key text, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; v int; gone int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_key <> 'marketplace.remote_catalog' THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  cur := public.marketplace_remote_json();
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND EXISTS (SELECT 1 FROM public.settings WHERE key = p_key)
     AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  DELETE FROM public.settings WHERE key = p_key;
  GET DIAGNOSTICS gone = ROW_COUNT;
  PERFORM public.log_audit_write('marketplace_setting_deleted', 'setting', p_key,
    jsonb_build_object('existed', gone > 0), jsonb_build_object('deleted', true), btrim(p_reason));
  RETURN jsonb_build_object('deleted', true, 'row_deleted', gone > 0);
END $$;


-- Installer role removed: the approver applies; requester separation stays.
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
  FOREACH f IN ARRAY ARRAY['admin_delete_marketplace_setting(text,text,integer)',
    'marketplace_request_apply(uuid,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
