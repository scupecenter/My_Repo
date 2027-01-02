-- 9592_ai_read_scopes: one AI read-scope right per kind of data (AI-INT-G). Additive; no table, no new role.
-- Mirror: db/sql/9592_ai_read_scopes.sql (kept identical to prisma/migrations/9592_ai_read_scopes/migration.sql).
--
-- WHAT. The AI may read a kind of data for a person only when ALL of these hold:
--   1. the AI access mode is not `off` (setting ai.config, 1661; off is the default and the kill switch),
--   2. the person holds `ai` view (1661; no role has it by default),
--   3. the person holds the scope right `ai_read.<scope>` view (new; no role has it by default; an admin grants it in the permission grid).
-- Row security and the field masks still decide which rows and fields; this is the gate in front of them, so the AI never sees a kind of data
-- the person was not given for the AI. The scopes: sites, tasks, registers, documents, companies, warehouse, reports, dashboards.
-- ai_read_scopes() lists the scopes the caller may use now; ai_can_read(scope) answers for one (unknown scope = false).
-- Both are plain STABLE functions that run as the caller (no SECURITY DEFINER): they only combine ai_cfg() and
-- app_has_permission(app_actor(), ...), which carry their own gates. The permission check is the assignment one,
-- not app_can(): app_can() counts a right only when held for ALL regions (it guards global configuration), which
-- would lock every region-scoped person out of the AI reader; here a region-scoped assignment counts and row
-- security still decides which rows that person sees.
-- No permission module of the database changes: module keys are free text in permission_grants; the grid lists the new module from the API catalogue.

CREATE OR REPLACE FUNCTION ai_read_scopes() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(s.scope ORDER BY s.scope), '[]'::jsonb)
  FROM unnest(ARRAY['companies', 'dashboards', 'documents', 'registers', 'reports', 'sites', 'tasks', 'warehouse']) AS s(scope)
  WHERE (public.ai_cfg() ->> 'access') <> 'off'
    AND public.app_has_permission(public.app_actor(), 'ai', 'view')
    AND (public.app_has_permission(public.app_actor(), 'ai_read.' || s.scope, 'view')
         OR public.app_has_permission(public.app_actor(), 'ai_read', 'view'));
$$;

CREATE OR REPLACE FUNCTION ai_can_read(p_scope text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(public.ai_read_scopes() ? p_scope, false);
$$;

REVOKE ALL ON FUNCTION ai_read_scopes(), ai_can_read(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ai_read_scopes(), ai_can_read(text) TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION ai_read_scopes(), ai_can_read(text) TO pmis_app;
  END IF;
END $$;
