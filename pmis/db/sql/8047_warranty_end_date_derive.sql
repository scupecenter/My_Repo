-- 8047_warranty_end_date_derive: records review 2026-12-05 section 1.3, REC-REGISTERS-4-8-FIELDS (c). Additive: no new trigger (the trigger budget is not touched), no table, no grant, no permission change.
-- Mirror: apps/api/prisma/migrations/8047_warranty_end_date_derive/migration.sql (byte-identical). SAFE TO REPEAT.
--
-- WHAT. A warranty_dlp record with a Start date and Months but an empty End date gets the End date filled on save: start + months calendar months (12 months from 2026-01-15 ends 2027-01-15).
-- The expiry radar and the calendar feed read data.end_date in SQL, so the value is written into the record, not derived on read.
-- A typed End date is never changed. Months must be a whole number 1 to 240; anything else leaves the field empty. Only an empty End date is filled.
-- HOW. The existing BEFORE INSERT OR UPDATE OF data trigger register_records_computed (function reg_computed_apply) gets a branch at the start of its body. The function is an accumulating
-- object, so it is patched in place from its live text (never a whole redefinition), anchored, idempotent, same owner and rights. No trigger is added or changed.
DO $$
DECLARE def text; blk text; pos int;
BEGIN
  def := pg_get_functiondef('public.reg_computed_apply()'::regprocedure);
  IF position('warranty_dlp_end_fill' IN def) = 0 THEN
    pos := position('DECLARE ' IN def);
    IF pos = 0 THEN RAISE EXCEPTION 'reg_computed_apply() has no DECLARE to patch'; END IF;
    def := left(def, pos + 7) || 'wd_s text; wd_m text; wd_n int; ' || substr(def, pos + 8);
    blk := E'BEGIN\n'
      || E'  -- warranty_dlp_end_fill (8047)\n'
      || E'  IF NEW.register_key = ''warranty_dlp'' AND coalesce(btrim(NEW.data ->> ''end_date''), '''') = '''' THEN\n'
      || E'    wd_s := NEW.data ->> ''start_date''; wd_m := NEW.data ->> ''months'';\n'
      || E'    IF wd_s ~ ''^\\d{4}-\\d{2}-\\d{2}$'' AND wd_m ~ ''^\\d{1,3}(\\.0+)?$'' THEN\n'
      || E'      wd_n := floor(wd_m::numeric)::int;\n'
      || E'      IF wd_n BETWEEN 1 AND 240 THEN\n'
      || E'        BEGIN\n'
      || E'          NEW.data := jsonb_set(NEW.data, ''{end_date}'', to_jsonb(to_char((wd_s::date + make_interval(months => wd_n))::date, ''YYYY-MM-DD'')), true);\n'
      || E'        EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN NULL;\n'
      || E'        END;\n'
      || E'      END IF;\n'
      || E'    END IF;\n'
      || E'  END IF;\n';
    pos := position(E'BEGIN\n' IN def);
    IF pos = 0 THEN RAISE EXCEPTION 'reg_computed_apply() has no BEGIN to patch'; END IF;
    EXECUTE left(def, pos - 1) || blk || substr(def, pos + 6);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('warranty_end_date_derive_applied', 'workflow', NULL, jsonb_build_object('host', 'reg_computed_apply'),
        'Records review 1.3 (migration 8047): the warranty End date is filled from Start and Months when empty.');
