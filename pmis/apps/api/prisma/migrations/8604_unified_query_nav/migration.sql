-- FT2-15: the Unified query screen gets its menu entry (My Work). A row of the side menu catalogue only: no table, grant, policy or permission key.
-- Visibility follows the My Work module (web: ANY_OF unified_query -> my_work).
INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('unified_query', 'work', 97, '8604')
ON CONFLICT (key) DO NOTHING;
