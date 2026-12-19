-- 9982: the UI design foundation and profile move from primer to carbon
-- (IBM Carbon, owner decision 2026-12-18). The visible design list is
-- current, sapphire, executive, field, obsidian, sahara, carbon.
-- Stored values move with the list: users.ui_brand and the ui.identity
-- organization default (default_brand) carrying 'primer' become 'carbon',
-- so every user keeps the same design choice under its Carbon name; the
-- web and API clients also read a stored primer value as carbon.
-- The users_ui_brand_check constraint and ui_brands() list the seven
-- designs with carbon; the write doors check against ui_brands().
-- Numbered 9982 so lexical migration order runs it after 9731 and 9980.
-- No table, grant, role, status colour or feature change.
-- Mirror: db/sql/9982_ui_brand_carbon.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

-- Migration role (same guard as 9980; Strix 2026-12-18 hardening, no behaviour change
-- for the migration role).
DO $$
BEGIN
  IF NOT public.app_is_seeding() THEN
    RAISE EXCEPTION '9982: run as the migration role (member of pmis_migrator): the users backstop and the settings guard refuse any other writer';
  END IF;
END $$;

ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_ui_brand_check;

UPDATE public.users SET ui_brand = 'carbon', updated_at = now() WHERE ui_brand = 'primer';

UPDATE public.settings SET value = jsonb_set(value, '{default_brand}', '"carbon"'::jsonb), updated_at = now()
 WHERE key = 'ui.identity' AND value ->> 'default_brand' = 'primer';
UPDATE public.settings SET description = replace(description, 'sahara|primer', 'sahara|carbon'), updated_at = now()
 WHERE key = 'ui.identity' AND description LIKE '%sahara|primer%';

ALTER TABLE public.users ADD CONSTRAINT users_ui_brand_check
  CHECK (ui_brand IS NULL OR ui_brand IN ('current', 'sapphire', 'executive', 'field', 'obsidian', 'sahara', 'carbon'));
COMMENT ON COLUMN public.users.ui_brand IS '0130/0164/9667/9731/9982: the UI design the user chose (current, sapphire, executive, field, obsidian, sahara, carbon); null = follow the organization default (setting ui.identity). Written only by idm_update_own_profile.';

CREATE OR REPLACE FUNCTION public.ui_brands() RETURNS text[]
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT ARRAY['current', 'sapphire', 'executive', 'field', 'obsidian', 'sahara', 'carbon']::text[]
$$;

DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM public.users WHERE ui_brand = 'primer';
  IF n > 0 THEN RAISE EXCEPTION '9982: users.ui_brand still carries primer'; END IF;
  SELECT count(*) INTO n FROM public.settings WHERE key = 'ui.identity' AND value ->> 'default_brand' = 'primer';
  IF n > 0 THEN RAISE EXCEPTION '9982: the ui.identity setting still carries primer'; END IF;
  IF NOT ('carbon' = ANY (public.ui_brands())) THEN RAISE EXCEPTION '9982: ui_brands() does not list carbon'; END IF;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ui_brand_carbon_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9982, 'ui_brands', jsonb_build_array('current', 'sapphire', 'executive', 'field', 'obsidian', 'sahara', 'carbon')),
        'The UI design foundation is Carbon; stored user and organization primer values move to carbon (migration 9982).');
