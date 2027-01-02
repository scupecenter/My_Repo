-- 202701021655_library_menu: the Library menu lists Document templates and the Photo gallery (unification decision 6, 2026-11-29).
-- Mirror: db/sql/202701021655_library_menu.sql (kept byte-identical).
-- Display only: two menu keys under the Library heading. The pages and their rights are unchanged: the gallery follows the Documents view right (like the
-- Forms and Archive entries), Document templates shows while the Templates tab of the Library does (can_configure).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in) VALUES
  ('library.templates', 'library', 102, '0981'),
  ('library.media', 'library', 103, '0981')
ON CONFLICT (key) DO NOTHING;
