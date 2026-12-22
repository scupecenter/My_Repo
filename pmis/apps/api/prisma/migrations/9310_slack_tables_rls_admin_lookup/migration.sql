-- 9310_slack_tables_rls_admin_lookup (review point(s) of PR #3148): row-level security on the tables of 4268_slack_app.
-- Mirror: db/sql/9310_slack_tables_rls_admin_lookup.sql (kept byte-identical to prisma/migrations/9310_slack_tables_rls_admin_lookup/migration.sql).
-- Depends on 4268_slack_app (the tables). slack_workspaces, slack_user_links, slack_created_records are closed to the application role (REVOKE ALL, repeated below and in app_grants.sql, which re-runs the blanket grant on every deploy) and
-- reached only through SECURITY DEFINER functions owned by pmis_definer (BYPASSRLS), so row security is ENABLED and FORCED with no policy: a table with RLS and no policy is closed to every other role.
-- No grant is widened, no table is added, no permission key changes. Applied migrations are not edited. Idempotent: a second run changes nothing.

ALTER TABLE slack_workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE slack_workspaces FORCE ROW LEVEL SECURITY;
ALTER TABLE slack_user_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE slack_user_links FORCE ROW LEVEL SECURITY;
ALTER TABLE slack_created_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE slack_created_records FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app','pmis_app')) THEN
    EXECUTE format('REVOKE ALL ON public.slack_workspaces, public.slack_user_links, public.slack_created_records FROM %s',
      (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app','pmis_app')));
  END IF;
END $$;

-- P-L27: the verify, rotate and revoke paths read the encrypted workspace secrets through slack_workspace_lookup_by_id(), which had no administrator test of its own (the API
-- checked it, the database did not). It now requires the settings administrator in the function itself, like slack_workspace_verify and slack_workspace_clear_tokens.
-- The event handler keeps using slack_workspace_lookup(team_id), which authenticates the request by its signature, not by a session.
CREATE OR REPLACE FUNCTION slack_workspace_lookup_by_id(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE w public.slack_workspaces%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT * INTO w FROM public.slack_workspaces WHERE id = p_id;
  IF w.id IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id', w.id, 'team_id', w.team_id, 'team_name', w.team_name, 'bot_token_enc', w.bot_token_enc,
    'signing_secret_enc', w.signing_secret_enc, 'default_register_key', w.default_register_key,
    'title_column', w.title_column, 'body_column', w.body_column, 'enabled', w.enabled, 'created_by', w.created_by,
    'token_verified_at', w.token_verified_at, 'token_hint', w.token_hint);
END $$;
ALTER FUNCTION slack_workspace_lookup_by_id(uuid) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION slack_workspace_lookup_by_id(uuid) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT EXECUTE ON FUNCTION public.slack_workspace_lookup_by_id(uuid) TO pmis_app; END IF;
END $$;
