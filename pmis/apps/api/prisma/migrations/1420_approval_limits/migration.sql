-- 1420_approval_limits (FINAL-S5 part 3): approval limits per role and amount, a Settings-managed limit. Mirror: db/sql/1420_approval_limits.sql (kept identical).
--
-- The setting `approvals.limits` = {"version": n, "rows": [{"register_key", "role", "level", "max_amount", "amount_field"}]}. It starts empty, so nothing changes until a
-- row is saved. Rule (the only behaviour change): when a record is APPROVED at its current level, and the actor holds a role named by a row for that register and level,
-- and the record's amount (data ->> amount_field) is above max_amount of every such row, the approval is refused (409 invalid_transition, reason
-- approval_limit_exceeded, with the limit and the next level). A row with a non-numeric or missing amount does not refuse. An actor with no listed role is not limited.
-- A System Admin is not refused; an override that would have been refused writes one audit row, approval_limit_bypass.
-- It grants nothing and removes no right. The check sits in reg_transition_record (the single door of submit, review, approve and reject), patched in place.
-- The setting is read by every signed-in user and written by a System Admin with a reason, If-Match and step-up, audited (the pattern of mail.policy, 0364).

INSERT INTO settings (key, value, description, updated_at)
VALUES ('approvals.limits', '{"version": 0, "rows": []}'::jsonb, 'Approval limits per register, role, level and amount (see migration 1420). Empty: no limit.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION approvals_limits_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s record;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'approvals.limits';
  RETURN jsonb_build_object('version', coalesce((s.value ->> 'version')::int, 0), 'rows', coalesce(s.value -> 'rows', '[]'::jsonb),
    'updated_at', s.updated_at, 'updated_by', s.updated_by, 'can_edit', public.app_actor_is_system_admin());
END $$;

CREATE OR REPLACE FUNCTION admin_save_approval_limits(p_rows jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; errs jsonb := '[]'::jsonb; row_ jsonb; i int := 0; k text; lv int; rl int; before jsonb; after jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'approval limits: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'approvals.limits' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'approvals.limits';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) > 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rows', 'invalid', 'A list of at most 200 rows (it may be empty).')));
  END IF;
  FOR row_ IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    FOR k IN SELECT jsonb_object_keys(row_) LOOP
      IF k NOT IN ('register_key', 'role', 'level', 'max_amount', 'amount_field') THEN errs := errs || public.reg_err_item('/rows/' || i || '/' || k, 'unknown_key', 'Unknown key.'); END IF;
    END LOOP;
    SELECT approval_levels INTO rl FROM public.register_definitions WHERE register_key = row_ ->> 'register_key';
    IF NOT FOUND THEN errs := errs || public.reg_err_item('/rows/' || i || '/register_key', 'invalid', 'Not a register.'); END IF;
    IF jsonb_typeof(row_ -> 'role') IS DISTINCT FROM 'string' OR char_length(btrim(row_ ->> 'role')) NOT BETWEEN 1 AND 80 THEN
      errs := errs || public.reg_err_item('/rows/' || i || '/role', 'invalid', 'A role code or name (1 to 80 characters).');
    END IF;
    IF jsonb_typeof(row_ -> 'level') IS DISTINCT FROM 'number' OR (row_ ->> 'level') !~ '^[1-3]$' THEN errs := errs || public.reg_err_item('/rows/' || i || '/level', 'invalid', '1, 2 or 3.');
    ELSE lv := (row_ ->> 'level')::int; IF rl IS NOT NULL AND lv > rl THEN errs := errs || public.reg_err_item('/rows/' || i || '/level', 'invalid', 'The register has fewer levels.'); END IF; END IF;
    IF jsonb_typeof(row_ -> 'max_amount') IS DISTINCT FROM 'number' OR (row_ ->> 'max_amount')::numeric < 0 OR (row_ ->> 'max_amount')::numeric > 1000000000000 THEN
      errs := errs || public.reg_err_item('/rows/' || i || '/max_amount', 'invalid', 'A number from 0 to 1000000000000.');
    END IF;
    IF jsonb_typeof(row_ -> 'amount_field') IS DISTINCT FROM 'string' OR (row_ ->> 'amount_field') !~ '^[a-z][a-z0-9_]{0,59}$' THEN
      errs := errs || public.reg_err_item('/rows/' || i || '/amount_field', 'invalid', 'A field key such as amount.');
    END IF;
    i := i + 1;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := jsonb_build_object('version', v, 'rows', coalesce(cur -> 'rows', '[]'::jsonb));
  after := jsonb_build_object('version', v + 1, 'rows', p_rows);
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('approvals.limits', after, 'Approval limits per register, role, level and amount (see migration 1420). Empty: no limit.', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('approval_limits_update', 'setting', 'approvals.limits', before, after, btrim(p_reason));
  RETURN public.approvals_limits_json();
END $$;

CREATE OR REPLACE FUNCTION approval_limit_check(p_record uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb; rec record; actor uuid := public.app_actor(); lim jsonb; amt numeric; hit boolean := false; ok boolean := false; first_max numeric; nxt int; f text; admin boolean;
BEGIN
  SELECT value INTO cfg FROM public.settings WHERE key = 'approvals.limits';
  IF cfg IS NULL OR jsonb_array_length(coalesce(cfg -> 'rows', '[]'::jsonb)) = 0 THEN RETURN; END IF;
  SELECT r.register_key, r.current_level, r.data, d.approval_levels INTO rec
    FROM public.register_records r JOIN public.register_definitions d ON d.register_key = r.register_key WHERE r.id = p_record;
  IF NOT FOUND OR actor IS NULL THEN RETURN; END IF;
  admin := public.app_actor_is_system_admin();
  FOR lim IN SELECT e FROM jsonb_array_elements(cfg -> 'rows') e WHERE e ->> 'register_key' = rec.register_key AND (e ->> 'level')::int = rec.current_level LOOP
    IF NOT admin AND NOT EXISTS (
      SELECT 1 FROM public.roles ro
      JOIN public.user_role_assignments a ON a.role_id = ro.id AND a.user_id = actor AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())
      WHERE ro.is_active AND (lower(ro.code) = lower(lim ->> 'role') OR lower(ro.name_en) = lower(lim ->> 'role'))
    ) THEN CONTINUE; END IF;
    hit := true;
    f := lim ->> 'amount_field';
    IF first_max IS NULL THEN first_max := (lim ->> 'max_amount')::numeric; END IF;
    IF (rec.data ->> f) IS NULL OR (rec.data ->> f) !~ '^-?[0-9]+(\.[0-9]+)?$' THEN ok := true;
    ELSE amt := (rec.data ->> f)::numeric; IF amt <= (lim ->> 'max_amount')::numeric THEN ok := true; END IF; END IF;
  END LOOP;
  IF NOT hit OR ok THEN RETURN; END IF;
  IF admin THEN
    PERFORM public.log_audit_write('approval_limit_bypass', 'register_record', p_record::text, NULL,
      jsonb_build_object('register_key', rec.register_key, 'level', rec.current_level, 'limit', first_max), 'System Admin approval above a saved limit');
    RETURN;
  END IF;
  nxt := CASE WHEN rec.current_level < rec.approval_levels THEN rec.current_level + 1 ELSE NULL END;
  PERFORM public.wf_err('invalid_transition', jsonb_build_object('reason', 'approval_limit_exceeded', 'limit', first_max, 'next_level', nxt,
    'detail', 'This approval is above the limit of your role (' || first_max::text || ').' || CASE WHEN nxt IS NULL THEN '' ELSE ' A higher level can approve it.' END));
END $$;

DO $$
DECLARE def text; marker text := 'approval_limit_check'; anchor text := 'RETURN public.reg_complete(';
BEGIN
  def := pg_get_functiondef('public.reg_transition_record(uuid,integer,text,text,boolean)'::regprocedure);
  IF position(marker IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'reg_transition_record: the expected text was not found'; END IF;
    def := replace(def, anchor, E'IF p_action = ''approve'' THEN PERFORM public.approval_limit_check(p_record); END IF;\n  ' || anchor);
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['approvals_limits_json()', 'admin_save_approval_limits(jsonb,text,integer)', 'approval_limit_check(uuid)', 'reg_transition_record(uuid,integer,text,text,boolean)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION approvals_limits_json(), admin_save_approval_limits(jsonb, text, integer), reg_transition_record(uuid, integer, text, text, boolean) TO pmis_app;
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
GRANT SELECT ON register_records, register_definitions, roles, user_role_assignments TO pmis_definer;
