-- 8860_backup_drive_values (contract 0.15.8860, DRIVE-1): the two settings of the optional Drive copy of the database backup, as a new group `backup`
-- of the Settings > Data > System values screen. Mirror: apps/api/prisma/migrations/8860_backup_drive_values/migration.sql (kept identical).
--
-- Adds two rows to system_values_catalogue() and nothing else. The function is patched in place from its own live body (the rows already there,
-- including those of other groups, stay as they are) and is skipped when the group is already in it. Same owner and grants (CREATE OR REPLACE keeps them).
-- No table, no RLS change, no role, no permission key, no grant. The reader (system_values_json) and the guarded writer (admin_save_system_values) are the generic ones:
-- a change needs admin.settings edit for all regions, a reason and If-Match, and writes one audit row.
--   backup.drive_upload_enabled  bool, default false   (the server script infra/backup/db-drive-upload.sh sends an encrypted copy to the private Drive folder only when on)
--   backup.drive_keep_copies     int 1 to 60, default 7 (copies kept in that folder; older ones are removed by the script after a successful upload)

DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"group": "backup"' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "backup", "key": "backup.drive_upload_enabled", "kind": "bool", "default": false},
    {"group": "backup", "key": "backup.drive_keep_copies", "kind": "int", "min": 1, "max": 60, "default": 7}
  ]';
  IF def !~ '\}\s*\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\}(\s*)\]''::jsonb', '},' || replace(add_rows, '\', '\\') || '''::jsonb');
  EXECUTE def;
END $$;
