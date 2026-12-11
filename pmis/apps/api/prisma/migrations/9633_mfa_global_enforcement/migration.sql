-- 9633_mfa_global_enforcement (audit gap P10; Q621): the admin door for the global MFA switch (setting require_mfa, seeded by 0142).
-- Mirror: db/sql/9633_mfa_global_enforcement.sql (kept identical to prisma/migrations/9633_mfa_global_enforcement/migration.sql).
--
-- WHAT THIS ADDS. The key require_mfa is guarded since 0142 (settings_guarded_keys: only definer code or the migration role), and it had no screen
-- ("no screen yet (Q621)"). This migration adds the door; it does not change the seed, the description or the default (off until an admin enables it).
--   1. mfa_global_state(): the admin read — the current value (false by default), whether an admin has ever changed it, the version (settings_etag),
--      updated_at, updated_by, whether the caller may edit, the per-user MFA exemptions in force, and the audit trail (the last 20 require_mfa_changed rows).
--   2. admin_set_require_mfa(p_enabled, p_reason, p_version): the writer — admin.settings edit for all regions, a reason, the acting admin's own
--      step-up, If-Match, change-only, one audit row require_mfa_changed with before and after. It writes the settings row through the guard (the
--      function is owned by pmis_definer, so app_in_admin_path() holds); the description seeded by 0142 is never touched.
-- The enforcement itself is unchanged: auth_mfa_required still reads require_mfa and skips users with an exemption in force. Turning the switch on
-- does not enrol anyone, and MFA enforced by Entra Conditional Access is never touched here.
-- The read is gated by the API (admin.settings view, on a security settings page); the write is gated here again, so a bug in the API cannot widen it.
-- No table, no RLS change, no role, no permission key, no grant on data.
SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

CREATE OR REPLACE FUNCTION mfa_global_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; v boolean; trail jsonb; n int;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'require_mfa';
  IF s.key IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The MFA requirement is not set up yet.')); END IF;
  v := CASE WHEN jsonb_typeof(s.value) = 'boolean' THEN (s.value #>> '{}')::boolean ELSE false END;
  SELECT count(*)::int INTO n FROM public.user_mfa_exemptions e WHERE e.revoked_at IS NULL AND (e.until IS NULL OR e.until > now());
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'at', a.at, 'actor', public.wfe_user_ref(a.actor_id),
      'before', a.before, 'after', a.after, 'reason', a.reason)
    ORDER BY a.at DESC, a.id DESC), '[]'::jsonb)
  INTO trail
  FROM (SELECT * FROM public.audit_log WHERE action = 'require_mfa_changed' ORDER BY at DESC, id DESC LIMIT 20) a;
  RETURN jsonb_build_object(
    'enabled', v,
    'is_set', (s.updated_by IS NOT NULL),
    'exemptions_in_force', n,
    'updated_at', CASE WHEN s.updated_at IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('require_mfa'),
    'can_edit', coalesce(public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction"), false),
    'audit_trail', trail);
END $$;

CREATE OR REPLACE FUNCTION admin_set_require_mfa(p_enabled boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; before jsonb; after jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT coalesce(public.app_ctx_stepup(), false) THEN PERFORM public.wf_err('step_up_required'); END IF;
  IF p_enabled IS NULL THEN RAISE EXCEPTION 'enabled is required'; END IF;
  PERFORM 1 FROM public.settings WHERE key = 'require_mfa' FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The MFA requirement is not set up yet.')); END IF;
  cur := public.mfa_global_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := jsonb_build_object('require_mfa', cur -> 'enabled');
  IF (cur ->> 'enabled')::boolean IS NOT DISTINCT FROM p_enabled THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', CASE WHEN p_enabled THEN 'MFA is already required for everyone.' ELSE 'MFA is already off for everyone.' END));
  END IF;
  after := jsonb_build_object('require_mfa', p_enabled);
  UPDATE public.settings SET value = to_jsonb(p_enabled), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'require_mfa';
  PERFORM public.log_audit_write('require_mfa_changed', 'setting', 'require_mfa', before, after, btrim(p_reason));
  RETURN public.mfa_global_state();
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['mfa_global_state()', 'admin_set_require_mfa(boolean,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('mfa_global_enforcement_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'require_mfa', 'enabled', false,
          'read', 'mfa_global_state', 'write', 'admin_set_require_mfa', 'audit', jsonb_build_array('require_mfa_changed')),
        'Audit gap P10 (Q621): the admin door for the global MFA switch (migration 9633). Off by default.');
