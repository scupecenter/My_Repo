-- 12706_pmo_command_center_nav: register the PMO Command Center screen in the
-- nav catalogue so a saved layout is never refused for this real screen.
-- The screen itself is a read-only operations view over existing read models
-- (portfolio-insight, pmo-predictive, steering-committee, automation-tower);
-- no table, register or engine is added here.
INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('pmo_command_center', 'registers', (SELECT COALESCE(MAX(ord), 0) + 1 FROM nav_item_catalogue WHERE default_group = 'registers'), '12706')
ON CONFLICT (key) DO NOTHING;
