-- 9979: the visible UI design value is 'sapphire'.
--
-- End state:
--   * users.ui_brand is one of current, sapphire, executive, field, obsidian, sahara, primer (null = the organization default).
--   * settings ui.identity default_brand is one of the same values.
--   * task_delay_periods.party is unchanged (gecol, hlc, client, contractor, external, sham): the party is the owner team, not the UI design.
--   * register_fields labels are unchanged: they name the owner teams, not the UI design.
--   * the code identifiers, storage keys and migration names that carry 'sham' are unchanged (a fingerprint, not a visible name).
-- Mirror: db/sql/9979_sapphire_brand.sql (kept identical to this file).

SELECT set_config('app.region_ids', '*', true);

-- Migration role.
DO $$
BEGIN
  IF NOT public.app_is_seeding() THEN
    RAISE EXCEPTION '9979: run as the migration role (member of pmis_migrator): the users backstop and the settings guard refuse any other writer';
  END IF;
END $$;

-- users.ui_brand value list.
ALTER TABLE users DROP CONSTRAINT users_ui_brand_check;

-- Live rows.
UPDATE users SET ui_brand = 'sapphire', updated_at = now() WHERE ui_brand = 'sham';

UPDATE settings SET value = jsonb_set(value, '{default_brand}', '"sapphire"'::jsonb), updated_at = now()
 WHERE key = 'ui.identity' AND value ->> 'default_brand' = 'sham';
UPDATE settings SET description = replace(description, 'current|sham|executive|field', 'current|sapphire|executive|field'), updated_at = now()
 WHERE key = 'ui.identity' AND description LIKE '%sham%';

-- Value list.
ALTER TABLE users ADD CONSTRAINT users_ui_brand_check
  CHECK (ui_brand IS NULL OR ui_brand IN ('current', 'sapphire', 'executive', 'field', 'obsidian', 'sahara', 'primer'));

-- ui_brands().
CREATE OR REPLACE FUNCTION ui_brands() RETURNS text[]
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT ARRAY['current', 'sapphire', 'executive', 'field', 'obsidian', 'sahara', 'primer']::text[]
$$;

-- Column comment.
COMMENT ON COLUMN users.ui_brand IS '0130/0164: the UI design the user chose (current, sapphire, executive, field, obsidian, sahara, primer); null = follow the organization default (setting ui.identity). Written only by idm_update_own_profile.';

-- Self-check.
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM users WHERE ui_brand = 'sham';
  IF n > 0 THEN RAISE EXCEPTION '9979: % users rows still carry the old design value', n; END IF;
  SELECT count(*) INTO n FROM settings WHERE key = 'ui.identity' AND value ->> 'default_brand' = 'sham';
  IF n > 0 THEN RAISE EXCEPTION '9979: the ui.identity setting still carries the old design value'; END IF;
  IF NOT ('sapphire' = ANY (public.ui_brands())) THEN RAISE EXCEPTION '9979: ui_brands() does not list sapphire'; END IF;
  IF ('sham' = ANY (public.ui_brands())) THEN RAISE EXCEPTION '9979: ui_brands() still lists the old design value'; END IF;
  IF NOT ('primer' = ANY (public.ui_brands())) THEN RAISE EXCEPTION '9979: ui_brands() does not list primer'; END IF;
END $$;
