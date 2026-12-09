-- Migration 5164: the invitation link lifetime is edited in Settings (contract 0.15.2777).
-- Mirror: db/sql/5164_invitation_expiry_editor.sql (kept identical).
--
-- invitations.expiry_hours (migration 0091) was a raw settings row: no door, no editor. The save now goes through
-- admin_save_invitation_expiry (admin.settings edit for all regions, reason, If-Match, audited as invitation_expiry_update
-- with before and after), and Settings > Users edits it. The stored value gains a version ({"hours": n, "version": v});
-- inv_hours() is patched in place to read both shapes, so every existing row and every caller works unchanged.
-- No table. No permission, role or grant change.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. inv_hours(): read the object shape too (patched from its stored text, idempotent)
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE def text; anchor text;
BEGIN
  def := pg_get_functiondef('public.inv_hours()'::regprocedure);
  IF position('''object''' IN def) > 0 THEN RETURN; END IF;
  anchor := $a$SELECT CASE WHEN jsonb_typeof(s.value) = 'number' THEN round((s.value #>> '{}')::numeric)::int END$a$;
  IF position(anchor IN def) = 0 OR (length(def) - length(replace(def, anchor, ''))) <> length(anchor) THEN
    RAISE EXCEPTION '5164_invitation_expiry_editor: inv_hours() text has not the expected shape';
  END IF;
  EXECUTE replace(def, anchor, $a$SELECT CASE jsonb_typeof(s.value) WHEN 'number' THEN round((s.value #>> '{}')::numeric)::int WHEN 'object' THEN greatest(1, least(720, round(coalesce((s.value ->> 'hours')::numeric, 72))::int)) END$a$);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The reader: hours, version, who and when
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION invitation_expiry_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r record;
BEGIN
  -- grant-gate: a signed-in actor, or a signed job context (via = job with a job_name); nothing else.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'invitation_expiry_json: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT s.value, s.updated_at, s.updated_by INTO r FROM public.settings s WHERE s.key = 'invitations.expiry_hours';
  RETURN jsonb_build_object(
    'hours', public.inv_hours(),
    'version', CASE WHEN jsonb_typeof(r.value) = 'object' THEN coalesce((r.value ->> 'version')::int, 0) ELSE 0 END,
    'updated_at', r.updated_at,
    'updated_by', r.updated_by);
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The writer: admin.settings edit for all regions, reason, If-Match, one audit row with before and after
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION admin_save_invitation_expiry(p_hours integer, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; v int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM 1 FROM public.settings WHERE key = 'invitations.expiry_hours' FOR UPDATE;
  cur := public.invitation_expiry_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_hours IS NULL OR p_hours < 1 OR p_hours > 720 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/hours', 'invalid', 'A whole number from 1 to 720.'))));
  END IF;
  before := jsonb_build_object('hours', (cur ->> 'hours')::int);
  UPDATE public.settings
  SET value = jsonb_build_object('hours', p_hours, 'version', v + 1), updated_by = public.app_actor(), updated_at = now()
  WHERE key = 'invitations.expiry_hours';
  after := public.invitation_expiry_json();
  PERFORM public.log_audit_write('invitation_expiry_update', 'setting', 'invitations.expiry_hours', before,
    jsonb_build_object('hours', (after ->> 'hours')::int), btrim(p_reason));
  RETURN after;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['invitation_expiry_json()', 'admin_save_invitation_expiry(integer,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['invitation_expiry_json()', 'admin_save_invitation_expiry(integer,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
