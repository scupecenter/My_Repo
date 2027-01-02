-- 202701021711_force_rls_six_tables (P-25, sub-item of L11): FORCE row-level security on the six tables that have ENABLE
-- without FORCE.
--
-- WHY. The bulk FORCE passes (0003, 0009) ran before these tables existed, so each of them was created later with
-- ENABLE only: access_requests (0873), dashboard_share_links (0561, RLS 1120), entity_aliases (0930),
-- intake_staged (1629), register_header_aliases (1621) and site_weather (2770). ENABLE without FORCE leaves the
-- table owner outside row security; FORCE closes that hole, which is what the FORCE checker (#3380, migration 9101)
-- requires of every table.
--
-- WHY THIS CHANGES NOTHING A PERSON CAN DO. FORCE only affects the table owner. Every role that touches these
-- tables is already covered by a policy or bypasses row security outright:
--   - sham_definer is BYPASSRLS (0003) and every door is a SECURITY DEFINER function owned by it, so the doors
--     read and write exactly as before.
--   - pmis_reset_owner is BYPASSRLS (0146) and keeps its reset rights.
--   - sham_app is not the owner, so its behaviour is unchanged: it still reads dashboard_share_links only by its
--     exact token (rls_token_read), entity_aliases and register_header_aliases through the public rls_select
--     policy, and nothing at all from access_requests, intake_staged or site_weather (no policy for it there).
--   - access_requests has no policy at all, deliberately (0873): only the three definer doors touch it.
-- No policy, grant, role, function or default changes. Additive, SAFE TO REPEAT.
--
-- Mirror: db/sql/202701021711_force_rls_six_tables.sql (kept byte-identical).

ALTER TABLE access_requests FORCE ROW LEVEL SECURITY;
ALTER TABLE dashboard_share_links FORCE ROW LEVEL SECURITY;
ALTER TABLE entity_aliases FORCE ROW LEVEL SECURITY;
ALTER TABLE intake_staged FORCE ROW LEVEL SECURITY;
ALTER TABLE register_header_aliases FORCE ROW LEVEL SECURITY;
ALTER TABLE site_weather FORCE ROW LEVEL SECURITY;
