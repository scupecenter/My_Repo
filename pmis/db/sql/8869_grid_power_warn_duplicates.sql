-- 8869_grid_power_warn_duplicates: the 8005 seed named the register 'gecol'; the rename 7500 (gecol -> grid_power) sorts before 8005, so on a database built from scratch
-- the two number columns of Grid power never got the flag. Additive and idempotent: flag grid_power pr_no and meter_no where they are still off (a text column only).
-- No table, no grant, no trigger, no function. 8005 and 7500 are not edited. Mirror: prisma/migrations/8869_grid_power_warn_duplicates/migration.sql (identical).
UPDATE register_fields SET warn_duplicates = true
 WHERE field_type = 'text'
   AND NOT warn_duplicates
   AND (register_key, code) IN (('grid_power', 'pr_no'), ('grid_power', 'meter_no'));
