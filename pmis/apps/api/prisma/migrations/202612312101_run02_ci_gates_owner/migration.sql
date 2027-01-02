-- 202612312101_run02_ci_gates_owner (RUN-02): the ci.gates registry row of
-- 202612312100 shipped with a NULL owner_door, so the settings-registry
-- completeness check flags it (rows_missing_owner / unverified). Declare the
-- one admin door that owns it; the value and screen are unchanged.
-- Mirror: apps/api/prisma/migrations/202612312101_run02_ci_gates_owner/migration.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

UPDATE public.settings_registry
   SET owner_door = 'admin_save_setting', updated_at = now()
 WHERE key = 'ci.gates' AND owner_door IS NULL;
