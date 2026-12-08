-- 8006_register_sequences: CP-03 (joint review 2026-12-05). The numbering service (doc_sequences, doc_next_number, Q106) numbered
-- warehouse documents and forms only; register record numbers were typed by hand and collided (the warn-only duplicate check, E-09).
-- A sequence may now belong to one register and one of its text fields: on record creation the field is filled with the next number
-- when it is empty. A typed number always wins (a register opts out by having no active sequence; a single record opts out by typing).
-- Mirror: db/sql/8006_register_sequences.sql (kept byte-identical).
--
-- Additive: two nullable columns on doc_sequences, one widened target CHECK (0151 did the same for form_code), one partial unique
-- index, one row trigger on register_records, and the admin door + its JSON read redefined with the two new create fields.
-- New behaviour needs an active register sequence; without one nothing changes. No grant, permission or role change.

-- A register sequence: one register, one of its text fields. Optional region (a region row numbers only its region; none = all).
ALTER TABLE doc_sequences ADD COLUMN register_key TEXT REFERENCES register_definitions (register_key) ON UPDATE CASCADE;
ALTER TABLE doc_sequences ADD COLUMN number_field TEXT CHECK (number_field IS NULL OR number_field ~ '^[a-z][a-z0-9_]{0,40}$');
ALTER TABLE doc_sequences DROP CONSTRAINT doc_sequences_target;
ALTER TABLE doc_sequences ADD CONSTRAINT doc_sequences_target
  CHECK (form_kind IS NOT NULL OR record_type IS NOT NULL OR form_code IS NOT NULL OR register_key IS NOT NULL);
ALTER TABLE doc_sequences ADD CONSTRAINT doc_sequences_register_only
  CHECK (register_key IS NULL OR (form_kind IS NULL AND record_type IS NULL AND form_code IS NULL AND number_field IS NOT NULL));
CREATE UNIQUE INDEX doc_sequences_one_active_register ON doc_sequences (register_key, number_field, coalesce(region_id, 0)) WHERE is_active AND register_key IS NOT NULL;

-- The read the settings page and the door answers with, now with the register target.
CREATE OR REPLACE FUNCTION doc_sequence_json(p_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND pg_trigger_depth() = 0 AND coalesce(current_setting('is_superuser', true), 'off') <> 'on' AND public.app_ctx_get('via') IS DISTINCT FROM 'job' THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT jsonb_build_object('key', s.key, 'form_kind', s.form_kind, 'record_type', s.record_type, 'form_code', s.form_code,
    'register_key', s.register_key, 'number_field', s.number_field,
    'region_id', s.region_id, 'region_code', s.region_code,
    'pattern', s.pattern, 'reset', s.reset,
    'next_value', coalesce((SELECT c.next_value FROM public.doc_sequence_counters c WHERE c.seq_key = s.key AND c.period = public.doc_period(s.reset, public.doc_today())), 1),
    'last_issued', s.last_issued, 'last_issued_at', s.last_issued_at,
    'next_preview', public.doc_format_number(s.pattern, s.region_code, extract(year FROM public.doc_today())::int,
      coalesce((SELECT c.next_value FROM public.doc_sequence_counters c WHERE c.seq_key = s.key AND c.period = public.doc_period(s.reset, public.doc_today())), 1)),
    'is_active', s.is_active, 'version', s.version, 'updated_at', s.updated_at)
  FROM public.doc_sequences s WHERE s.key = p_key);
END $$;
ALTER FUNCTION public.doc_sequence_json(text) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.doc_sequence_json(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.doc_sequence_json(text) TO pmis_definer;
GRANT EXECUTE ON FUNCTION public.doc_sequence_json(text) TO pmis_app;

-- The admin door (052, form_code added by 0151) gains two create-only fields: register_key (a register that exists) and
-- number_field (one of its active text fields). A register sequence cannot also name a form kind, a warehouse type or a form
-- code, and has a region only when the region exists. Everything else (reason, version, next_value only up, audit) is unchanged.
CREATE OR REPLACE FUNCTION admin_save_doc_sequence(p_key text, p_create boolean, p_patch jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  s public.doc_sequences%ROWTYPE; before jsonb; errs jsonb := '[]'::jsonb; k text; per int; cur int; nv int;
  allowed text[] := CASE WHEN p_create THEN ARRAY['key', 'form_kind', 'record_type', 'region_id', 'region_code', 'pattern', 'reset', 'next_value', 'is_active', 'register_key', 'number_field']
                         ELSE ARRAY['region_code', 'pattern', 'reset', 'next_value', 'is_active'] END;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN p_patch := '{}'::jsonb; END IF;
  FOR k IN SELECT jsonb_object_keys(p_patch) LOOP
    IF NOT (k = ANY (allowed)) THEN errs := errs || public.reg_err_item('/' || k, 'unknown_field', 'This field cannot be set here.'); END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  IF p_create THEN
    IF coalesce(p_key, '') !~ '^[A-Z0-9][A-Z0-9-]{1,40}$' THEN errs := errs || public.reg_err_item('/key', 'invalid', 'Upper-case letters, digits and hyphens.'); END IF;
    IF p_patch ? 'form_kind' AND NOT (p_patch ->> 'form_kind' = ANY (ARRAY['dn', 'rn', 'pac', 'fac', 'snag_list'])) THEN errs := errs || public.reg_err_item('/form_kind', 'not_in_list', 'dn, rn, pac, fac or snag_list.'); END IF;
    IF p_patch ? 'record_type' AND NOT (p_patch ->> 'record_type' = ANY (ARRAY['te_dn', 'cw_dn', 'te_rn', 'cw_rn', 'pl', 'open', 'adj'])) THEN errs := errs || public.reg_err_item('/record_type', 'not_in_list', 'A warehouse document type.'); END IF;
    IF p_patch ->> 'form_kind' IS NULL AND p_patch ->> 'record_type' IS NULL AND p_patch ->> 'register_key' IS NULL THEN errs := errs || public.reg_err_item('/register_key', 'required', 'A sequence numbers a form kind, a warehouse document type, a register field, or more than one of these.'); END IF;
    IF p_patch ->> 'form_kind' IS NOT NULL AND p_patch ->> 'record_type' IS NOT NULL
       AND (p_patch ->> 'form_kind', p_patch ->> 'record_type') NOT IN (('dn', 'cw_dn'), ('rn', 'cw_rn')) THEN
      errs := errs || public.reg_err_item('/record_type', 'mismatch', 'Only the CW DN and RN forms share their sequence with a warehouse document type.');
    END IF;
    IF p_patch ->> 'register_key' IS NOT NULL THEN
      IF p_patch ->> 'form_kind' IS NOT NULL OR p_patch ->> 'record_type' IS NOT NULL THEN
        errs := errs || public.reg_err_item('/register_key', 'mismatch', 'A register sequence numbers a register field only, not a form or a warehouse document.');
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = p_patch ->> 'register_key') THEN
        errs := errs || public.reg_err_item('/register_key', 'unknown_register', 'Unknown register.');
      END IF;
      IF coalesce(p_patch ->> 'number_field', '') !~ '^[a-z][a-z0-9_]{0,40}$' THEN
        errs := errs || public.reg_err_item('/number_field', 'invalid', 'The register field the number is written to.');
      ELSIF NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = p_patch ->> 'register_key' AND f.code = p_patch ->> 'number_field' AND f.field_type = 'text' AND f.is_active) THEN
        errs := errs || public.reg_err_item('/number_field', 'unknown_field', 'An active text field of the register.');
      END IF;
    END IF;
    IF p_patch ? 'region_id' AND jsonb_typeof(p_patch -> 'region_id') <> 'null' AND NOT EXISTS (SELECT 1 FROM public.regions r WHERE r.id::text = p_patch ->> 'region_id') THEN
      errs := errs || public.reg_err_item('/region_id', 'unknown_region', 'Unknown region.');
    END IF;
    IF p_patch ->> 'record_type' IN ('pl', 'open', 'adj') AND p_patch ->> 'region_id' IS NOT NULL THEN errs := errs || public.reg_err_item('/region_id', 'not_site_scoped', 'PL, OPEN and ADJ have no site and no region.'); END IF;
    IF p_patch ->> 'record_type' IN ('te_dn', 'cw_dn', 'te_rn', 'cw_rn') AND p_patch ->> 'region_id' IS NULL THEN errs := errs || public.reg_err_item('/region_id', 'required', 'A DN or RN sequence belongs to a region.'); END IF;
    IF EXISTS (SELECT 1 FROM public.doc_sequences x WHERE x.key = p_key) THEN PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'A sequence with this key exists already.')); END IF;
  ELSE
    SELECT * INTO s FROM public.doc_sequences WHERE key = p_key FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The sequence does not exist.')); END IF;
    IF p_version IS NOT NULL AND p_version <> s.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    before := public.doc_sequence_json(p_key);
  END IF;
  IF p_patch ? 'region_code' AND jsonb_typeof(p_patch -> 'region_code') <> 'null' AND p_patch ->> 'region_code' !~ '^[A-Z]{1,6}$' THEN errs := errs || public.reg_err_item('/region_code', 'invalid', '1 to 6 upper-case letters.'); END IF;
  IF p_patch ? 'reset' AND NOT (p_patch ->> 'reset' = ANY (ARRAY['never', 'yearly'])) THEN errs := errs || public.reg_err_item('/reset', 'not_in_list', 'never or yearly.'); END IF;
  IF p_patch ? 'next_value' AND coalesce(p_patch ->> 'next_value', '') !~ '^[0-9]{1,9}$' THEN errs := errs || public.reg_err_item('/next_value', 'invalid', 'A whole number from 1.'); END IF;
  IF p_patch ? 'is_active' AND jsonb_typeof(p_patch -> 'is_active') <> 'boolean' THEN errs := errs || public.reg_err_item('/is_active', 'invalid', 'true or false.'); END IF;
  IF p_create AND NOT (p_patch ? 'pattern') THEN errs := errs || public.reg_err_item('/pattern', 'required', 'The pattern is required.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  errs := public.doc_pattern_errors(coalesce(p_patch ->> 'pattern', s.pattern), coalesce(p_patch ->> 'reset', s.reset, 'yearly'),
    CASE WHEN p_patch ? 'region_code' THEN p_patch ->> 'region_code' ELSE s.region_code END);
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  BEGIN
    IF p_create THEN
      INSERT INTO public.doc_sequences (key, form_kind, record_type, region_id, region_code, pattern, reset, is_active, register_key, number_field, updated_by)
      VALUES (p_key, p_patch ->> 'form_kind', p_patch ->> 'record_type', (p_patch ->> 'region_id')::int, p_patch ->> 'region_code', p_patch ->> 'pattern',
              coalesce(p_patch ->> 'reset', 'yearly'), coalesce((p_patch ->> 'is_active')::boolean, true), p_patch ->> 'register_key', p_patch ->> 'number_field', public.app_actor())
      RETURNING * INTO s;
    ELSE
      UPDATE public.doc_sequences SET
        region_code = CASE WHEN p_patch ? 'region_code' THEN p_patch ->> 'region_code' ELSE region_code END,
        pattern = coalesce(p_patch ->> 'pattern', pattern), reset = coalesce(p_patch ->> 'reset', reset),
        is_active = coalesce((p_patch ->> 'is_active')::boolean, is_active),
        version = version + 1, updated_at = now(), updated_by = public.app_actor()
      WHERE key = p_key RETURNING * INTO s;
    END IF;
  EXCEPTION WHEN unique_violation THEN
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'Another active sequence already numbers this type in this region.'));
  END;
  IF p_patch ? 'next_value' THEN
    nv := (p_patch ->> 'next_value')::int;
    per := public.doc_period(s.reset, public.doc_today());
    INSERT INTO public.doc_sequence_counters (seq_key, period, next_value) VALUES (s.key, per, 1) ON CONFLICT (seq_key, period) DO NOTHING;
    SELECT c.next_value INTO cur FROM public.doc_sequence_counters c WHERE c.seq_key = s.key AND c.period = per FOR UPDATE;
    IF nv < cur THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/next_value', 'only_up', 'The next number can only go up (it is ' || cur || '): numbers are never reused.')));
    END IF;
    UPDATE public.doc_sequence_counters SET next_value = nv WHERE seq_key = p_key AND period = per;
  END IF;
  PERFORM public.log_audit_write(CASE WHEN p_create THEN 'doc_sequence_create' ELSE 'doc_sequence_update' END, 'doc_sequence', s.key, before, public.doc_sequence_json(s.key), p_reason);
  RETURN public.doc_sequence_json(s.key);
END $$;
ALTER FUNCTION public.admin_save_doc_sequence(text, boolean, jsonb, text, integer) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.admin_save_doc_sequence(text, boolean, jsonb, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_save_doc_sequence(text, boolean, jsonb, text, integer) TO pmis_definer;
GRANT EXECUTE ON FUNCTION public.admin_save_doc_sequence(text, boolean, jsonb, text, integer) TO pmis_app;

-- Fill the numbered field of a new register record from the active sequence of its register: the region row of the record's
-- region wins, else the row without a region. Only an empty field is filled (a typed number always wins); a register without an
-- active sequence is untouched. Skipped while seeding: the migration role writes the numbers the source system had.
CREATE OR REPLACE FUNCTION public.reg_assign_number() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  seq public.doc_sequences%ROWTYPE;
  num text;
BEGIN
  IF public.app_is_seeding() THEN RETURN NEW; END IF;
  SELECT * INTO seq FROM public.doc_sequences s
   WHERE s.register_key = NEW.register_key AND s.is_active AND (s.region_id IS NULL OR s.region_id = NEW.region_id)
   ORDER BY s.region_id NULLS LAST LIMIT 1;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF coalesce(btrim(NEW.data ->> seq.number_field), '') <> '' THEN RETURN NEW; END IF;
  num := public.doc_next_number(seq.key, NULL::date, 'register_record', NEW.id);
  IF num IS NOT NULL THEN NEW.data := jsonb_set(NEW.data, ARRAY[seq.number_field], to_jsonb(num), true); END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS b_reg_assign_number ON public.register_records;
CREATE TRIGGER b_reg_assign_number BEFORE INSERT ON public.register_records
  FOR EACH ROW WHEN (NEW.register_key IS NOT NULL) EXECUTE FUNCTION public.reg_assign_number();

-- Rights (house convention, as 0883/0062): the definer owns the function, PUBLIC is closed, only the definer executes it.
ALTER FUNCTION public.reg_assign_number() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.reg_assign_number() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reg_assign_number() TO pmis_definer;
