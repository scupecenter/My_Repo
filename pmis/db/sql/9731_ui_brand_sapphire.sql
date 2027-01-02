-- 9731: the visible UI design list is current, sapphire, executive, field,
-- obsidian, sahara, primer. The design is a visual setting only: it is
-- independent of the internal code identifier and of the display name
-- (ui.product_name), and it never changes the status colours.
--
-- Stored values move with the list: users.ui_brand and the ui.identity
-- organization default (default_brand) carrying 'sham' become 'sapphire', so
-- every user keeps the same design. The users_ui_brand_check constraint and
-- ui_brands() list the seven designs with sapphire; the write doors
-- (admin_set_ui_identity, idm_update_own_profile) check against ui_brands(),
-- so they accept exactly this list. Numbered 9731 so lexical migration order
-- runs it after 8857, 9667 and 9679, which define the earlier list.
-- Mirror: db/sql/9731_ui_brand_sapphire.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_ui_brand_check;

UPDATE public.users SET ui_brand = 'sapphire', updated_at = now() WHERE ui_brand = 'sham';

UPDATE public.settings SET value = jsonb_set(value, '{default_brand}', '"sapphire"'::jsonb), updated_at = now()
 WHERE key = 'ui.identity' AND value ->> 'default_brand' = 'sham';
UPDATE public.settings SET description = replace(description, 'current|sham|executive|field', 'current|sapphire|executive|field'), updated_at = now()
 WHERE key = 'ui.identity' AND description LIKE '%current|sham|executive|field%';

ALTER TABLE public.users ADD CONSTRAINT users_ui_brand_check
  CHECK (ui_brand IS NULL OR ui_brand IN ('current', 'sapphire', 'executive', 'field', 'obsidian', 'sahara', 'primer'));
COMMENT ON COLUMN public.users.ui_brand IS '0130/0164/9667/9731: the UI design the user chose (current, sapphire, executive, field, obsidian, sahara, primer); null = follow the organization default (setting ui.identity). Written only by idm_update_own_profile.';

CREATE OR REPLACE FUNCTION public.ui_brands() RETURNS text[]
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT ARRAY['current', 'sapphire', 'executive', 'field', 'obsidian', 'sahara', 'primer']::text[]
$$;

DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM public.users WHERE ui_brand = 'sham';
  IF n > 0 THEN RAISE EXCEPTION '9731: users.ui_brand still carries a value outside the design list'; END IF;
  SELECT count(*) INTO n FROM public.settings WHERE key = 'ui.identity' AND value ->> 'default_brand' = 'sham';
  IF n > 0 THEN RAISE EXCEPTION '9731: the ui.identity setting still carries a value outside the design list'; END IF;
  IF NOT ('sapphire' = ANY (public.ui_brands())) THEN RAISE EXCEPTION '9731: ui_brands() does not list sapphire'; END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ui_brand_sapphire_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9731, 'ui_brands', jsonb_build_array('current', 'sapphire', 'executive', 'field', 'obsidian', 'sahara', 'primer')),
        'The visible UI design list carries sapphire; stored user and organization values move with it (migration 9731).');
