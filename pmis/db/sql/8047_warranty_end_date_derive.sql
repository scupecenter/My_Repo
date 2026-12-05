-- 8047_warranty_end_date_derive: records review 2026-12-05 section 1.3, REC-REGISTERS-4-8-FIELDS (c). Additive: one trigger function and one trigger; no table, no grant, no permission change.
-- Mirror: apps/api/prisma/migrations/8047_warranty_end_date_derive/migration.sql (byte-identical). SAFE TO REPEAT.
--
-- WHAT. A warranty_dlp record with a Start date and Months but an empty End date gets the End date filled on save: start + months calendar months (12 months from 2026-01-15 ends 2027-01-15).
-- The expiry radar and the calendar feed read data.end_date in SQL, so the value is written into the record, not derived on read.
-- A typed End date is never changed (the person can still set it, for example when the contract counts the day before). Months must be a whole number 1 to 240; anything else leaves the field empty.
-- Only an empty End date is filled, so editing Start or Months after a typed date keeps the typed date.
CREATE OR REPLACE FUNCTION warranty_dlp_end_date_fill() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE s text := NEW.data ->> 'start_date'; m text := NEW.data ->> 'months'; n int;
BEGIN
  IF coalesce(btrim(NEW.data ->> 'end_date'), '') <> '' THEN RETURN NEW; END IF;
  IF s IS NULL OR s !~ '^\d{4}-\d{2}-\d{2}$' OR m IS NULL OR m !~ '^\d{1,3}(\.0+)?$' THEN RETURN NEW; END IF;
  n := floor(m::numeric)::int;
  IF n < 1 OR n > 240 THEN RETURN NEW; END IF;
  BEGIN
    NEW.data := jsonb_set(NEW.data, '{end_date}', to_jsonb(to_char((s::date + make_interval(months => n))::date, 'YYYY-MM-DD')), true);
  EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
    RETURN NEW;
  END;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS b_warranty_dlp_end_fill ON register_records;
CREATE TRIGGER b_warranty_dlp_end_fill BEFORE INSERT OR UPDATE OF data ON register_records
  FOR EACH ROW WHEN (NEW.register_key = 'warranty_dlp') EXECUTE FUNCTION warranty_dlp_end_date_fill();

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('warranty_end_date_derive_applied', 'workflow', NULL, jsonb_build_object('trigger', 'b_warranty_dlp_end_fill'),
        'Records review 1.3 (migration 8047): the warranty End date is filled from Start and Months when empty.');
