-- 1120: row-level security on dashboard_share_links (0561). Owner decision 2026-11-30 (Ahmed, WhatsApp 07:24).
--
-- WHY. The table holds the token of every share link, and pmis_app had a plain SELECT on it with no row-level
-- security, so any query the app role could run read every token. A link grants nothing by itself (opening it needs a
-- session and shows the opener their own data), but the token should not be readable in bulk.
--
-- WHAT THIS CHANGES. Nothing a person can do changes.
--   1. Row-level security is enabled. pmis_app may read a row only by its exact token: the policy compares the token
--      column with the setting app.dashboard_share_token, which the app sets to the token it was given. With the
--      setting empty (the default) pmis_app sees no row at all.
--   2. The three doors (create, revoke, resolve) are SECURITY DEFINER and are not affected: they run as the owner of the
--      function and keep reading and writing the table as before. pmis_definer gets a policy too, like the other
--      tables closed by grants (0930), and pmis_reset_owner is BYPASSRLS.
--   3. The caller's own list (GET /dashboard/share-links) was a direct SELECT by the API. It moves into a definer door,
--      dashboard_share_list(), with the same query, the same scope (own links, all for a System Admin) and the same
--      columns (the token is not one of them). The answer is identical.
-- Not touched: the grants, the data reset plan (the table stays KEEP, docs/ops/data-reset.md), the share lock, any
-- permission rule.
-- Mirror: db/sql/1119_dashboard_share_links_rls.sql (kept identical to prisma/migrations/1120_dashboard_share_links_rls/migration.sql).

ALTER TABLE dashboard_share_links ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_token_read ON dashboard_share_links;
CREATE POLICY rls_token_read ON dashboard_share_links FOR SELECT TO pmis_app
  USING (token = nullif(current_setting('app.dashboard_share_token', true), ''));

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    DROP POLICY IF EXISTS rls_definer ON dashboard_share_links;
    CREATE POLICY rls_definer ON dashboard_share_links FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

-- The caller's links; a System Admin sees every link. Same query as the API ran directly before (the token is not returned).
CREATE OR REPLACE FUNCTION dashboard_share_list() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC), '[]'::jsonb)
    FROM (SELECT s.id, s.label, s.params, s.created_at, s.expires_at, s.revoked_at, s.open_count, s.last_opened_at,
                 u.display_name AS created_by_name,
                 (s.created_by = public.app_actor()) AS mine
            FROM public.dashboard_share_links s JOIN public.users u ON u.id = s.created_by
           WHERE s.created_by = public.app_actor() OR public.app_actor_is_system_admin()
           ORDER BY s.created_at DESC LIMIT 200) q
$$;
REVOKE ALL ON FUNCTION dashboard_share_list() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dashboard_share_list() TO pmis_app;
