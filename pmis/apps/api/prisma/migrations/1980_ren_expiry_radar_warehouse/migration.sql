-- 1980 (REN-1, WH-12): the warehouse expiry source of the radar, re-applied over the merged 1450.
-- Mirror: db/sql/1980_ren_expiry_radar_warehouse.sql (kept identical to prisma/migrations/1980_ren_expiry_radar_warehouse/migration.sql).
--
-- #624 landed 1450 while this branch carried the warehouse additions inside 1450 itself; an applied migration never changes, so the
-- additions move here as in-place replacements of the two functions that carry them (0361 pattern, full bodies, no anchors):
--   1. expiry_radar_json(): the warehouse source (1367: warehouse_items.expiry_date) joins the candidate sources with its English and
--      Arabic names, and the source list falls back to those names when the warehouse "register" has no register_definitions row.
--   2. admin_set_expiry_radar(): an entry with register_key 'warehouse' and field 'expiry_date' passes validation though the warehouse
--      source has no register_fields row.
-- The visibility check of 1450 is unchanged: a reminder goes only to people who can already open the record (reg_user_in_scope),
-- else the Matrix holders, else the System Admins. No right is created.

CREATE OR REPLACE FUNCTION expiry_radar_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; regs jsonb; cands jsonb;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'expiry radar: System Admin or a delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'expiry.radar';
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'register_key', split_part(e.key, '#', 1), 'name_en', coalesce(d.name_en, CASE WHEN split_part(e.key, '#', 1) = 'warehouse' THEN 'Warehouse items' END), 'name_ar', coalesce(d.name_ar, CASE WHEN split_part(e.key, '#', 1) = 'warehouse' THEN 'مواد المستودع' END), 'field', e.value ->> 'field',
           'enabled', CASE WHEN jsonb_typeof(e.value -> 'enabled') = 'boolean' THEN (e.value ->> 'enabled')::boolean ELSE true END,
           'recipients', CASE WHEN e.value ->> 'recipients' IN ('matrix', 'responsible', 'both') THEN e.value ->> 'recipients' ELSE 'matrix' END,
           'repeat_days', CASE WHEN e.value ->> 'repeat_days' ~ '^[0-9]{1,3}$' THEN (e.value ->> 'repeat_days')::integer ELSE 0 END,
           'overdue_days', CASE WHEN e.value ->> 'overdue_days' ~ '^[0-9]{1,3}$' THEN (e.value ->> 'overdue_days')::integer ELSE 0 END,
           'field_label_en', coalesce(f.label_en, CASE WHEN split_part(e.key, '#', 1) = 'warehouse' AND e.value ->> 'field' = 'expiry_date' THEN 'Expiry date' END), 'field_label_ar', coalesce(f.label_ar, CASE WHEN split_part(e.key, '#', 1) = 'warehouse' AND e.value ->> 'field' = 'expiry_date' THEN 'تاريخ الانتهاء' END),
           'lead_days', (SELECT coalesce(jsonb_agg(x::integer ORDER BY x::integer), '[]'::jsonb) FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(e.value -> 'lead_days') = 'array' THEN e.value -> 'lead_days' ELSE '[]'::jsonb END) x WHERE x ~ '^[0-9]{1,3}$'))
         ORDER BY d.sort_order, e.key), '[]'::jsonb)
    INTO regs
    FROM jsonb_each(CASE WHEN jsonb_typeof(s.value -> 'registers') = 'object' THEN s.value -> 'registers' ELSE '{}'::jsonb END) e
    LEFT JOIN public.register_definitions d ON d.register_key = split_part(e.key, '#', 1)
    LEFT JOIN public.register_fields f ON f.register_key = split_part(e.key, '#', 1) AND f.code = e.value ->> 'field'
   WHERE jsonb_typeof(e.value) = 'object';
  SELECT coalesce(jsonb_agg(jsonb_build_object('register_key', d.register_key, 'name_en', d.name_en, 'name_ar', d.name_ar,
           'fields', (SELECT jsonb_agg(jsonb_build_object('code', f.code, 'label_en', f.label_en, 'label_ar', f.label_ar) ORDER BY f.sort_order, f.code)
                        FROM public.register_fields f WHERE f.register_key = d.register_key AND f.is_active AND f.field_type = 'date'))
         ORDER BY d.sort_order, d.register_key), '[]'::jsonb)
    INTO cands
    FROM public.register_definitions d
   WHERE d.is_active AND d.enabled
     AND EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = d.register_key AND f.is_active AND f.field_type = 'date');
  -- the warehouse source (1367) reads warehouse_items.expiry_date: it is a source of the radar though it has no register field row
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(cands) c WHERE c ->> 'register_key' = 'warehouse') THEN
    cands := cands || jsonb_build_array(jsonb_build_object('register_key', 'warehouse', 'name_en', 'Warehouse items', 'name_ar', 'مواد المستودع',
      'fields', jsonb_build_array(jsonb_build_object('code', 'expiry_date', 'label_en', 'Expiry date', 'label_ar', 'تاريخ الانتهاء'))));
  END IF;
  RETURN jsonb_build_object(
    'enabled', coalesce(CASE WHEN jsonb_typeof(s.value -> 'enabled') = 'boolean' THEN (s.value ->> 'enabled')::boolean END, true),
    'version', coalesce((s.value ->> 'version')::integer, 0),
    'registers', regs, 'candidates', cands)
    || CASE WHEN s.key IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('updated_at', s.updated_at) END
    || CASE WHEN s.updated_by IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('updated_by', public.wfe_user_ref(s.updated_by)) END;
END $$;

CREATE OR REPLACE FUNCTION admin_set_expiry_radar(p_body jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; errs jsonb := '[]'::jsonb; k text; i integer := 0; r jsonb; rk text; fld text; leads jsonb; l jsonb; seen text[] := ARRAY[]::text[];
  newregs jsonb := '{}'::jsonb; iv integer; res jsonb; lead_n integer; lead_seen integer[];
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM 1 FROM public.settings WHERE key = 'expiry.radar' FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO public.settings (key, value, description, updated_at)
    VALUES ('expiry.radar', '{"enabled": true, "version": 0, "registers": {}}'::jsonb, 'A3: expiry radar (migration 0360); edited on the Settings screen (migration 0760).', now())
    ON CONFLICT (key) DO NOTHING;
    PERFORM 1 FROM public.settings WHERE key = 'expiry.radar' FOR UPDATE;
  END IF;
  cur := public.expiry_radar_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object with enabled and registers.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('enabled', 'registers') THEN errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.'); END IF;
  END LOOP;
  IF jsonb_typeof(p_body -> 'enabled') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.'); END IF;
  IF jsonb_typeof(p_body -> 'registers') IS DISTINCT FROM 'array' THEN
    errs := errs || public.reg_err_item('/registers', 'required', 'A list of registers.');
  ELSIF jsonb_array_length(p_body -> 'registers') > 40 THEN
    errs := errs || public.reg_err_item('/registers', 'too_many', 'At most 40 registers.');
  ELSE
    FOR r IN SELECT x FROM jsonb_array_elements(p_body -> 'registers') x LOOP
      IF jsonb_typeof(r) <> 'object' THEN errs := errs || public.reg_err_item('/registers/' || i, 'invalid', 'An object.'); i := i + 1; CONTINUE; END IF;
      FOR k IN SELECT jsonb_object_keys(r) LOOP
        IF k NOT IN ('register_key', 'field', 'lead_days', 'enabled', 'recipients', 'repeat_days', 'overdue_days') THEN errs := errs || public.reg_err_item('/registers/' || i || '/' || k, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      rk := r ->> 'register_key'; fld := r ->> 'field'; leads := r -> 'lead_days';
      IF rk IS NULL OR (NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = rk AND d.is_active AND d.enabled) AND NOT (rk = 'warehouse' AND fld IS NOT DISTINCT FROM 'expiry_date')) THEN
        errs := errs || public.reg_err_item('/registers/' || i || '/register_key', 'invalid', 'An active, enabled register.');
      ELSIF (rk || '#' || coalesce(fld, '')) = ANY (seen) THEN
        errs := errs || public.reg_err_item('/registers/' || i || '/field', 'duplicate', 'Each date field of a register once.');
      ELSIF fld IS NULL OR (NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = rk AND f.code = fld AND f.is_active AND f.field_type = 'date') AND NOT (rk = 'warehouse' AND fld = 'expiry_date')) THEN
        errs := errs || public.reg_err_item('/registers/' || i || '/field', 'invalid', 'An active date field of the register.');
      END IF;
      IF rk IS NOT NULL THEN seen := seen || (rk || '#' || coalesce(fld, '')); END IF;
      IF jsonb_typeof(leads) IS DISTINCT FROM 'array' OR jsonb_array_length(leads) NOT BETWEEN 1 AND 6 THEN
        errs := errs || public.reg_err_item('/registers/' || i || '/lead_days', 'invalid', 'From 1 to 6 lead times.');
      ELSE
        lead_seen := ARRAY[]::integer[];
        FOR l IN SELECT x FROM jsonb_array_elements(leads) x LOOP
          IF jsonb_typeof(l) <> 'number' OR (l #>> '{}')::numeric <> trunc((l #>> '{}')::numeric) OR (l #>> '{}')::numeric NOT BETWEEN 1 AND 365 THEN
            errs := errs || public.reg_err_item('/registers/' || i || '/lead_days', 'out_of_range', 'Whole days from 1 to 365.');
          ELSE
            lead_n := (l #>> '{}')::integer;
            IF lead_n = ANY (lead_seen) THEN errs := errs || public.reg_err_item('/registers/' || i || '/lead_days', 'duplicate', 'Each lead time once.'); END IF;
            lead_seen := lead_seen || lead_n;
          END IF;
        END LOOP;
      END IF;
      IF r ? 'enabled' AND jsonb_typeof(r -> 'enabled') <> 'boolean' THEN errs := errs || public.reg_err_item('/registers/' || i || '/enabled', 'invalid', 'true or false.'); END IF;
      IF r ? 'recipients' AND coalesce(r ->> 'recipients', '') NOT IN ('matrix', 'responsible', 'both') THEN errs := errs || public.reg_err_item('/registers/' || i || '/recipients', 'invalid', 'matrix, responsible or both.'); END IF;
      IF r ? 'overdue_days' AND (jsonb_typeof(r -> 'overdue_days') <> 'number' OR (r ->> 'overdue_days')::numeric <> trunc((r ->> 'overdue_days')::numeric) OR (r ->> 'overdue_days')::numeric NOT BETWEEN 0 AND 365) THEN
        errs := errs || public.reg_err_item('/registers/' || i || '/overdue_days', 'out_of_range', 'Whole days from 0 (off) to 365.');
      END IF;
      IF r ? 'repeat_days' AND (jsonb_typeof(r -> 'repeat_days') <> 'number' OR (r ->> 'repeat_days')::numeric <> trunc((r ->> 'repeat_days')::numeric) OR (r ->> 'repeat_days')::numeric NOT BETWEEN 0 AND 365) THEN
        errs := errs || public.reg_err_item('/registers/' || i || '/repeat_days', 'out_of_range', 'Whole days from 0 (off) to 365.');
      END IF;
      i := i + 1;
    END LOOP;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  FOR r IN SELECT x FROM jsonb_array_elements(p_body -> 'registers') x LOOP
    newregs := newregs || jsonb_build_object(CASE WHEN newregs ? (r ->> 'register_key') THEN (r ->> 'register_key') || '#' || (r ->> 'field') ELSE r ->> 'register_key' END, jsonb_build_object('field', r ->> 'field',
      'lead_days', (SELECT jsonb_agg(v::integer ORDER BY v::integer) FROM jsonb_array_elements_text(r -> 'lead_days') v),
      'enabled', coalesce((r ->> 'enabled')::boolean, true), 'recipients', coalesce(r ->> 'recipients', 'matrix'), 'repeat_days', coalesce((r ->> 'repeat_days')::integer, 0), 'overdue_days', coalesce((r ->> 'overdue_days')::integer, 0)));
  END LOOP;
  SELECT coalesce((value ->> 'version')::integer, 0) INTO iv FROM public.settings WHERE key = 'expiry.radar';
  UPDATE public.settings SET value = jsonb_build_object('enabled', (p_body ->> 'enabled')::boolean, 'version', iv + 1, 'registers', newregs),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'expiry.radar';
  res := public.expiry_radar_json();
  PERFORM public.log_audit_write('expiry_radar_update', 'setting', 'expiry.radar',
    jsonb_build_object('enabled', cur -> 'enabled', 'registers', cur -> 'registers'),
    jsonb_build_object('enabled', res -> 'enabled', 'registers', res -> 'registers'), btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['expiry_radar_json()', 'admin_set_expiry_radar(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
  END LOOP;
END $$;
