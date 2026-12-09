-- 9406_my_records_menu (FT-26 follow-up): the My records page (GET /me/records, route /my-records) gets a side-menu entry.
-- nav_item_catalogue gains the key my_records (a saved menu layout is refused for a key the catalogue does not list). Additive.
-- No table, no permission change, nothing public. The page reads with the caller's own rights as before.
-- Mirror: db/sql/9406_my_records_menu.sql (kept identical to prisma/migrations/9406_my_records_menu/migration.sql).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in) VALUES
  ('my_records', 'work', 1, '9406')
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('my_records_menu_applied', 'workflow', NULL,
        jsonb_build_object('nav_item_catalogue', 'my_records'),
        'The My records page has a side-menu entry (migration 9406, FT-26 follow-up).');
