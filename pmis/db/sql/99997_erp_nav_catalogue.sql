-- 99997: the ERP integration operations screen is a standalone side-menu entry in the Data group.
-- Register it in the catalogue so a saved navigation layout holding the key validates; catalogue only,
-- no function, table or policy, so the 9997 policy sweep and 9998 definer patch stay final.
INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('integration', 'data', 95, '99997')
ON CONFLICT (key) DO NOTHING;
