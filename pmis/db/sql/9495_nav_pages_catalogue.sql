-- 9495_nav_pages_catalogue: the menu key of Library > Pages (the wiki of SOPs, site rules and method statements; tables and
-- doors are 4250/8066). Registers only the menu entry, in the Library group after Forms and Archive.

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in) VALUES
  ('library.pages', 'library', 102, '9495')
ON CONFLICT (key) DO NOTHING;
