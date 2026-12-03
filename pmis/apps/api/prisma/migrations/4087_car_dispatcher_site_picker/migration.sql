-- 4087 (FINAL-S3): car_dispatcher.site_id stops being typed text and becomes the site picker (field type `site`).
-- The stored value stays the site id as text, so the booking flow (075 `fa_new_draft`) and the booking trigger read it unchanged.
-- Additive: one field row updated (idempotent), no table, no list, no grant, no permission change.
-- Mirror: db/sql/4087_car_dispatcher_site_picker.sql (kept identical to prisma/migrations/4087_car_dispatcher_site_picker/migration.sql).
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE n int;
BEGIN
  UPDATE register_fields SET field_type = 'site' WHERE register_key = 'car_dispatcher' AND code = 'site_id' AND field_type <> 'site';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 AND NOT EXISTS (SELECT 1 FROM register_fields WHERE register_key = 'car_dispatcher' AND code = 'site_id' AND field_type = 'site') THEN
    RAISE EXCEPTION 'register field car_dispatcher.site_id not found';
  END IF;
END $$;
