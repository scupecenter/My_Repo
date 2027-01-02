-- 202701021715_excel_workbook_rename: the whole Excel workbook template and sheet take their
-- Excel workbook name (owner ruling 2027-01-02: the system creates the structure, the workflow
-- and the signed template for download and data entry, under no other name).
-- Mirror: db/sql/202701021715_excel_workbook_rename.sql (kept byte-identical).
--
--   1. The template. TPL-MASTER becomes TPL-EXCEL-WORKBOOK, named "Excel workbook (all sheets)".
--      The retired id is kept in previous_ids: a signed file issued before the rename is
--      accepted by the upload and converted (import.service, excel-workbook-aliases), never
--      refused for the rename alone. History rows that name the template by id in a list
--      (import_uploads, template_parts) move to the new id; audit and System Log rows are a
--      record of what was said at the time and are not rewritten.
--   2. The sheet. Stored functions that name the template or its sheet by literal are
--      rewritten in place (CREATE OR REPLACE keeps owner and grants, as in 0156), so the
--      next issued version carries the sheet "Excel workbook". tpl_sync then issues that
--      version at once; the retired sheet name is accepted on upload and converted.
--   3. The stored objects themselves. master_columns is renamed to the physical table
--      excel_columns (grants, policies, triggers and foreign keys follow the rename), and
--      the derived values read model site_master_values is renamed to excel_values; it is
--      computed from sites/tasks, so there is no stored values table to duplicate.
--      Compatibility views keep the retired names readable (security_invoker, SELECT only
--      for the application role) for older signed files and external readers. Stored
--      functions are rewritten from the retired object names to the Excel workbook names.
--      The stored template kind, batch source and export job kind likewise stay as the
--      documented aliases in apps/api/src/common/excel-workbook-aliases.ts.

ALTER TABLE master_columns RENAME TO excel_columns;
ALTER VIEW site_master_values RENAME TO excel_values;
CREATE VIEW master_columns WITH (security_invoker = true) AS SELECT * FROM excel_columns;
CREATE VIEW site_master_values WITH (security_invoker = true) AS SELECT * FROM excel_values;
COMMENT ON TABLE excel_columns IS 'The Excel workbook column catalogue (physical table, renamed from master_columns).';
COMMENT ON VIEW excel_values IS 'The Excel workbook values read model (derived from sites/tasks, renamed from site_master_values).';
COMMENT ON VIEW master_columns IS 'Compatibility view over the physical excel_columns table.';
COMMENT ON VIEW site_master_values IS 'Compatibility view over the excel_values read model.';
GRANT SELECT ON master_columns, site_master_values TO pmis_app;

UPDATE template_definitions
   SET previous_ids = CASE WHEN 'TPL-MASTER' = ANY (previous_ids) THEN previous_ids
                           ELSE previous_ids || 'TPL-MASTER' END,
       template_id = 'TPL-EXCEL-WORKBOOK',
       name = 'Excel workbook (all sheets)',
       name_ar = 'ملف Excel الكامل (كل الأوراق)'
 WHERE template_id = 'TPL-MASTER';

UPDATE template_parts SET template_id = 'TPL-EXCEL-WORKBOOK' WHERE template_id = 'TPL-MASTER';
UPDATE import_uploads SET template_id = 'TPL-EXCEL-WORKBOOK' WHERE template_id = 'TPL-MASTER';

-- Stored functions that hold the retired id or sheet name as a literal.
DO $$
DECLARE r record; src text;
BEGIN
  FOR r IN SELECT p.oid, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public' AND p.prokind = 'f'
              AND (position('''TPL-MASTER''' IN p.prosrc) > 0
                   OR position('''Master''' IN p.prosrc) > 0
                   OR position('''Master!''' IN p.prosrc) > 0
                   OR position('/exports/master/' IN p.prosrc) > 0
                   OR p.prosrc ~ '\mmaster_columns\M'
                   OR p.prosrc ~ '\msite_master_values\M')
  LOOP
    src := pg_get_functiondef(r.oid);
    src := replace(src, '''TPL-MASTER''', '''TPL-EXCEL-WORKBOOK''');
    src := replace(src, '''Master!''', '''Excel workbook!''');
    src := replace(src, '''Master''', '''Excel workbook''');
    src := replace(src, '/exports/master/', '/exports/excel-workbook/');
    src := regexp_replace(src, '\mmaster_columns\M', 'excel_columns', 'g');
    src := regexp_replace(src, '\msite_master_values\M', 'excel_values', 'g');
    EXECUTE src;
  END LOOP;
END $$;

-- Issue the renamed version now, so a download after this migration carries the new
-- id and sheet name; older issued versions stay readable for the converted upload.
SELECT public.tpl_sync('TPL-EXCEL-WORKBOOK', 'excel-workbook-rename');

GRANT SELECT ON excel_columns, excel_values TO pmis_app;
