-- 9618_ui_brand_constraint_cleanup (contract 0.15.9618): the old UI design value 'aljeel' is out of the live ui_brand value list.
-- Mirror: apps/api/prisma/migrations/9618_ui_brand_constraint_cleanup/migration.sql (kept identical).
--
-- End state:
--   * users.ui_brand is one of current, sapphire, executive, field, obsidian, sahara (null = the organization default).
--   * settings ui.identity default_brand is one of the same values.
--   * Migration 8857 already moved the user rows and the settings default away from the old value and rebuilt the
--     constraint and ui_brands() without it; migration 9616 (PR #3876) moves the current design to 'sapphire'.
--     This migration is the explicit removal: it re-asserts the value list without the old value and moves any row
--     that still carries it to the current design ('sapphire'), so no live row can keep the old value.
--   * Merge after PR #3876: 9616 must have run first. While 'sham' is still a valid design (9616 not applied),
--     this migration refuses to run (see the guard below) instead of dropping 'sham' from the allowed list
--     under live rows. On a fresh install migrations run in numeric order, so 9616 always precedes 9618.
-- No table, grant, role or permission change. No API code change: the brands the API returns come from
-- ui_brands(); the API-side brand list is updated by PR #3876.

SELECT set_config('app.region_ids', '*', true);

-- Migration role.
DO $$
BEGIN
  IF NOT public.app_is_seeding() THEN
    RAISE EXCEPTION '9618: run as the migration role (member of pmis_migrator): the users backstop and the settings guard refuse any other writer';
  END IF;
END $$;

-- Precondition: 9616 (PR #3876) first.
DO $$
BEGIN
  IF ('sham' = ANY (public.ui_brands())) THEN
    RAISE EXCEPTION '9618: migration 9616 (PR #3876) has not run yet: ''sham'' is still a valid design; merge #3876 first';
  END IF;
END $$;

-- Live rows (safety net; migration 8857 already moved them, none are expected).
UPDATE users SET ui_brand = 'sapphire', updated_at = now() WHERE ui_brand = 'aljeel';

UPDATE settings SET value = jsonb_set(value, '{default_brand}', '"sapphire"'::jsonb), updated_at = now()
 WHERE key = 'ui.identity' AND value ->> 'default_brand' = 'aljeel';

-- Value list.
ALTER TABLE users DROP CONSTRAINT users_ui_brand_check;
ALTER TABLE users ADD CONSTRAINT users_ui_brand_check
  CHECK (ui_brand IS NULL OR ui_brand IN ('current', 'sapphire', 'executive', 'field', 'obsidian', 'sahara'));

-- ui_brands().
CREATE OR REPLACE FUNCTION ui_brands() RETURNS text[]
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT ARRAY['current', 'sapphire', 'executive', 'field', 'obsidian', 'sahara']::text[]
$$;

-- Column comment.
COMMENT ON COLUMN users.ui_brand IS '0130/0164: the UI design the user chose (current, sapphire, executive, field, obsidian, sahara); null = follow the organization default (setting ui.identity). Written only by idm_update_own_profile.';

-- Self-check.
DO $$
DECLARE
  n int;
  cdef text;
BEGIN
  SELECT count(*) INTO n FROM users WHERE ui_brand = 'aljeel';
  IF n > 0 THEN RAISE EXCEPTION '9618: % users rows still carry the old design value', n; END IF;
  SELECT count(*) INTO n FROM settings WHERE key = 'ui.identity' AND value ->> 'default_brand' = 'aljeel';
  IF n > 0 THEN RAISE EXCEPTION '9618: the ui.identity setting still carries the old design value'; END IF;
  IF NOT ('sapphire' = ANY (public.ui_brands())) THEN RAISE EXCEPTION '9618: ui_brands() does not list sapphire'; END IF;
  IF ('aljeel' = ANY (public.ui_brands())) THEN RAISE EXCEPTION '9618: ui_brands() still lists the old design value'; END IF;
  SELECT pg_get_constraintdef(oid) INTO cdef FROM pg_constraint
   WHERE conname = 'users_ui_brand_check' AND conrelid = 'public.users'::regclass;
  IF cdef IS NULL THEN RAISE EXCEPTION '9618: users_ui_brand_check is missing'; END IF;
  IF position('aljeel' in cdef) > 0 THEN RAISE EXCEPTION '9618: users_ui_brand_check still lists the old design value'; END IF;
  IF position('sapphire' in cdef) = 0 THEN RAISE EXCEPTION '9618: users_ui_brand_check does not list sapphire'; END IF;
END $$;
