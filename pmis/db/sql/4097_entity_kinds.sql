-- 4097_entity_kinds: F1 entity registry (FR-1, contract 0.15.4097). Additive.
-- Mirror: db/sql/4097_entity_kinds.sql (kept identical to prisma/migrations/4097_entity_kinds/migration.sql).
--
-- Choice: one catalogue of the kinds of thing a link or a related-records panel can point at, so a kind is added in one place and not in a constant of the API.
--   1. entity_kind_catalog: the six non-register kinds seeded (site, company, task, snag, document, warehouse_item) with the table each lives in. Registers are not copied:
--      every row of register_definitions is a kind too (source 'register'), read live by entity_kind_catalog_json().
--   2. entity_ref_valid(kind, id): true when the kind is active and the row exists (a register kind reads register_records). It is a check, not a table: a reference
--      is still stored where the link already lives (register_links, record_links), so no second store of links is made.
--   3. entity_kind_catalog_json(): the catalogue for the Settings screen (admin.settings, read only).
-- RLS on the table (seeding writes only), owner pmis_definer, definer-only EXECUTE on entity_ref_valid, KEEP in data_reset_plan(). No role, policy or permission key.

CREATE TABLE IF NOT EXISTS entity_kind_catalog (
  kind         text PRIMARY KEY CHECK (kind ~ '^[a-z][a-z0-9_]{0,40}$'),
  name_en      text NOT NULL,
  name_ar      text NOT NULL,
  source_table text NOT NULL CHECK (source_table IN ('sites', 'external_parties', 'task_instances', 'snags', 'document_slots', 'warehouse_items')),
  active       boolean NOT NULL DEFAULT true,
  sort_order   integer NOT NULL DEFAULT 0
);
ALTER TABLE entity_kind_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE entity_kind_catalog FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'entity_kind_catalog' AND policyname = 'rls_seed_write') THEN
    CREATE POLICY rls_seed_write ON entity_kind_catalog FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
  END IF;
END $$;

INSERT INTO entity_kind_catalog (kind, name_en, name_ar, source_table, sort_order) VALUES
  ('site', 'Site', 'الموقع', 'sites', 10),
  ('company', 'Company', 'الشركة', 'external_parties', 20),
  ('task', 'Task', 'المهمة', 'task_instances', 30),
  ('snag', 'Snag', 'الملاحظة', 'snags', 40),
  ('document', 'Document', 'المستند', 'document_slots', 50),
  ('warehouse_item', 'Warehouse item', 'صنف المخزن', 'warehouse_items', 60)
ON CONFLICT (kind) DO NOTHING;

CREATE OR REPLACE FUNCTION entity_ref_valid(p_kind text, p_id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t text; ok boolean := false;
BEGIN
  IF p_kind IS NULL OR p_id IS NULL THEN RETURN false; END IF;
  SELECT k.source_table INTO t FROM public.entity_kind_catalog k WHERE k.kind = p_kind AND k.active;
  IF FOUND THEN
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE id = $1)', t) INTO ok USING p_id;
    RETURN ok;
  END IF;
  IF EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = p_kind) THEN
    RETURN EXISTS (SELECT 1 FROM public.register_records r WHERE r.register_key = p_kind AND (r.id = p_id OR r.entity_id = p_id));
  END IF;
  RETURN false;
END $$;

CREATE OR REPLACE FUNCTION entity_kind_catalog_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN jsonb_build_object('kinds',
    (SELECT coalesce(jsonb_agg(x.j ORDER BY x.s, x.k), '[]'::jsonb) FROM (
       SELECT k.kind AS k, k.sort_order AS s, jsonb_build_object('kind', k.kind, 'name_en', k.name_en, 'name_ar', k.name_ar, 'source', 'entity', 'active', k.active) AS j
         FROM public.entity_kind_catalog k
       UNION ALL
       SELECT d.register_key, 1000, jsonb_build_object('kind', d.register_key, 'name_en', d.name_en, 'name_ar', d.name_ar, 'source', 'register', 'active', true)
         FROM public.register_definitions d) x));
END $$;

-- data reset (0152): the catalogue is configuration (KEEP). data_reset_plan() is patched in place and idempotently.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''entity_kind_catalog''' IN def) = 0 THEN
    IF (length(def) - length(replace(def, '''access_requests''', ''))) / length('''access_requests''') <> 1 THEN RAISE EXCEPTION 'data_reset_plan: access_requests anchor was not found exactly once'; END IF;
    def := replace(def, '''access_requests''', '''access_requests'', ''entity_kind_catalog''');
    EXECUTE def;
  END IF;
END $$;

GRANT SELECT, UPDATE ON public.entity_kind_catalog TO pmis_reset_owner;
ALTER TABLE public.entity_kind_catalog OWNER TO pmis_definer;
REVOKE ALL ON public.entity_kind_catalog FROM PUBLIC;
GRANT SELECT ON public.sites, public.external_parties, public.task_instances, public.snags, public.document_slots, public.warehouse_items,
  public.register_definitions, public.register_records TO pmis_definer;
DO $$
BEGIN
  ALTER FUNCTION entity_ref_valid(text, uuid) OWNER TO pmis_definer;
  ALTER FUNCTION entity_kind_catalog_json() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION entity_ref_valid(text, uuid), entity_kind_catalog_json() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION entity_ref_valid(text, uuid), entity_kind_catalog_json() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION entity_kind_catalog_json() TO pmis_app;
  END IF;
END $$;
