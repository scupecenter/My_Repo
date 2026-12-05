-- 8004_record_code_every_register (contract 0.15.8004): AH-55 follow-up, every register has a record code column, so a record can be renamed in any register.
-- Mirror: db/sql/8004_record_code_every_register.sql (kept identical).
--
-- Why: 8003 added the rename action. It refuses a register that has no active record_code field (reg_clean_data drops unknown fields), and only Quality had one.
-- What: one optional text column 'record_code' ("Record code") in every register that lacks it, and a trigger so every register created later (custom registers
-- included) gets it too. It is an ordinary register column, not a new table or setting: Settings > Registers > Columns already lets a System Admin rename the
-- label, hide it (a hidden column turns the rename off for that register), move it, or add it to the list, filter, export or template. Defaults:
--   optional, text, not in the list, in the filter and export, NOT in the import template (so no issued template changes its header), last section 'Record'.
-- Existing records are untouched (no key is written); a record gets a code only when someone renames it. Quality keeps its own required column as is.
-- No new permission key, grant or table. The trigger function is owned by pmis_definer like the register admin doors.

-- the section the column sits in (sections are data: register_sections), last in each register
INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT d.register_key, 'Record', 'السجل', 900
FROM register_definitions d
WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = d.register_key AND s.name_en = 'Record');

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, in_template, section, sort_order)
SELECT d.register_key, 'record_code', 'Record code', 'رمز السجل', 'text', false, false, false, NULL, false, false, 'Record', 9000
FROM register_definitions d
WHERE NOT EXISTS (SELECT 1 FROM register_fields f WHERE f.register_key = d.register_key AND f.code = 'record_code')
ON CONFLICT (register_key, code) DO NOTHING;

CREATE OR REPLACE FUNCTION reg_default_record_code() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO public.register_sections (register_key, name_en, name_ar, sort_order)
  SELECT NEW.register_key, 'Record', 'السجل', 900
  WHERE NOT EXISTS (SELECT 1 FROM public.register_sections s WHERE s.register_key = NEW.register_key AND s.name_en = 'Record');
  INSERT INTO public.register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, in_template, section, sort_order)
  VALUES (NEW.register_key, 'record_code', 'Record code', 'رمز السجل', 'text', false, false, false, NULL, false, false, 'Record', 9000)
  ON CONFLICT (register_key, code) DO NOTHING;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS register_definitions_record_code ON register_definitions;
CREATE TRIGGER register_definitions_record_code AFTER INSERT ON register_definitions FOR EACH ROW EXECUTE FUNCTION reg_default_record_code();

DO $$
BEGIN
  ALTER FUNCTION reg_default_record_code() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION reg_default_record_code() FROM PUBLIC;
END $$;
