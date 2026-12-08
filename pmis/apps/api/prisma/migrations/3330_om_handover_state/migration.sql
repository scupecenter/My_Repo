-- 3330_om_handover_state: the derived per-site O&M handover state on the Readiness & Handover register (G-11).
-- Mirror: apps/api/prisma/migrations/3330_om_handover_state/migration.sql (kept identical).
--
-- WHAT. The readiness_handover register (one record per site) already holds the handover facts: on-air controls dates, the HOTO package date, the access and keys
-- handover date, the O&M checklist, the O&M acceptance date and the N/A path. This adds two DERIVED fields to it, never typed (Q45, the pattern of
-- the HLC link fields and of hlc in_service_date): handover_state (Not started, In preparation, Ready, Handed over, Accepted, N/A) and handover_date (the later of
-- the HOTO package date and the access and keys date, the rule Site Master already uses for HOTO Package Date). A BEFORE trigger on register_records fills them from
-- the record's own fields. A Master column "O&M Handover State" shows the state in Site Master.
-- SWITCH. Setting handover.state, OFF by default (System Admin, reason, If-Match, audited). OFF: the two fields and the Master column are inactive and the trigger
-- strips them, so nothing shows and nothing changes. ON: the fields and the column are active and every save fills them; records saved before the switch are filled
-- when it is turned on. No new table, no new role or permission. Stock does not follow handover (not part of this change).

INSERT INTO settings (key, value, description, updated_at)
VALUES ('handover.state', '{"enabled":false,"version":0}', 'Derived O&M handover state on Readiness & Handover (migration 3330). Off by default.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION om_handover_enabled() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $$
  SELECT coalesce((SELECT (s.value ->> 'enabled')::boolean FROM public.settings s WHERE s.key = 'handover.state'), false)
$$;

-- The derived values of one record's data (pure). Precedence: Accepted, N/A (approved), Handed over, Ready, In preparation, Not started.
CREATE OR REPLACE FUNCTION reg_handover_calc(d jsonb) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $$
  WITH x AS (
    SELECT public.site_master_date(d ->> 'hoto_package_actual_date') AS h, public.site_master_date(d ->> 'access_keys_handover_date') AS k,
           public.site_master_date(d ->> 'om_acceptance_date') AS acc,
           public.site_master_date(d ->> 'commissioning_power_safe_date') AS ps, public.site_master_date(d ->> 'uplink_ready_date') AS up,
           nullif(btrim(coalesce(d ->> 'na_reason', '')), '') AS nar, nullif(btrim(coalesce(d ->> 'na_approved_by', '')), '') AS nab,
           (jsonb_typeof(d -> 'om_checklist') = 'array' AND jsonb_array_length(d -> 'om_checklist') > 0)
             OR (jsonb_typeof(d -> 'om_checklist') = 'string' AND btrim(d ->> 'om_checklist') <> '') AS chk
  )
  SELECT jsonb_strip_nulls(jsonb_build_object(
    'handover_state', CASE
      WHEN acc IS NOT NULL THEN 'Accepted'
      WHEN nar IS NOT NULL AND nab IS NOT NULL THEN 'N/A'
      WHEN h IS NOT NULL AND k IS NOT NULL THEN 'Handed over'
      WHEN ps IS NOT NULL AND up IS NOT NULL THEN 'Ready'
      WHEN ps IS NOT NULL OR up IS NOT NULL OR h IS NOT NULL OR k IS NOT NULL OR chk OR nar IS NOT NULL THEN 'In preparation'
      ELSE 'Not started' END,
    'handover_date', CASE WHEN h IS NOT NULL AND k IS NOT NULL THEN greatest(h, k)::text END))
  FROM x
$$;

CREATE OR REPLACE FUNCTION reg_handover_state() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $$
BEGIN
  NEW.data := (NEW.data - 'handover_state' - 'handover_date')
    || CASE WHEN public.om_handover_enabled() THEN public.reg_handover_calc(NEW.data) ELSE '{}'::jsonb END;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS b_reg_handover_state ON register_records;
CREATE TRIGGER b_reg_handover_state BEFORE INSERT OR UPDATE ON register_records FOR EACH ROW WHEN (NEW.register_key = 'readiness_handover') EXECUTE FUNCTION reg_handover_state();

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, is_active) VALUES
  ('readiness_handover', 'handover_state', 'O&M Handover State', 'حالة تسليم التشغيل والصيانة', 'text', false, false, true, NULL, true, 'Handover state', 140, false),
  ('readiness_handover', 'handover_date', 'Handover Date', 'تاريخ التسليم', 'date', false, false, true, NULL, false, 'Handover state', 150, false)
ON CONFLICT (register_key, code) DO NOTHING;

-- The Site Master column (an added column, owner added; off with the switch).
DO $$
DECLARE g record; new_ord integer; mid text;
BEGIN
  IF EXISTS (SELECT 1 FROM public.master_columns WHERE source_note = 'G-11 handover state') THEN RETURN; END IF;
  SELECT group_top, group_mid INTO g FROM public.master_columns WHERE ord = 153;
  mid := coalesce(g.group_mid, 'HOTO');
  SELECT greatest(coalesce(max(ord), 187), 187) + 1 INTO new_ord FROM public.master_columns;
  INSERT INTO public.master_columns (ord, letter, group_top, group_mid, name, name_ar, header, owner, is_active, display_order, value_type, is_added, is_protected, protected_reason,
                                      source_kind, source_note, version)
  VALUES (new_ord, public.site_master_col_letter(new_ord), g.group_top, mid, 'O&M Handover State', 'حالة تسليم التشغيل والصيانة', public.site_master_col_header(mid, 'O&M Handover State'),
          'added', false, (SELECT coalesce(max(display_order), 0) + 1 FROM public.master_columns), 'text', true, true,
          'Derived from the Readiness & Handover record (switch handover.state); only the name can change.', 'register', 'G-11 handover state', 1);
END $$;

-- site_master_values (the view of the Master values, renamed in 0157): the register branch of Readiness & Handover also yields the state column. The view text is read
-- back, the tuple of the closure date (ord 167) is found by matching its brackets, and one tuple is added after it. Stops loudly when that tuple is gone.
DO $$
DECLARE def text; p int; q int; depth int := 0; ch text; ins text;
BEGIN
  def := rtrim(pg_get_viewdef('public.site_master_values'::regclass, true), E'; \n');
  IF position('G-11 handover state' IN def) > 0 THEN RETURN; END IF;
  p := position('(167, rh.obligations_closure_date' IN def);
  IF p = 0 THEN RAISE EXCEPTION 'site_master_values has no closure date tuple to extend'; END IF;
  q := p;
  LOOP
    ch := substr(def, q, 1);
    IF ch = '' THEN RAISE EXCEPTION 'site_master_values: unbalanced tuple'; END IF;
    IF ch = '(' THEN depth := depth + 1; ELSIF ch = ')' THEN depth := depth - 1; END IF;
    EXIT WHEN depth = 0;
    q := q + 1;
  END LOOP;
  ins := E',\n  ((SELECT mc.ord FROM public.master_columns mc WHERE mc.source_note = \'G-11 handover state\'), rr.data ->> \'handover_state\', \'handover_state\')';
  EXECUTE 'CREATE OR REPLACE VIEW public.site_master_values WITH (security_invoker = true) AS ' || substr(def, 1, q) || ins || substr(def, q + 1);
END $$;

CREATE OR REPLACE FUNCTION om_handover_json() RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $$
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT jsonb_build_object('enabled', public.om_handover_enabled(), 'version', coalesce((s.value ->> 'version')::int, 0), 'updated_at', s.updated_at, 'updated_by', s.updated_by)
          FROM public.settings s WHERE s.key = 'handover.state');
END $$;

CREATE OR REPLACE FUNCTION admin_save_om_handover(p_enabled boolean, p_reason text, p_version integer) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $$
DECLARE cur jsonb; v int; before jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'O&M handover state: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/enabled', 'required', 'true or false.')))); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'handover.state' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'handover.state';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF coalesce((cur ->> 'enabled')::boolean, false) IS NOT DISTINCT FROM p_enabled THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Nothing changes.'));
  END IF;
  before := jsonb_build_object('enabled', coalesce((cur ->> 'enabled')::boolean, false));
  UPDATE public.settings SET value = jsonb_build_object('version', v + 1, 'enabled', p_enabled), updated_by = public.app_actor(), updated_at = now() WHERE key = 'handover.state';
  UPDATE public.register_fields SET is_active = p_enabled WHERE register_key = 'readiness_handover' AND code IN ('handover_state', 'handover_date');
  UPDATE public.master_columns SET is_active = p_enabled WHERE source_note = 'G-11 handover state';
  -- the trigger fills (ON) or strips (OFF) the two values of every record; the data otherwise stays as it is
  UPDATE public.register_records SET data = data WHERE register_key = 'readiness_handover';
  PERFORM public.log_audit_write('om_handover_state_update', 'setting', 'handover.state', before, jsonb_build_object('enabled', p_enabled), btrim(p_reason));
  RETURN jsonb_build_object('enabled', p_enabled, 'version', v + 1, 'updated_at', now(), 'updated_by', public.app_actor());
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['om_handover_enabled()', 'reg_handover_calc(jsonb)', 'reg_handover_state()', 'om_handover_json()', 'admin_save_om_handover(boolean,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION om_handover_json(), admin_save_om_handover(boolean,text,integer) TO pmis_app;
  END IF;
END $$;
