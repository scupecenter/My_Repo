-- 0924 (FR-5, F5 entity feature layer, step 1: the catalogue). Additive only: no existing table, column, policy, grant or permission rule changes, no data moves,
-- and locks are NOT part of this step (they need their own sign-off).
-- Comments, follows (watches) and personal labels each already work for more than one kind of record, but each keeps its own hard-coded list of kinds and no
-- screen can ask "which features does this kind of record have". entity_features is that one list: one row per feature of one kind (kind from entity_kinds,
-- 0921), the table that stores it, the permission module that governs it, labels EN/AR, active flag, order. Seeded by migration only (code, not user input);
-- labels, active flag and order are edited in Settings > Registers > Entity features (hide, never delete). A new kind that gets a feature is one row.
-- Reuses: entity_kinds, the settings write pattern (If-Match, reason, audit), the data reset plan.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE entity_features (
  code         text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]{1,60}$'),
  kind         text NOT NULL REFERENCES entity_kinds (kind) ON UPDATE CASCADE ON DELETE RESTRICT,
  feature      text NOT NULL CHECK (feature IN ('comments', 'follows', 'labels')),
  name_en      text NOT NULL CHECK (char_length(btrim(name_en)) BETWEEN 2 AND 100),
  name_ar      text,
  store_table  text NOT NULL,
  module_key   text NOT NULL,
  is_active    boolean NOT NULL DEFAULT true,
  sort_order   integer NOT NULL DEFAULT 0,
  version      integer NOT NULL DEFAULT 1,
  updated_at   timestamptz(6) NOT NULL DEFAULT now(),
  updated_by   uuid,
  UNIQUE (kind, feature)
);
COMMENT ON TABLE entity_features IS '0924 (FR-5): which features (comments, follows, labels) each kind of record has and where they are stored. Seeded by migration; labels, active flag and order are edited in Settings > Registers > Entity features through admin_save_entity_feature.';

INSERT INTO entity_features (code, kind, feature, name_en, name_ar, store_table, module_key, sort_order) VALUES
  ('task_comments',            'task',            'comments', 'Task comments',            'تعليقات المهمة',      'comments',         'sites',  10),
  ('register_record_comments', 'register_record', 'comments', 'Register record comments', 'تعليقات سجل',         'comments',         'registers',  20),
  ('site_follows',             'site',            'follows',  'Site follows',             'متابعة الموقع',       'watches',          'sites',  30),
  ('register_record_follows',  'register_record', 'follows',  'Register record follows',  'متابعة سجل',          'watches',          'registers',  40),
  ('site_labels',              'site',            'labels',   'Site labels',              'تصنيفات الموقع',      'user_label_links', 'sites',  50),
  ('register_record_labels',   'register_record', 'labels',   'Register record labels',   'تصنيفات سجل',         'user_label_links', 'registers',  60);

CREATE OR REPLACE FUNCTION entity_features_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('code', s.code, 'kind', s.kind, 'feature', s.feature, 'name_en', s.name_en, 'name_ar', s.name_ar, 'module_key', s.module_key,
    'is_active', s.is_active, 'sort_order', s.sort_order, 'version', s.version) ORDER BY s.sort_order, s.code), '[]'::jsonb)
  FROM public.entity_features s);
END $$;

DO $$
DECLARE f text;
BEGIN
  ALTER TABLE entity_features OWNER TO pmis_definer;
  FOREACH f IN ARRAY ARRAY['entity_features_json()', 'admin_save_entity_feature(text,jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  REVOKE ALL ON entity_features FROM PUBLIC;
  GRANT SELECT ON entity_features TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT ON public.entity_features TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.entity_features_json() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.admin_save_entity_feature(text, jsonb, text, integer) TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN GRANT SELECT, UPDATE ON public.entity_features TO pmis_reset_owner; END IF;
END $$;

-- Data reset coverage: configuration, KEEP (data_reset_plan() is patched in place, never redefined).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''entity_features''' IN def) = 0 THEN
    IF position('''list_catalogues'', ''list_values''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the list_catalogues entry was not found'; END IF;
    def := replace(def, '''list_catalogues'', ''list_values''', '''list_catalogues'', ''list_values'', ''entity_features''');
  END IF;
  EXECUTE def;
END $$;
CREATE INDEX entity_features_kind_idx ON entity_features (kind);
