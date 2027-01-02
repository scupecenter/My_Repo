-- 0921 (FR-1, F1 entity registry): one catalogue of the kinds of record that other records point at (site, company, task, snag, document,
-- warehouse item, issue, register record, user). Today each polymorphic table keeps its own CHECK list of kinds and every screen its own switch;
-- this adds the single place that says, per kind, which table and id column it is, how it is labelled and where it opens.
-- Additive only: no existing column, policy, grant or permission rule changes.
--   1. entity_kinds: kind, labels EN/AR, the table and id column, label / state / site / region expressions (alias t), the permission module that
--      governs reading it, the href template ({id}, {site_id}), whether the related-records panel supports it, active flag, sort order, version.
--      Written only by migration and by admin_save_entity_kind (labels, active, order; reason, If-Match, audited). Hide, never delete.
--   2. entity_ref(kind, id): the label, state, site, region and href of one record, as the CALLER (security invoker): row-level security of the table
--      still applies, and callers must still check the module and region (this function is not an access check).
--   3. watches.entity_type and user_label_links.kind: the fixed CHECK list becomes a foreign key to entity_kinds. Same two values accepted today.
-- The expressions are seeded here by migration only (the application role cannot write the table), so they are code, not user input.

CREATE TABLE entity_kinds (
  kind          text PRIMARY KEY CHECK (kind ~ '^[a-z][a-z0-9_]{1,40}$'),
  name_en       text NOT NULL CHECK (char_length(btrim(name_en)) BETWEEN 2 AND 100),
  name_ar       text,
  source_table  text NOT NULL,
  id_column     text NOT NULL DEFAULT 'id',
  where_extra   text,
  label_expr    text NOT NULL,
  state_expr    text,
  site_expr     text,
  region_expr   text,
  module_key    text NOT NULL,
  href_template text,
  has_related   boolean NOT NULL DEFAULT false,
  is_active     boolean NOT NULL DEFAULT true,
  sort_order    integer NOT NULL DEFAULT 0,
  version       integer NOT NULL DEFAULT 1,
  updated_at    timestamptz(6) NOT NULL DEFAULT now(),
  updated_by    uuid
);
COMMENT ON TABLE entity_kinds IS '0921 (FR-1): the kinds of record that links, watches, labels and the related panel point at. Seeded by migration; labels, active flag and order are edited in Settings > System > Entity kinds through admin_save_entity_kind.';
-- Review audit batch 6: row-level security on, like every other table (tools/check-rls.mjs). entity_kinds is a global catalogue with no site data:
-- the app role reads it (the related-record readers run as the caller), nothing else changes. The writes run as pmis_definer, whose BYPASSRLS attribute (not ownership) exempts them from the policies
-- (admin_save_entity_kind, 5111); the data reset (app_is_seeding()) may write it. No grant is added.
ALTER TABLE entity_kinds ENABLE ROW LEVEL SECURITY;
ALTER TABLE entity_kinds FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON entity_kinds FOR SELECT USING (true);
CREATE POLICY rls_seed_write ON entity_kinds FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

-- (admin_save_entity_kind, 5111); the data reset (app_is_seeding()) may write it. SELECT is granted to the app roles below; writes stay revoked.


INSERT INTO entity_kinds (kind, name_en, name_ar, source_table, id_column, where_extra, label_expr, state_expr, site_expr, region_expr, module_key, href_template, has_related, sort_order) VALUES
  ('site',           'Site',             'موقع',            'sites',            'id',        NULL,                't.site_code || '' '' || t.name', NULL,                't.id::text', 't.region_id', 'sites',       '/sites/{id}', true, 10),
  ('company',        'Company',          'شركة',            'external_parties', 'id',        NULL,                't.name',                         NULL,                'NULL::text', 'NULL::int',   'contractors', '/companies/{id}', true, 20),
  ('task',           'Task',             'مهمة',            'task_instances',   'id',        NULL,                '(SELECT d.code || '' '' || d.name_en FROM task_definitions d WHERE d.id = t.task_def_id)', 't.state::text', 't.site_id::text', 't.region_id', 'sites', '/sites/{site_id}?task={id}', true, 30),
  ('snag',           'Snag',             'ملاحظة جودة',     'snags',            'id',        NULL,                'coalesce(t.title, t.id::text)',  't.status::text',    't.site_id::text', 't.region_id', 'quality',     '/sites/{site_id}?snag={id}', true, 40),
  ('document',       'Document',         'مستند',           'document_slots',   'id',        NULL,                '(SELECT dt.name_en FROM document_types dt WHERE dt.id = t.doc_type_id)', 't.status::text', 't.site_id::text', 't.region_id', 'sites', '/sites/{site_id}?doc={id}', true, 50),
  ('warehouse_item', 'Warehouse item',   'صنف مخزن',        'warehouse_items',  'id',        NULL,                't.item_code || '' '' || t.name', NULL,                'NULL::text', 'NULL::int',   'warehouse',   '/warehouse?item={id}', true, 60),
  ('issue',          'Issue',              'مشكلة',            'register_records', 'entity_id', 't.is_current AND t.register_key = ''issues''', 'coalesce(nullif(t.data ->> ''pending_issue'', ''''), nullif(t.data ->> ''record_code'', ''''), t.entity_id::text)', 't.state', 't.site_id::text', 't.region_id', 'registers', '/registers/issues?record={id}', false, 65),
  ('register_record','Register record',  'سجل في سجل',      'register_records', 'entity_id', 't.is_current',      'coalesce(nullif(t.data ->> ''record_code'', ''''), nullif(t.data ->> ''title'', ''''), t.entity_id::text)', 't.state', 't.site_id::text', 't.region_id', 'registers', '/registers/{register_key}?record={id}', false, 70),
  ('user',           'Person',           'شخص',             'users',            'id',        NULL,                't.display_name',                 NULL,                'NULL::text', 'NULL::int',   'staff',       NULL, false, 80);

REVOKE ALL ON entity_kinds FROM PUBLIC;
GRANT SELECT ON entity_kinds TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN REVOKE ALL ON public.entity_kinds FROM sham_app; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN REVOKE ALL ON public.entity_kinds FROM pmis_app; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.entity_kinds FROM sham_app, pmis_app;
    GRANT SELECT ON public.entity_kinds TO sham_app;
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.entity_kinds FROM sham_app;
    GRANT SELECT ON entity_kinds TO sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT ON public.entity_kinds TO pmis_app;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN GRANT SELECT, UPDATE ON public.entity_kinds TO pmis_reset_owner; END IF;
END $$;

-- 2. The resolver: one record, as the caller. NULL fields when the kind is unknown or inactive or the row is not visible.
CREATE OR REPLACE FUNCTION entity_ref(p_kind text, p_id uuid) RETURNS TABLE (kind text, id uuid, label text, state text, site_id uuid, region_id integer, href text)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE k public.entity_kinds%ROWTYPE; r record; sql text;
BEGIN
  SELECT * INTO k FROM public.entity_kinds e WHERE e.kind = p_kind AND e.is_active;
  IF NOT FOUND THEN RETURN; END IF;
  sql := format('SELECT (%s)::text AS label, (%s)::text AS state, (%s)::text AS site_id, (%s)::int AS region_id FROM public.%I t WHERE t.%I = $1%s LIMIT 1',
    k.label_expr, coalesce(k.state_expr, 'NULL::text'), coalesce(k.site_expr, 'NULL::text'), coalesce(k.region_expr, 'NULL::int'),
    k.source_table, k.id_column, coalesce(' AND ' || k.where_extra, ''));
  EXECUTE sql INTO r USING p_id;
  -- EXECUTE does not set FOUND: a caller-visible miss leaves r NULL, so test the record itself.
  IF r IS NULL THEN RETURN; END IF;
  kind := k.kind; id := p_id; label := r.label; state := r.state; site_id := r.site_id::uuid; region_id := r.region_id;
  href := CASE WHEN k.href_template IS NULL THEN NULL ELSE replace(replace(k.href_template, '{id}', p_id::text), '{site_id}', coalesce(r.site_id, '')) END;
  RETURN NEXT;
END $$;

-- Settings write: name, Arabic name, active flag and order of a kind. The table, expressions and module are code, never edited here.
CREATE OR REPLACE FUNCTION entity_kinds_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', e.kind, 'name_en', e.name_en, 'name_ar', e.name_ar, 'module_key', e.module_key, 'has_related', e.has_related,
    'is_active', e.is_active, 'sort_order', e.sort_order, 'version', e.version, 'href_template', e.href_template) ORDER BY e.sort_order, e.kind), '[]'::jsonb)
  FROM public.entity_kinds e);
END $$;

CREATE OR REPLACE FUNCTION admin_save_entity_kind(p_kind text, p_patch jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.entity_kinds%ROWTYPE; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; k text; n_en text; n_ar text; act boolean; srt int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.entity_kinds WHERE kind = p_kind FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Unknown entity kind.')); END IF;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF jsonb_typeof(p_patch) <> 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.'))); END IF;
  FOR k IN SELECT jsonb_object_keys(p_patch) LOOP
    IF NOT (k = ANY (ARRAY['name_en', 'name_ar', 'is_active', 'sort_order'])) THEN errs := errs || public.reg_err_item('/' || k, 'unknown_field', 'name_en, name_ar, is_active or sort_order.'); END IF;
  END LOOP;
  n_en := coalesce(p_patch ->> 'name_en', cur.name_en);
  n_ar := CASE WHEN p_patch ? 'name_ar' THEN nullif(btrim(p_patch ->> 'name_ar'), '') ELSE cur.name_ar END;
  IF char_length(btrim(n_en)) NOT BETWEEN 2 AND 100 THEN errs := errs || public.reg_err_item('/name_en', 'invalid', '2 to 100 characters.'); END IF;
  IF p_patch ? 'is_active' AND jsonb_typeof(p_patch -> 'is_active') <> 'boolean' THEN errs := errs || public.reg_err_item('/is_active', 'invalid', 'true or false.'); END IF;
  IF p_patch ? 'sort_order' AND (jsonb_typeof(p_patch -> 'sort_order') <> 'number' OR (p_patch ->> 'sort_order') !~ '^[0-9]{1,5}$') THEN errs := errs || public.reg_err_item('/sort_order', 'invalid', 'A whole number 0 to 99999.'); END IF;
  IF errs <> '[]'::jsonb THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  act := coalesce((p_patch ->> 'is_active')::boolean, cur.is_active);
  srt := coalesce((p_patch ->> 'sort_order')::int, cur.sort_order);
  before := jsonb_build_object('kind', cur.kind, 'name_en', cur.name_en, 'name_ar', cur.name_ar, 'is_active', cur.is_active, 'sort_order', cur.sort_order, 'version', cur.version);
  UPDATE public.entity_kinds SET name_en = btrim(n_en), name_ar = n_ar, is_active = act, sort_order = srt, version = version + 1, updated_at = now(), updated_by = public.app_actor() WHERE kind = p_kind;
  SELECT jsonb_build_object('kind', e.kind, 'name_en', e.name_en, 'name_ar', e.name_ar, 'is_active', e.is_active, 'sort_order', e.sort_order, 'version', e.version) INTO after FROM public.entity_kinds e WHERE e.kind = p_kind;
  PERFORM public.log_audit_write('entity_kind_update', 'entity_kind', p_kind, before, after, btrim(p_reason));
  RETURN after || jsonb_build_object('module_key', cur.module_key, 'has_related', cur.has_related, 'href_template', cur.href_template);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['entity_kinds_json()', 'admin_save_entity_kind(text,jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  REVOKE ALL ON FUNCTION entity_ref(text, uuid) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.entity_kinds_json() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.admin_save_entity_kind(text, jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.entity_ref(text, uuid) TO pmis_app;
  END IF;
END $$;

-- 3. The two polymorphic tables that kept a CHECK of kinds now point at the catalogue (the same two values exist there).
DO $$ DECLARE c text; BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'public.watches'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%entity_type%ANY%' LOOP
    EXECUTE format('ALTER TABLE public.watches DROP CONSTRAINT %I', c);
  END LOOP;
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'public.user_label_links'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%kind%ANY%' LOOP
    EXECUTE format('ALTER TABLE public.user_label_links DROP CONSTRAINT %I', c);
  END LOOP;
END $$;
ALTER TABLE watches ADD CONSTRAINT watches_entity_type_fk FOREIGN KEY (entity_type) REFERENCES entity_kinds (kind) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE user_label_links ADD CONSTRAINT user_label_links_kind_fk FOREIGN KEY (kind) REFERENCES entity_kinds (kind) ON UPDATE CASCADE ON DELETE RESTRICT;

-- Data reset coverage: configuration, KEEP (data_reset_plan() is patched in place, never redefined).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''entity_kinds''' IN def) = 0 THEN
    IF position('''list_catalogues'', ''list_values''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the list_catalogues entry was not found'; END IF;
    def := replace(def, '''list_catalogues'', ''list_values''', '''list_catalogues'', ''list_values'', ''entity_kinds''');
  END IF;
  EXECUTE def;
END $$;
