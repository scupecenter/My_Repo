-- 4880_field_lists_one_store (contract 0.15.4880, U-27 step 5): the field lists read and written in the one list store (list_catalogues and list_values), through gated functions that
-- are never run by the migration. Mirror: db/sql/4880_field_lists_one_store.sql (kept identical).
--
-- Additive: functions only. No table, row, trigger, permission key, role or grant is changed by the migration, and field permissions are not touched.
--   field_lists_fold(reason): the switch. An administrator with the 'fields' admin right runs it. It refuses unless the copy exists and field_lists_parity() is empty. It then renames the
--     table field_list_values to field_list_values_retired (rows, triggers and the foreign key stay on it, untouched) and creates the view field_list_values over the copy catalogues of list_values
--     with the same columns. Every reader and writer (the API queries, custom_validate, the template columns, admin_save_field and the 4874 follow) keeps working by name: a read is a read
--     of the one store, and an insert, update or delete on the view is applied to list_values by INSTEAD OF triggers that keep the old guards (code and field immutable, no delete on a field
--     that holds values) and the field set version bump. field_lists_all is redefined so a value shows once. One audit row (field_lists_fold).
--   field_lists_unfold(reason): the exact undo. It writes the current view rows back into the retired table, removes the view, renames the table back and restores field_lists_all.
--   field_lists_drop_retired(reason): the only drop. It refuses unless the view is in place, and unless every row of the retired table also exists in the view (nothing would be lost).
--     After it the retired table is gone and unfold is refused; the copy in list_values is then the only store. One audit row (field_lists_drop).
--   field_lists_state(): the read door (folded or not, retired table present, open parity rows, counts).
--   field_lists_uncopy (4828) is redefined to refuse while the fold is in place (it would delete the live store).
-- The three action functions rename and drop tables, so they keep the owner of the tables (as the 4828 undo does); EXECUTE is revoked from PUBLIC. Each one checks the fields admin right itself.
CREATE OR REPLACE FUNCTION field_lists_folded() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT c.relkind = 'v' FROM pg_catalog.pg_class c WHERE c.oid = to_regclass('public.field_list_values')), false);
$$;

CREATE OR REPLACE FUNCTION field_list_values_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE fid uuid; cat text; f public.field_definitions%ROWTYPE; r public.list_values%ROWTYPE;
BEGIN
  fid := CASE WHEN TG_OP = 'INSERT' THEN NEW.field_id ELSE OLD.field_id END;
  SELECT * INTO f FROM public.field_definitions WHERE id = fid;
  IF NOT FOUND THEN RAISE EXCEPTION 'list option on an unknown field' USING ERRCODE = 'foreign_key_violation'; END IF;
  cat := 'FL' || replace(fid::text, '-', '');
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.list_catalogues (code, name_en, name_ar, critical, status, allow_other, description)
    VALUES (cat, f.label_en, f.label_ar, false, 'confirmed', false, 'Copy of field_definitions ' || fid::text || ' (U-27). field_list_values stays the source of truth.')
    ON CONFLICT (code) DO NOTHING;
    INSERT INTO public.list_values (id, catalogue_code, code, label_en, label_ar, sort_order, is_active)
    VALUES (coalesce(NEW.id, gen_random_uuid()), cat, NEW.code, NEW.label_en, NEW.label_ar, coalesce(NEW.sort_order, 0), coalesce(NEW.is_active, true))
    RETURNING * INTO r;
    NEW.id := r.id;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.field_id IS DISTINCT FROM OLD.field_id OR NEW.code IS DISTINCT FROM OLD.code THEN
      RAISE EXCEPTION 'list option field and code are immutable (deactivate and add a new option)' USING ERRCODE = 'check_violation';
    END IF;
    UPDATE public.list_values SET label_en = NEW.label_en, label_ar = NEW.label_ar, sort_order = NEW.sort_order, is_active = NEW.is_active
     WHERE catalogue_code = cat AND code = OLD.code;
  ELSE
    IF public.field_has_values(f.entity_type, f.code) THEN
      RAISE EXCEPTION 'list option % is on a field that holds values: deactivate it instead', OLD.code USING ERRCODE = 'check_violation';
    END IF;
    DELETE FROM public.list_values WHERE catalogue_code = cat AND code = OLD.code;
  END IF;
  INSERT INTO public.field_set_versions (entity_type, version, updated_at) VALUES (f.entity_type, 1, now())
  ON CONFLICT (entity_type) DO UPDATE SET version = field_set_versions.version + 1, updated_at = now();
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

CREATE OR REPLACE FUNCTION field_lists_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE folded boolean := public.field_lists_folded();
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('folded', folded, 'retired_table', to_regclass('public.field_list_values_retired') IS NOT NULL,
    'parity_open', (SELECT count(*) FROM public.field_lists_parity()),
    'values', (SELECT count(*) FROM public.field_list_values));
END $$;

CREATE OR REPLACE FUNCTION field_lists_fold(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('fields', true);
  IF p_reason IS NULL OR length(btrim(p_reason)) < 3 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason is required.')));
  END IF;
  IF public.field_lists_folded() THEN RETURN public.field_lists_state(); END IF;
  IF (SELECT count(*) FROM public.field_lists_parity()) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'not_in_step', 'The list copy does not match field_list_values: run field_lists_copy and see field_lists_parity.')));
  END IF;
  SELECT count(*) INTO n FROM public.field_list_values;
  ALTER TABLE public.field_list_values RENAME TO field_list_values_retired;
  CREATE VIEW public.field_list_values AS
    SELECT l.id, fd.id AS field_id, l.code, l.label_en, l.label_ar, l.sort_order, l.is_active
    FROM public.list_values l
    JOIN public.list_catalogues c ON c.code = l.catalogue_code AND c.description LIKE 'Copy of field_definitions %'
    JOIN public.field_definitions fd ON 'FL' || replace(fd.id::text, '-', '') = c.code;
  CREATE TRIGGER field_list_values_write INSTEAD OF INSERT OR UPDATE OR DELETE ON public.field_list_values FOR EACH ROW EXECUTE FUNCTION public.field_list_values_write();
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.field_list_values TO pmis_app;
  GRANT SELECT, INSERT, UPDATE ON public.field_list_values TO pmis_definer;
  CREATE OR REPLACE VIEW public.field_lists_all WITH (security_invoker = true) AS
    SELECT 'field:' || v.field_id::text AS list_ref, v.code, v.label_en, v.label_ar, v.sort_order, v.is_active, 'field_list_values'::text AS source FROM public.field_list_values v
    UNION ALL
    SELECT 'catalogue:' || l.catalogue_code, l.code, l.label_en, l.label_ar, l.sort_order, l.is_active, 'list_values' FROM public.list_values l
     WHERE NOT EXISTS (SELECT 1 FROM public.list_catalogues c WHERE c.code = l.catalogue_code AND c.description LIKE 'Copy of field_definitions %');
  IF (SELECT count(*) FROM public.field_list_values) <> n THEN
    RAISE EXCEPTION 'field list fold: row count changed (% before, % after); nothing applied', n, (SELECT count(*) FROM public.field_list_values) USING ERRCODE = 'data_exception';
  END IF;
  PERFORM public.log_audit_write('field_lists_fold', 'field_list_values', 'all', jsonb_build_object('folded', false, 'values', n), jsonb_build_object('folded', true, 'values', n), p_reason);
  RETURN public.field_lists_state();
END $$;

CREATE OR REPLACE FUNCTION field_lists_unfold(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('fields', true);
  IF p_reason IS NULL OR length(btrim(p_reason)) < 3 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason is required.')));
  END IF;
  IF NOT public.field_lists_folded() THEN RETURN public.field_lists_state(); END IF;
  IF to_regclass('public.field_list_values_retired') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'not_in_step', 'The retired table was dropped: the list store is now the only one.')));
  END IF;
  ALTER TABLE public.field_list_values_retired DISABLE TRIGGER USER;
  DELETE FROM public.field_list_values_retired;
  INSERT INTO public.field_list_values_retired (id, field_id, code, label_en, label_ar, sort_order, is_active)
    SELECT v.id, v.field_id, v.code, v.label_en, v.label_ar, v.sort_order, v.is_active FROM public.field_list_values v;
  GET DIAGNOSTICS n = ROW_COUNT;
  ALTER TABLE public.field_list_values_retired ENABLE TRIGGER USER;
  CREATE OR REPLACE VIEW public.field_lists_all WITH (security_invoker = true) AS
    SELECT 'field:' || v.field_id::text AS list_ref, v.code, v.label_en, v.label_ar, v.sort_order, v.is_active, 'field_list_values'::text AS source FROM public.field_list_values_retired v
    UNION ALL
    SELECT 'catalogue:' || l.catalogue_code, l.code, l.label_en, l.label_ar, l.sort_order, l.is_active, 'list_values' FROM public.list_values l;
  DROP VIEW public.field_list_values;
  ALTER TABLE public.field_list_values_retired RENAME TO field_list_values;
  PERFORM public.log_audit_write('field_lists_unfold', 'field_list_values', 'all', jsonb_build_object('folded', true, 'values', n), jsonb_build_object('folded', false, 'values', n), p_reason);
  RETURN public.field_lists_state();
END $$;

CREATE OR REPLACE FUNCTION field_lists_drop_retired(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lost integer;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('fields', true);
  IF p_reason IS NULL OR length(btrim(p_reason)) < 3 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason is required.')));
  END IF;
  IF NOT public.field_lists_folded() OR to_regclass('public.field_list_values_retired') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'not_in_step', 'Nothing to drop: the fold is not in place or the table is already gone.')));
  END IF;
  SELECT count(*) INTO lost FROM public.field_list_values_retired r WHERE NOT EXISTS (SELECT 1 FROM public.field_list_values v WHERE v.field_id = r.field_id AND v.code = r.code);
  IF lost > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'not_in_step', lost::text || ' retired rows are not in the list store; nothing is dropped.')));
  END IF;
  PERFORM public.log_audit_write('field_lists_drop', 'field_list_values', 'retired', jsonb_build_object('retired_rows', (SELECT count(*) FROM public.field_list_values_retired)), NULL, p_reason);
  DROP TABLE public.field_list_values_retired;
  RETURN public.field_lists_state();
END $$;

CREATE OR REPLACE FUNCTION field_lists_uncopy() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  IF public.field_lists_folded() THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'not_in_step', 'The field lists are folded into the list store: run field_lists_unfold first.')));
  END IF;
  DELETE FROM public.list_values v WHERE v.catalogue_code LIKE 'FL%' AND EXISTS (SELECT 1 FROM public.list_catalogues c WHERE c.code = v.catalogue_code AND c.description LIKE 'Copy of field_definitions %');
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM public.list_catalogues c WHERE c.code LIKE 'FL%' AND c.description LIKE 'Copy of field_definitions %';
  RETURN n;
END $$;

DO $$
BEGIN
  ALTER FUNCTION field_lists_folded() OWNER TO pmis_definer;
  ALTER FUNCTION field_lists_state() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION field_lists_folded(), field_list_values_write(), field_lists_state(), field_lists_fold(text), field_lists_unfold(text), field_lists_drop_retired(text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION field_lists_folded(), field_list_values_write(), field_lists_state() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON FUNCTION field_lists_folded() FROM pmis_app;
    GRANT EXECUTE ON FUNCTION field_lists_state(), field_lists_fold(text), field_lists_unfold(text), field_lists_drop_retired(text) TO pmis_app;
  END IF;
END $$;
