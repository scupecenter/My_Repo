-- 4283: personal record templates are tied to a real register (links and relations gap 25).
-- Mirror: db/sql/4283_record_template_register.sql (kept identical to prisma/migrations/4283_record_template_register/migration.sql).
--
--   user_record_templates.register_key was checked by its shape only. Three changes, no table, no column, no right (CREATE OR REPLACE keeps owner and grants of 0741):
--   1. record_tpl_save refuses a register that does not exist or is archived (422 validation_failed).
--   2. record_tpl_list returns nothing for a register that does not exist or is archived; the templates stay stored, nothing is deleted.
--   3. record_tpl_json adds retired_keys: the keys of the template that name a field of the register which is now retired (register_fields.is_active = false),
--      so the screen can say that those values will fill nothing. Keys that are no field row at all are left alone (a base field of the form is not a row).

CREATE OR REPLACE FUNCTION record_tpl_json(t public.user_record_templates) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', t.id, 'register_key', t.register_key, 'name', t.name, 'record_type', t.record_type, 'data', t.payload, 'retired_keys', coalesce((SELECT jsonb_agg(k.key ORDER BY k.key) FROM jsonb_object_keys(t.payload) k(key)
    WHERE EXISTS (SELECT 1 FROM public.register_fields rf WHERE rf.register_key = t.register_key AND rf.code = k.key AND NOT rf.is_active)), '[]'::jsonb), 'created_at', to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
$$;

CREATE OR REPLACE FUNCTION record_tpl_list(p_register text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor();
BEGIN
  RETURN coalesce((SELECT jsonb_agg(public.record_tpl_json(t) ORDER BY lower(t.name)) FROM public.user_record_templates t WHERE t.user_id = a AND t.is_active AND t.register_key = p_register
    AND EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = p_register AND d.is_active)), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION record_tpl_save(p_register text, p_name text, p_type text, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); n text := btrim(coalesce(p_name, '')); t public.user_record_templates%ROWTYPE;
BEGIN
  IF p_register IS NULL OR p_register !~ '^[a-z][a-z0-9_-]{0,80}$' THEN PERFORM public.sv_fail('validation_failed', 'Give the register.'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = p_register AND d.is_active) THEN PERFORM public.sv_fail('validation_failed', 'No such register, or it is archived.'); END IF;
  IF n = '' OR char_length(n) > 60 THEN PERFORM public.sv_fail('validation_failed', 'A template name has 1 to 60 characters.'); END IF;
  IF p_data IS NULL OR jsonb_typeof(p_data) <> 'object' OR pg_column_size(p_data) > 20480 THEN PERFORM public.sv_fail('validation_failed', 'The values must be an object of at most 20 KB.'); END IF;
  IF (SELECT count(*) FROM public.user_record_templates x WHERE x.user_id = a AND x.is_active AND x.register_key = p_register) >= 30 THEN PERFORM public.sv_fail('validation_failed', 'At most 30 templates per register. Hide one you no longer use.'); END IF;
  IF EXISTS (SELECT 1 FROM public.user_record_templates x WHERE x.user_id = a AND x.is_active AND x.register_key = p_register AND lower(btrim(x.name)) = lower(n)) THEN PERFORM public.sv_fail('duplicate', 'You already have a template with this name.'); END IF;
  INSERT INTO public.user_record_templates (user_id, register_key, name, record_type, payload) VALUES (a, p_register, n, p_type, p_data) RETURNING * INTO t;
  RETURN public.record_tpl_json(t);
END $$;
