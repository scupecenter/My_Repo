-- 4089_settings_guard_meetings (G-18): the settings-guard trigger triplet for the M-series meetings door 2120.
-- Mirror: apps/api/prisma/migrations/4089_settings_guard_meetings/migration.sql (kept identical).
--
-- WHY. The M-series guarded settings each change only through their audited door: 2100 guards messaging.features and 2110 guards
-- channels.features with the settings_guarded_keys triplet (INSERT, UPDATE, DELETE), but 2120 seeded meetings.features and shipped
-- its door (admin_set_meetings_features: System Admin or all-regions delegate, reason, If-Match version, audit) WITHOUT the triplet,
-- so a direct write to the settings row was refused only by the table's grants, not by the guard every other protected key has.
-- This adds the same triplet for meetings.features, the exact shape of 2100/2110. The seed row of 2120 was written before the
-- guard existed, which is the order the guard expects (the door and the migration role may write; the application role may not).
-- The door itself already carries the guard's companions (reason, If-Match on settings_etag, the meetings_features_update audit
-- row), so nothing else changes. Additive: no function, grant, key or value changes; a missing triplet is restored, nothing removed.

DROP TRIGGER IF EXISTS b_settings_meetings_features ON public.settings;
DROP TRIGGER IF EXISTS b_settings_meetings_features_update ON public.settings;
DROP TRIGGER IF EXISTS b_settings_meetings_features_delete ON public.settings;
CREATE TRIGGER b_settings_meetings_features BEFORE INSERT ON public.settings FOR EACH ROW
  WHEN (NEW.key = 'meetings.features') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_meetings_features_update BEFORE UPDATE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'meetings.features' OR NEW.key = 'meetings.features') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_meetings_features_delete BEFORE DELETE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'meetings.features') EXECUTE FUNCTION public.settings_guarded_keys();
