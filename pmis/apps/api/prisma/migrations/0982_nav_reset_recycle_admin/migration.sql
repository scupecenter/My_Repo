-- 0982_nav_reset_recycle_admin: Data reset and Recycle bin move from the Data hub heading to Administration (unification decision 5, 2026-11-29).
-- Mirror: db/sql/0982_nav_reset_recycle_admin.sql (kept byte-identical).
-- Display only: the default heading of two menu keys. Who may open them is unchanged (System Admin only; the server still answers 403 to anyone else).
-- A saved personal or project menu layout keeps its own placement; only the default heading changes.
SELECT set_config('app.region_ids', '*', true);

UPDATE nav_item_catalogue SET default_group = 'admin' WHERE key IN ('data_reset', 'recycle_bin') AND default_group <> 'admin';
