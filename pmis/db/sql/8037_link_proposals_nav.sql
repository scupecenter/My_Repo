-- 8037_link_proposals_nav (Lane B): the link-trigger proposals page (/link-proposals) was reachable only from a notification.
-- It becomes a side-menu screen under Work (key link_proposals, every active user; GET /me/link-proposals returns only the
-- caller's own proposals, so no new grant, role, permission or visibility is created). This migration only adds the menu
-- catalogue key that validates a saved nav layout (0081); labels, route and rights stay in the web/API code.
-- Mirror: db/sql/8037_link_proposals_nav.sql (kept byte-identical).
INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('link_proposals', 'work', 97, '8037')
ON CONFLICT (key) DO NOTHING;
