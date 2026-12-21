-- 11010: Report Center, admin-addable report catalogue (contract 0.15.11010). Additive: one door table and three functions.
-- Mirror: db/sql/11010_report_catalogue_admin.sql (kept byte-identical).
--
-- The built-in ready reports stay in code; an admin can now add catalogue entries over the same
-- report_key door: a key, the register it reads (through the register screen's own read path and
-- grants, never a private query), its group, bilingual titles, grouping and default view.
-- Entries are OFF by default (enabled = false): nothing appears until an admin enables it.
-- Removing hides the entry (removed_at), the row stays. Door table: RLS on, functions only.
-- Data reset: KEEP.

CREATE TABLE IF NOT EXISTS report_catalogue_entries (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_key   text NOT NULL UNIQUE CHECK (report_key ~ '^[a-z][a-z0-9_]{1,59}$'),
  register_key text NOT NULL CHECK (char_length(register_key) BETWEEN 1 AND 60),
  group_key    text NOT NULL CHECK (group_key IN ('projects','procurement','quality','risk','warehouse','finance','equipment')),
  title_en     text NOT NULL CHECK (char_length(btrim(title_en)) BETWEEN 1 AND 120),
  title_ar     text NOT NULL DEFAULT '' CHECK (char_length(title_ar) <= 120),
  group_by     text NOT NULL DEFAULT 'state' CHECK (group_by IN ('state','region','record_type','site_code')),
  default_view text NOT NULL DEFAULT 'table' CHECK (default_view IN ('table','grouped','chart','cards')),
  enabled      boolean NOT NULL DEFAULT false,
  sort_order   integer NOT NULL DEFAULT 100 CHECK (sort_order BETWEEN 0 AND 10000),
  -- The real definition version a run pins to; every admin save is a new version.
  version      integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at   timestamptz(6) NOT NULL DEFAULT now(),
  updated_at   timestamptz(6) NOT NULL DEFAULT now(),
  removed_at   timestamptz(6)
);
COMMENT ON TABLE report_catalogue_entries IS 'Report Center admin catalogue (contract 0.15.11010): admin-added ready reports over the same report_key, off by default. Door table; hidden, never deleted.';
ALTER TABLE report_catalogue_entries ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'report_catalogue_entries' AND policyname = 'report_catalogue_entries_door') THEN
    CREATE POLICY report_catalogue_entries_door ON report_catalogue_entries FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION report_catalogue_entry_json(e public.report_catalogue_entries) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', e.id, 'key', e.report_key, 'register', e.register_key, 'group', e.group_key,
    'title_en', e.title_en, 'title_ar', e.title_ar, 'group_by', e.group_by, 'default_view', e.default_view,
    'enabled', e.enabled, 'sort_order', e.sort_order, 'version', e.version, 'updated_at', e.updated_at)
$$;

CREATE OR REPLACE FUNCTION report_catalogue_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(public.report_catalogue_entry_json(e) ORDER BY e.sort_order, e.report_key)
    FROM public.report_catalogue_entries e WHERE e.removed_at IS NULL), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION admin_save_report_catalogue_entry(p_item jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rec public.report_catalogue_entries%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  IF char_length(btrim(coalesce(p_reason, ''))) < 3 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'invalid', 'A reason of at least 3 characters.')));
  END IF;
  INSERT INTO public.report_catalogue_entries (report_key, register_key, group_key, title_en, title_ar, group_by, default_view, enabled, sort_order)
  VALUES (p_item ->> 'key', p_item ->> 'register', p_item ->> 'group', btrim(p_item ->> 'title_en'), coalesce(p_item ->> 'title_ar', ''),
          coalesce(p_item ->> 'group_by', 'state'), coalesce(p_item ->> 'default_view', 'table'),
          coalesce((p_item ->> 'enabled')::boolean, false), coalesce((p_item ->> 'sort_order')::integer, 100))
  ON CONFLICT (report_key) DO UPDATE SET register_key = EXCLUDED.register_key, group_key = EXCLUDED.group_key,
    title_en = EXCLUDED.title_en, title_ar = EXCLUDED.title_ar, group_by = EXCLUDED.group_by,
    default_view = EXCLUDED.default_view, enabled = EXCLUDED.enabled, sort_order = EXCLUDED.sort_order,
    version = report_catalogue_entries.version + 1,
    removed_at = NULL, updated_at = now()
  RETURNING * INTO rec;
  PERFORM public.log_audit_write('report_catalogue_save', 'report_catalogue', rec.report_key, NULL,
    jsonb_build_object('register', rec.register_key, 'enabled', rec.enabled), p_reason);
  RETURN public.report_catalogue_entry_json(rec);
END $$;

CREATE OR REPLACE FUNCTION admin_remove_report_catalogue_entry(p_key text, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  UPDATE public.report_catalogue_entries SET removed_at = now(), enabled = false, updated_at = now()
  WHERE report_key = p_key AND removed_at IS NULL;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.log_audit_write('report_catalogue_remove', 'report_catalogue', p_key, NULL, NULL, p_reason);
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''report_catalogue_entries''' IN def) = 0 THEN
    IF position('''access_requests''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the access_requests anchor was not found'; END IF;
    def := replace(def, '''access_requests''', '''access_requests'', ''report_catalogue_entries''');
    EXECUTE def;
  END IF;
END $$;

ALTER TABLE public.report_catalogue_entries OWNER TO pmis_definer;
REVOKE ALL ON public.report_catalogue_entries FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON public.report_catalogue_entries TO pmis_definer;
GRANT SELECT, UPDATE ON public.report_catalogue_entries TO pmis_reset_owner;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['report_catalogue_entry_json(public.report_catalogue_entries)', 'report_catalogue_list()',
    'admin_save_report_catalogue_entry(jsonb, text)', 'admin_remove_report_catalogue_entry(text, text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION report_catalogue_list(), admin_save_report_catalogue_entry(jsonb, text),
      admin_remove_report_catalogue_entry(text, text) TO pmis_app;
  END IF;
END $$;
