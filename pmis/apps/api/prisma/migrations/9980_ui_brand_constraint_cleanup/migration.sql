-- 9980_ui_brand_constraint_cleanup (contract 0.15.9980): the old UI design value 'aljeel' is out of the live ui_brand value list.
-- Mirror: apps/api/prisma/migrations/9980_ui_brand_constraint_cleanup/migration.sql (kept identical).
--
-- End state:
--   * users.ui_brand is one of current, sapphire, executive, field, obsidian, sahara, primer (null = the organization default).
--   * settings ui.identity default_brand is one of the same values.
--   * Migration 8857 already moved the user rows and the settings default away from the old value and rebuilt the
--     constraint and ui_brands() without it; migration 9731 (merged on main) already moved the current
--     design to 'sapphire' and removed 'sham' from ui_brands(), so this migration has no open-PR
--     predecessor (Strix 2026-12-18: the earlier #3876/9979 dependency is already satisfied on main;
--     9979 on main is force_row_level_security). This migration is the explicit removal: it re-asserts
--     the value list without the old value and moves any row that still carries it to 'sapphire'.
--   * Fail-safe guard kept: while 'sham' is still a valid design (a database that has not applied
--     9731), this migration refuses to run instead of dropping 'sham' under live rows.
-- No table, grant, role or permission change. No API code change: the brands the API returns come from
-- ui_brands(); the API-side brand list is updated by PR #3876.

SELECT set_config('app.region_ids', '*', true);

-- Migration role.
DO $$
BEGIN
  IF NOT public.app_is_seeding() THEN
    RAISE EXCEPTION '9980: run as the migration role (member of pmis_migrator): the users backstop and the settings guard refuse any other writer';
  END IF;
END $$;

-- Precondition: 9731 (merged) first.
DO $$
BEGIN
  IF ('sham' = ANY (public.ui_brands())) THEN
    RAISE EXCEPTION '9980: migration 9731 has not run yet: ''sham'' is still a valid design; apply 9731 first';
  END IF;
END $$;

-- Live rows (safety net; migration 8857 already moved them, none are expected).
UPDATE public.users SET ui_brand = 'sapphire', updated_at = now() WHERE ui_brand = 'aljeel';

UPDATE public.settings SET value = jsonb_set(value, '{default_brand}', '"sapphire"'::jsonb), updated_at = now()
 WHERE key = 'ui.identity' AND value ->> 'default_brand' = 'aljeel';

-- Value list.
ALTER TABLE public.users DROP CONSTRAINT users_ui_brand_check;
ALTER TABLE public.users ADD CONSTRAINT users_ui_brand_check
  CHECK (ui_brand IS NULL OR ui_brand IN ('current', 'sapphire', 'executive', 'field', 'obsidian', 'sahara', 'primer'));

-- ui_brands().
CREATE OR REPLACE FUNCTION public.ui_brands() RETURNS text[]
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT ARRAY['current', 'sapphire', 'executive', 'field', 'obsidian', 'sahara', 'primer']::text[]
$$;

-- Column comment.
COMMENT ON COLUMN public.users.ui_brand IS '0130/0164: the UI design the user chose (current, sapphire, executive, field, obsidian, sahara, primer); null = follow the organization default (setting ui.identity). Written only by idm_update_own_profile.';

-- Self-check.
DO $$
DECLARE
  n int;
  cdef text;
BEGIN
  SELECT count(*) INTO n FROM public.users WHERE ui_brand = 'aljeel';
  IF n > 0 THEN RAISE EXCEPTION '9980: % users rows still carry the old design value', n; END IF;
  SELECT count(*) INTO n FROM public.settings WHERE key = 'ui.identity' AND value ->> 'default_brand' = 'aljeel';
  IF n > 0 THEN RAISE EXCEPTION '9980: the ui.identity setting still carries the old design value'; END IF;
  IF NOT ('sapphire' = ANY (public.ui_brands())) THEN RAISE EXCEPTION '9980: ui_brands() does not list sapphire'; END IF;
  IF NOT ('primer' = ANY (public.ui_brands())) THEN RAISE EXCEPTION '9980: ui_brands() does not list primer'; END IF;
  IF ('aljeel' = ANY (public.ui_brands())) THEN RAISE EXCEPTION '9980: ui_brands() still lists the old design value'; END IF;
  SELECT pg_get_constraintdef(oid) INTO cdef FROM pg_constraint
   WHERE conname = 'users_ui_brand_check' AND conrelid = 'public.users'::regclass;
  IF cdef IS NULL THEN RAISE EXCEPTION '9980: users_ui_brand_check is missing'; END IF;
  IF position('aljeel' in cdef) > 0 THEN RAISE EXCEPTION '9980: users_ui_brand_check still lists the old design value'; END IF;
  IF position('sapphire' in cdef) = 0 THEN RAISE EXCEPTION '9980: users_ui_brand_check does not list sapphire'; END IF;
END $$;
