-- 202701021715_site_register_rename: the whole Site Register template and sheet take their
-- Site Register name (owner ruling 2027-01-02: the system creates the structure, the workflow
-- and the signed template for download and data entry, under no other name).
-- Mirror: db/sql/202701021715_site_register_rename.sql (kept byte-identical).
--
--   1. The template. TPL-SITE-REGISTER becomes TPL-SITE-REGISTER, named "Site Register (all sheets)".
--      The retired id is kept in previous_ids: a signed file issued before the rename is
--      accepted by the upload and converted (import.service, site-register-aliases), never
--      refused for the rename alone. History rows that name the template by id in a list
--      (import_uploads, template_parts) move to the new id; audit and System Log rows are a
--      record of what was said at the time and are not rewritten.
--   2. The sheet. Stored functions that name the template or its sheet by literal are
--      rewritten in place (CREATE OR REPLACE keeps owner and grants, as in 0156), so the
--      next issued version carries the sheet "Site Register". tpl_sync then issues that
--      version at once; the retired sheet name is accepted on upload and converted.
--   3. Alias views. register_catalog reads the stored column catalogue and
--      site_register_values reads the stored values view, so application code names only
--      the Site Register names. The stored objects keep their names: applied migrations,
--      grants, policies and triggers that bind them are history and are not rewritten.
--      The stored template kind, batch source and export job kind likewise stay as the
--      documented aliases in apps/api/src/common/site-register-aliases.ts.

UPDATE template_definitions
   SET previous_ids = CASE WHEN 'TPL-SITE-REGISTER' = ANY (previous_ids) THEN previous_ids
                           ELSE previous_ids || 'TPL-SITE-REGISTER' END,
       template_id = 'TPL-SITE-REGISTER',
       name = 'Site Register (all sheets)',
       name_ar = 'سجل المواقع الكامل (كل الأوراق)'
 WHERE template_id = 'TPL-SITE-REGISTER';

UPDATE template_parts SET template_id = 'TPL-SITE-REGISTER' WHERE template_id = 'TPL-SITE-REGISTER';
UPDATE import_uploads SET template_id = 'TPL-SITE-REGISTER' WHERE template_id = 'TPL-SITE-REGISTER';

-- Stored functions that hold the retired id or sheet name as a literal.
DO $$
DECLARE r record; src text;
BEGIN
  FOR r IN SELECT p.oid, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public' AND p.prokind = 'f'
              AND (position('''TPL-SITE-REGISTER''' IN p.prosrc) > 0
                   OR (p.proname LIKE '%master%' AND position('''Site Register''' IN p.prosrc) > 0)
                   OR position('/exports/master/' IN p.prosrc) > 0)
  LOOP
    src := pg_get_functiondef(r.oid);
    src := replace(src, '''TPL-SITE-REGISTER''', '''TPL-SITE-REGISTER''');
    src := replace(src, '''Site Register''', '''Site Register''');
    src := replace(src, '/exports/master/', '/exports/site-register/');
    EXECUTE src;
  END LOOP;
END $$;

-- Issue the renamed version now, so a download after this migration carries the new
-- id and sheet name; older issued versions stay readable for the converted upload.
SELECT public.tpl_sync('TPL-SITE-REGISTER', 'site-register-rename');

CREATE OR REPLACE VIEW register_catalog AS SELECT * FROM register_catalog;
CREATE OR REPLACE VIEW site_register_values AS SELECT * FROM site_register_values;
COMMENT ON VIEW register_catalog IS 'The Site Register column catalogue (alias of the stored register_catalog table).';
COMMENT ON VIEW site_register_values IS 'The Site Register values read model (alias of the stored site_register_values view).';
GRANT SELECT ON register_catalog, site_register_values TO pmis_app;
