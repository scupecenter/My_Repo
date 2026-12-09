-- 9127_audit_fail_closed (#3417, P-M16 + P-L16): audit_write_safe() fails closed and audit_fallback keeps the
-- original actor.
--
--   P-M16: 9110 made audit_write_safe() swallow every error from log_audit_write() and park the row in
--     audit_fallback, so an admin write could commit with its audit row missing from audit_log (the audit
--     trail was no longer a guarantee of the change). It now simply returns log_audit_write(): an audit
--     failure raises and fails the whole transaction, as it did before 9110 when these doors called
--     log_audit_write directly. Callers are unchanged (delivery_retry, admin_set_automation_channels and the
--     alert-rule, mail-policy and job-registry savers patched by 9110): they already treated a failed audit
--     as an error path before 9110, so no caller needs a change.
--   P-L16: audit_fallback gets actor_id (nullable, additive), set to the signed-in actor at the time the row
--     was parked, and audit_fallback_replay() writes the replayed audit row with that original actor in
--     on_behalf_of (the replaying administrator stays the actor, the person who made the change is no longer
--     lost). Rows parked before this migration have no actor_id and replay as before.
-- audit_fallback itself is kept (existing rows stay replayable). Same signatures, owners and grants
-- (re-asserted). 9110 is not edited.

ALTER TABLE public.audit_fallback ADD COLUMN IF NOT EXISTS actor_id uuid;

CREATE OR REPLACE FUNCTION audit_write_safe(p_action text, p_entity_type text, p_entity_id text,
  p_before jsonb, p_after jsonb, p_reason text) RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- Fails closed: no exception handler, so a failed audit write raises and rolls the caller's transaction back.
  RETURN public.log_audit_write(p_action, p_entity_type, p_entity_id, p_before, p_after, p_reason);
END $$;

CREATE OR REPLACE FUNCTION audit_fallback_replay(p_id bigint, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.audit_fallback;
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'a reason is required' USING ERRCODE = 'check_violation'; END IF;
  SELECT * INTO r FROM public.audit_fallback WHERE id = p_id AND replayed_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'audit fallback row not pending' USING ERRCODE = 'no_data_found'; END IF;
  PERFORM public.log_audit_write(r.action, r.entity_type, r.entity_id, r.before, r.after, r.reason,
    NULL, NULL, CASE WHEN r.actor_id IS DISTINCT FROM public.app_actor() THEN r.actor_id END);
  UPDATE public.audit_fallback SET replayed_at = now() WHERE id = p_id;
  PERFORM public.log_audit_write('audit_fallback_replay', 'audit_fallback', p_id::text, NULL,
    jsonb_build_object('action', r.action, 'entity_type', r.entity_type, 'original_actor', r.actor_id), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'replayed', true);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['audit_write_safe(text,text,text,jsonb,jsonb,text)', 'audit_fallback_replay(bigint,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
