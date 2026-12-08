-- 0891_dash_registers_open (contract 0.15.891): the dashboard card "Open work in every register" (L4), its settings and two functions. Mirror: db/sql/0891_dash_registers_open.sql (kept identical).
--
-- Additive: one card code, ops_registers, is added to the dashboard settings catalogue (migration 0108), so the card can be shown, hidden and ordered per tab in Settings > Dashboard
-- like every other ops card; the stored function text is patched, never replaced whole, so every other card stays. A card in the catalogue that no saved list names is shown at the
-- end, so it appears by default. No table, no grant, no permission. The card is read only: it reads register_records of every register of register_definitions.

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.dashboard_settings_catalogue()'::regprocedure);
  IF position('"code":"ops_registers"' IN def) = 0 THEN
    IF position('{"code":"regions"' IN def) = 0 THEN RAISE EXCEPTION 'dashboard_settings_catalogue: the regions card was not found'; END IF;
    def := replace(def, '{"code":"regions"', '{"code":"ops_registers","label_en":"Open work in every register","label_ar":"العمل المفتوح في كل سجل"},' || chr(10) || '      {"code":"regions"');
    EXECUTE def;
  END IF;
END $$;

-- The two rules of the card, as a setting (key dashboard.registers_open = {idle_days, due_fields}): a waiting record is "idle" when it has not changed for idle_days days (default 30), and
-- "overdue" when the date field chosen for its register (a date-type field of register_fields; default the field `due_date` when the register has one) lies before today.
-- A register with no such field shows no overdue figure. Same shape as the snapshot weekday setting (0570): version = seconds of the last change, If-Match, reason, audit row.
CREATE OR REPLACE FUNCTION registers_open_cfg_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; idle int; due jsonb; regs jsonb;
BEGIN
  -- Door rule (pure reader): a signed-in person, or a signed background job (no person, via job, with a job name). Anyone else is refused.
  IF public.app_actor() IS NULL AND NOT (public.app_ctx_user() IS NULL AND coalesce(public.app_ctx_via(), '') = 'job' AND nullif(public.app_ctx_get('job_name'), '') IS NOT NULL) THEN
    RAISE EXCEPTION 'registers_open_cfg_json: a signed-in user or a signed job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'dashboard.registers_open';
  idle := coalesce((s.value ->> 'idle_days')::int, 30);
  due := coalesce(s.value -> 'due_fields', '{}'::jsonb);
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'register_key', d.register_key, 'name_en', d.name_en, 'name_ar', d.name_ar,
      'due_field', x.eff,
      'due_source', CASE WHEN x.eff IS NULL THEN NULL WHEN due ? d.register_key THEN 'setting' ELSE 'default' END,
      'date_fields', x.fields) ORDER BY d.sort_order, d.register_key), '[]'::jsonb) INTO regs
    FROM public.register_definitions d
    CROSS JOIN LATERAL (
      SELECT (SELECT coalesce(jsonb_agg(jsonb_build_object('code', f.code, 'label_en', f.label_en, 'label_ar', f.label_ar) ORDER BY f.sort_order, f.code), '[]'::jsonb)
                FROM public.register_fields f WHERE f.register_key = d.register_key AND f.field_type = 'date' AND f.is_active) AS fields,
             CASE WHEN due ? d.register_key THEN
                    (SELECT f.code FROM public.register_fields f WHERE f.register_key = d.register_key AND f.field_type = 'date' AND f.is_active AND f.code = (due ->> d.register_key))
                  ELSE (SELECT f.code FROM public.register_fields f WHERE f.register_key = d.register_key AND f.field_type = 'date' AND f.is_active AND f.code = 'due_date')
             END AS eff) x
    WHERE d.is_active AND d.enabled;
  RETURN jsonb_build_object(
    'idle_days', idle,
    'due_fields', due,
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by,
    'registers', regs);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_registers_open(p_idle_days integer, p_due_fields jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; k text; c jsonb;
BEGIN
  -- Door rule (writer): a signed-in person only, no background job. The admin permission stays as the API route enforces it (admin.settings edit).
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'admin_save_registers_open: a signed-in user is required' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('dashboard.registers_open', '{"idle_days":30,"due_fields":{}}', 'L4: the card "Open work in every register": idle after idle_days days; due_fields maps a register to the date field that makes a waiting record overdue (null = none).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'dashboard.registers_open' FOR UPDATE;
  cur := public.registers_open_cfg_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_idle_days IS NULL OR p_idle_days < 1 OR p_idle_days > 365 THEN
    errs := errs || public.reg_err_item('/idle_days', 'invalid', 'A whole number of days from 1 to 365.');
  END IF;
  IF p_due_fields IS NULL OR jsonb_typeof(p_due_fields) <> 'object' THEN
    errs := errs || public.reg_err_item('/due_fields', 'invalid', 'An object of register key and date field code.');
  ELSE
    FOR k, c IN SELECT * FROM jsonb_each(p_due_fields) LOOP
      IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = k AND d.is_active AND d.enabled) THEN
        errs := errs || public.reg_err_item('/due_fields/' || k, 'invalid', 'Not an active register.');
      ELSIF jsonb_typeof(c) <> 'null' AND NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = k AND f.field_type = 'date' AND f.is_active AND f.code = (c #>> '{}')) THEN
        errs := errs || public.reg_err_item('/due_fields/' || k, 'invalid', 'Not a date field of this register.');
      END IF;
    END LOOP;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur - 'updated_at' - 'updated_by' - 'registers';
  UPDATE public.settings SET value = jsonb_build_object('idle_days', p_idle_days, 'due_fields', p_due_fields), updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'dashboard.registers_open';
  after := public.registers_open_cfg_json();
  PERFORM public.log_audit_write('registers_open_update', 'setting', 'dashboard.registers_open', before, (after - 'updated_at' - 'updated_by' - 'registers') || jsonb_build_object('due_fields', p_due_fields), btrim(p_reason));
  RETURN after;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['registers_open_cfg_json()', 'admin_save_registers_open(integer,jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['registers_open_cfg_json()', 'admin_save_registers_open(integer,jsonb,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
