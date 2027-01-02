-- 9667: one more UI design, `primer` (owner decision 2026-12-13, contract 0.15.9667). Numbered 9667 so lexical
-- migration order runs it after 0163/0240, which redefine ui_brands() with the six older designs; every older
-- profile (current, sham, executive, field, obsidian, sahara) stays, with primer added above them.
-- Visual only: the web tokens of the design (styles/tokens.css) never touch the status colours. The six existing designs, the light/dark theme and
-- the storage (users.ui_brand, setting ui.identity) are unchanged; this only widens the list of allowed names.
--   * users_ui_brand_check now allows the seven names. Every existing value stays valid, so no row changes.
--   * ui_brands() (the list the helpers and the write doors check against) returns the seven. CREATE OR REPLACE keeps its owner and grants.
-- No new table, no grant, no role or default change. The organization default stays what it is today.
-- Mirror: db/sql/9667_ui_brand_primer.sql (kept identical to this file).
ALTER TABLE users DROP CONSTRAINT users_ui_brand_check;
ALTER TABLE users ADD CONSTRAINT users_ui_brand_check
  CHECK (ui_brand IS NULL OR ui_brand IN ('current', 'sham', 'executive', 'field', 'obsidian', 'sahara', 'primer'));
COMMENT ON COLUMN users.ui_brand IS '0130/0164/9667: the UI design the user chose (current, sham, executive, field, obsidian, sahara, primer); null = follow the organization default (setting ui.identity). Written only by idm_update_own_profile.';

CREATE OR REPLACE FUNCTION ui_brands() RETURNS text[]
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT ARRAY['current', 'sham', 'executive', 'field', 'obsidian', 'sahara', 'primer']::text[]
$$;
