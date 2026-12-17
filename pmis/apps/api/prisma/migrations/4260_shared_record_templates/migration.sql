-- 4260_shared_record_templates: shared record templates + a default per register (FT-19).
-- Mirror: db/sql/4260_shared_record_templates.sql (kept identical to prisma/migrations/4260_shared_record_templates/migration.sql).
--
-- Personal record templates (0741) gain sharing and a default:
--   1. user_record_templates gains `shared` (visible to everyone, not only the owner) and `is_default` (the template a new record of the
--      register starts from). At most one default per register and record type among the active ones; only a shared template can be the default,
--      and shared names are unique per register so two shared templates never collide in the list.
--   2. record_tpl_list returns the caller's own plus the shared ones, default first; record_tpl_json carries shared, is_default, owner_id and
--      owner_name.
--   3. record_tpl_save gains a shared flag; record_tpl_share flips sharing (the owner only; unsharing clears the default); record_tpl_set_default
--      names the default of a register (a System Admin only).
-- Additive: no permission or grant change beyond the RLS select: a signed-in caller reads a shared row only when they may read the template's
-- register (module 'view' on the register's module in any region, or a System Admin); everyone else sees only their own rows. The data-reset keep
-- list already covers the table (0741).

ALTER TABLE user_record_templates ADD COLUMN shared boolean NOT NULL DEFAULT false;
ALTER TABLE user_record_templates ADD COLUMN is_default boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX user_record_templates_default_uq ON user_record_templates (register_key, coalesce(record_type, '')) WHERE is_active AND is_default;
CREATE UNIQUE INDEX user_record_templates_shared_name_uq ON user_record_templates (register_key, lower(btrim(name))) WHERE is_active AND shared;

DROP POLICY IF EXISTS rls_select ON user_record_templates;
CREATE POLICY rls_select ON user_record_templates FOR SELECT USING (
  app_is_seeding() OR user_id = app_actor()
  OR (shared AND app_actor() IS NOT NULL
      AND (public.wf_actor_regions(public.reg_module(register_key), 'view') IS NULL
           OR cardinality(public.wf_actor_regions(public.reg_module(register_key), 'view')) > 0)));

CREATE OR REPLACE FUNCTION record_tpl_json(t public.user_record_templates) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', t.id, 'register_key', t.register_key, 'name', t.name, 'record_type', t.record_type, 'data', t.payload, 'created_at', to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'shared', t.shared, 'is_default', t.is_default, 'owner_id', t.user_id, 'owner_name', (SELECT u.display_name FROM public.users u WHERE u.id = t.user_id))
$$;

CREATE OR REPLACE FUNCTION record_tpl_list(p_register text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor();
BEGIN
  RETURN coalesce((SELECT jsonb_agg(public.record_tpl_json(t) ORDER BY t.is_default DESC, t.shared DESC, lower(t.name)) FROM public.user_record_templates t WHERE t.is_active AND t.register_key = p_register AND (t.user_id = a OR (t.shared AND (public.wf_actor_regions(public.reg_module(t.register_key), 'view') IS NULL OR cardinality(public.wf_actor_regions(public.reg_module(t.register_key), 'view')) > 0)))), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION record_tpl_save(p_register text, p_name text, p_type text, p_data jsonb, p_shared boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); n text := btrim(coalesce(p_name, '')); t public.user_record_templates%ROWTYPE; share boolean := coalesce(p_shared, false);
BEGIN
  IF p_register IS NULL OR p_register !~ '^[a-z][a-z0-9_-]{0,80}$' THEN PERFORM public.sv_fail('validation_failed', 'Give the register.'); END IF;
  IF n = '' OR char_length(n) > 60 THEN PERFORM public.sv_fail('validation_failed', 'A template name has 1 to 60 characters.'); END IF;
  IF p_data IS NULL OR jsonb_typeof(p_data) <> 'object' OR pg_column_size(p_data) > 20480 THEN PERFORM public.sv_fail('validation_failed', 'The values must be an object of at most 20 KB.'); END IF;
  IF (SELECT count(*) FROM public.user_record_templates x WHERE x.user_id = a AND x.is_active AND x.register_key = p_register) >= 30 THEN PERFORM public.sv_fail('validation_failed', 'At most 30 templates per register. Hide one you no longer use.'); END IF;
  IF EXISTS (SELECT 1 FROM public.user_record_templates x WHERE x.user_id = a AND x.is_active AND x.register_key = p_register AND lower(btrim(x.name)) = lower(n)) THEN PERFORM public.sv_fail('duplicate', 'You already have a template with this name.'); END IF;
  IF share AND EXISTS (SELECT 1 FROM public.user_record_templates x WHERE x.is_active AND x.shared AND x.register_key = p_register AND lower(btrim(x.name)) = lower(n)) THEN PERFORM public.sv_fail('duplicate', 'Another shared template already has this name.'); END IF;
  INSERT INTO public.user_record_templates (user_id, register_key, name, record_type, payload, shared) VALUES (a, p_register, n, p_type, p_data, share) RETURNING * INTO t;
  RETURN public.record_tpl_json(t);
END $$;

CREATE OR REPLACE FUNCTION record_tpl_save(p_register text, p_name text, p_type text, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  RETURN public.record_tpl_save(p_register, p_name, p_type, p_data, false);
END $$;

CREATE OR REPLACE FUNCTION record_tpl_share(p_id uuid, p_shared boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); t public.user_record_templates%ROWTYPE; share boolean := coalesce(p_shared, false);
BEGIN
  SELECT * INTO t FROM public.user_record_templates x WHERE x.id = p_id AND x.user_id = a AND x.is_active FOR UPDATE;
  IF t.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The template does not exist.'); END IF;
  IF share AND EXISTS (SELECT 1 FROM public.user_record_templates x WHERE x.is_active AND x.shared AND x.register_key = t.register_key AND lower(btrim(x.name)) = lower(btrim(t.name)) AND x.id <> t.id) THEN PERFORM public.sv_fail('duplicate', 'Another shared template already has this name.'); END IF;
  UPDATE public.user_record_templates x SET shared = share, is_default = CASE WHEN share THEN x.is_default ELSE false END WHERE x.id = t.id RETURNING * INTO t;
  RETURN public.record_tpl_json(t);
END $$;

CREATE OR REPLACE FUNCTION record_tpl_set_default(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t public.user_record_templates%ROWTYPE;
BEGIN
  IF NOT public.app_ctx_is_admin() THEN RAISE EXCEPTION 'only a System Admin names the default template of a register' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO t FROM public.user_record_templates x WHERE x.id = p_id AND x.is_active FOR UPDATE;
  IF t.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The template does not exist.'); END IF;
  IF NOT t.shared THEN PERFORM public.sv_fail('validation_failed', 'Only a shared template can be the default of its register.'); END IF;
  UPDATE public.user_record_templates x SET is_default = false WHERE x.is_active AND x.register_key = t.register_key AND coalesce(x.record_type, '') = coalesce(t.record_type, '') AND x.id <> t.id;
  UPDATE public.user_record_templates x SET is_default = true WHERE x.id = t.id RETURNING * INTO t;
  RETURN public.record_tpl_json(t);
END $$;

-- Ownership and grants (0166 pattern)
DO $$
BEGIN
  ALTER FUNCTION record_tpl_json(public.user_record_templates) OWNER TO pmis_definer;
  ALTER FUNCTION record_tpl_list(text) OWNER TO pmis_definer;
  ALTER FUNCTION record_tpl_save(text, text, text, jsonb) OWNER TO pmis_definer;
  ALTER FUNCTION record_tpl_save(text, text, text, jsonb, boolean) OWNER TO pmis_definer;
  ALTER FUNCTION record_tpl_share(uuid, boolean) OWNER TO pmis_definer;
  ALTER FUNCTION record_tpl_set_default(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION record_tpl_archive(uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION record_tpl_json(public.user_record_templates), record_tpl_list(text), record_tpl_save(text, text, text, jsonb), record_tpl_save(text, text, text, jsonb, boolean), record_tpl_share(uuid, boolean), record_tpl_set_default(uuid), record_tpl_archive(uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION record_tpl_json(public.user_record_templates), record_tpl_list(text), record_tpl_save(text, text, text, jsonb), record_tpl_save(text, text, text, jsonb, boolean), record_tpl_share(uuid, boolean), record_tpl_set_default(uuid), record_tpl_archive(uuid) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION record_tpl_list(text), record_tpl_save(text, text, text, jsonb), record_tpl_save(text, text, text, jsonb, boolean), record_tpl_share(uuid, boolean), record_tpl_set_default(uuid), record_tpl_archive(uuid) TO pmis_app;
  END IF;
END $$;
