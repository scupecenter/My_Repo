-- 4816_snags_register_definition (contract 0.15.4816, U-17 first slice): the list catalogue and the written plan for snags as a register. Mirror: apps/api/prisma/migrations/4816_snags_register_definition/migration.sql (kept identical).
--
-- Additive. No register_definitions row yet: a new register row feeds the Matrix (cells per register) and the register count the Matrix test pins, so the row belongs to
-- the change that also builds the matrix cells and the grants for it. Here: no new permission key, no role, no access widening, no change to the snags tables, routes,
-- screens or the snag approval path (review, approve, snag_level_voters), which stay the source of truth.
--   1. list_catalogues 'SnagSeverity' with one list value per snag_severities row (code, labels, order, active), copied once (severities as a list catalogue).
--   2. snag_register_blueprint: the fields the register 'snags' will carry (module 'quality', 2 levels), read only, so the definition change is reviewed against it.
--   3. snag_register_parity(): rows that differ between snag_severities and the SnagSeverity catalogue (empty = in step), for the test and for the later data move.
-- What remains (the register row, the data migration, photo slots, the level engine, switching routes and screens) is in docs/plans/specs/u17-snags-register.md.
INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description)
VALUES ('SnagSeverity', 'Snag severity', 'خطورة الملاحظة', true, 'confirmed', false, 'Mirror of snag_severities for the snags register (U-17). snag_severities stays the source of truth until the data move.')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order, is_active)
SELECT 'SnagSeverity', s.code, s.name_en, s.name_ar, s.sort_order, s.is_active FROM snag_severities s
ON CONFLICT (catalogue_code, code) DO NOTHING;

CREATE OR REPLACE VIEW snag_register_blueprint WITH (security_invoker = true) AS
  SELECT * FROM (VALUES
    ('title',       'text',          false, NULL::text,        10),
    ('description', 'text',          true,  NULL,              20),
    ('scope',       'text',          true,  NULL,              30),
    ('stage_ref',   'text',          false, NULL,              40),
    ('severity',    'list',          false, 'SnagSeverity',    50),
    ('target_date', 'date',          false, NULL,              60),
    ('responsible', 'external_team', false, NULL,              70),
    ('closed_on',   'date',          false, NULL,              80)
  ) v(code, field_type, required, list_catalogue, sort_order);

CREATE OR REPLACE FUNCTION snag_register_parity() RETURNS TABLE (code text, problem text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT s.code, 'missing in the catalogue'::text FROM snag_severities s
    WHERE public.app_actor() IS NOT NULL AND NOT EXISTS (SELECT 1 FROM list_values v WHERE v.catalogue_code = 'SnagSeverity' AND v.code = s.code)
  UNION ALL
  SELECT v.code, 'only in the catalogue' FROM list_values v
    WHERE public.app_actor() IS NOT NULL AND v.catalogue_code = 'SnagSeverity' AND NOT EXISTS (SELECT 1 FROM snag_severities s WHERE s.code = v.code)
  UNION ALL
  SELECT s.code, 'label or order differs' FROM snag_severities s JOIN list_values v ON v.catalogue_code = 'SnagSeverity' AND v.code = s.code
    WHERE public.app_actor() IS NOT NULL AND (v.label_en IS DISTINCT FROM s.name_en OR v.label_ar IS DISTINCT FROM s.name_ar OR v.sort_order <> s.sort_order OR v.is_active <> s.is_active);
$$;
DO $$
BEGIN
  ALTER FUNCTION snag_register_parity() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION snag_register_parity() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION snag_register_parity() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION snag_register_parity() TO pmis_app;
    GRANT SELECT ON snag_register_blueprint TO pmis_app;
  END IF;
END $$;

-- Settings data reset: the snags register key belongs to the Quality Control part (QC snags), patched in place into data_reset_register_part() (idempotent).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''snags''' IN def) = 0 THEN
    IF position('''quality_te''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no quality_te key to patch'; END IF;
    EXECUTE regexp_replace(def, '''quality_te''', '''quality_te'', ''snags''');
  END IF;
END $$;
