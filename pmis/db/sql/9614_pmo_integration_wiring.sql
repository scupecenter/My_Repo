-- 9614_pmo_integration_wiring (PMO-15): integration wiring as a READ-ONLY consumer (engine unification D).
-- Mirror: db/sql/9614_pmo_integration_wiring.sql (kept byte-identical).
-- No connector registry store here: ERP link state is owned by #3862 (integration_links /
-- integration_links_json(), 9569+9793); this migration creates NO pmo_connectors table, seed or
-- writer. pmo_connectors_json() derives the five-connector catalogue read-only: the ERP entry
-- reflects integration_links when #3862 is merged (pending/unmerged_dependency until then), the
-- other entries report their source PR pending. The only table owned here is the append-only
-- wiring-check journal. PMO type is owned by #3865; nothing here reads or writes it.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE public.pmo_wiring_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checked_at timestamptz NOT NULL DEFAULT now(),
  checked_by text,
  kind text NOT NULL CHECK (kind IN ('module', 'link')),
  item_key text NOT NULL,
  status text NOT NULL CHECK (status IN ('verified', 'pending', 'missing', 'error')),
  detail text,
  evidence text
);
ALTER TABLE public.pmo_wiring_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_wiring_checks FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_wiring_checks FOR SELECT USING (true);
CREATE POLICY rls_insert ON public.pmo_wiring_checks FOR INSERT TO sham_app WITH CHECK (true);

-- Read-only connector catalogue over #3862. Never writes integration_links or any registry.
CREATE OR REPLACE FUNCTION public.pmo_connectors_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE erp jsonb; erp_state text := 'pending'; erp_health text := 'unknown';
  erp_error text := 'unmerged_dependency';
  erp_msg text := 'ERP integration (#3862) is open and unmerged; ERP data is not live yet.';
BEGIN
  IF to_regproc('public.integration_links_json()') IS NOT NULL THEN
    EXECUTE 'SELECT public.integration_links_json()' INTO erp;
    IF erp IS NOT NULL AND jsonb_typeof(erp) = 'array' AND jsonb_array_length(erp) > 0 THEN
      erp_state := 'active'; erp_health := 'ok'; erp_error := NULL; erp_msg := NULL;
    ELSE
      erp_state := 'not_configured'; erp_health := 'unknown'; erp_error := 'not_configured';
      erp_msg := 'ERP integration is merged (#3862) but no integration link is configured.';
    END IF;
  END IF;
  RETURN jsonb_build_array(
    jsonb_build_object('key','erp','kind','erp','display_name_en','ERP','display_name_ar','نظام تخطيط الموارد',
      'source_pr',3862,'source_ref','integration_links (#3862, read-only)','state',erp_state,'health',erp_health,
      'error_code',erp_error,'error_message',erp_msg,'error_since',NULL,'last_seen_at',NULL,'sort_order',10,'updated_at',NULL,'registry_kind','erp','registry_owner','integration'),
    jsonb_build_object('key','dashboard','kind','erp_screens','display_name_en','Dashboard (ERP screens)','display_name_ar','لوحة التحكم (شاشات النظام)',
      'source_pr',3784,'source_ref','PR-B #3784','state','pending','health','unknown','error_code','unmerged_dependency',
      'error_message','ERP screens PR #3784 is open and unmerged.','error_since',NULL,'last_seen_at',NULL,'sort_order',20,'updated_at',NULL,'registry_kind',NULL,'registry_owner',NULL),
    jsonb_build_object('key','connect','kind','connect','display_name_en','Connect','display_name_ar','الاتصال',
      'source_pr',3813,'source_ref','PRs #3812, #3813, #3814','state','pending','health','unknown','error_code','unmerged_dependency',
      'error_message','Connect PRs are open and unmerged.','error_since',NULL,'last_seen_at',NULL,'sort_order',30,'updated_at',NULL,'registry_kind',NULL,'registry_owner',NULL),
    jsonb_build_object('key','mobile','kind','mobile','display_name_en','Mobile','display_name_ar','الجوال',
      'source_pr',3856,'source_ref','PR #3856','state','pending','health','unknown','error_code','unmerged_dependency',
      'error_message','Mobile PR #3856 is open and unmerged.','error_since',NULL,'last_seen_at',NULL,'sort_order',40,'updated_at',NULL,'registry_kind',NULL,'registry_owner',NULL),
    jsonb_build_object('key','odata_bi','kind','odata','display_name_en','OData / BI feed','display_name_ar','تغذية البيانات',
      'source_pr',3849,'source_ref','PR #3849','state','pending','health','unknown','error_code','unmerged_dependency',
      'error_message','OData setting PR #3849 is open and unmerged.','error_since',NULL,'last_seen_at',NULL,'sort_order',50,'updated_at',NULL,'registry_kind',NULL,'registry_owner',NULL));
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.pmo_wiring_checks TO pmis_definer;
GRANT SELECT, DELETE ON public.pmo_wiring_checks TO pmis_reset_owner;
DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION public.pmo_connectors_json() OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.pmo_connectors_json() FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.pmo_connectors_json() TO pmis_definer';
  GRANT EXECUTE ON FUNCTION public.pmo_connectors_json() TO pmis_app;
END $$;

-- Data reset: wiring journal deleted with sites part (no connector config table exists here).
DO $$
DECLARE def text;
  marker text := '(''document_site_overrides'', ''delete'', ''documents'', ''ARRAY[''''documents'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_wiring_checks''' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: anchor not found'; END IF;
    def := replace(def, marker, marker || ' (''pmo_wiring_checks'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
    EXECUTE def;
  END IF;
END $$;
DO $$
DECLARE r record; def text; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''pmo_wiring_checks''' IN def) > 0 THEN found := true;
    ELSIF position('''stored_object_meta''];' IN def) > 0 THEN
      EXECUTE replace(def, '''stored_object_meta''];', '''stored_object_meta'', ''pmo_wiring_checks''];');
      found := true;
    END IF;
  END LOOP;
  IF NOT found THEN RAISE EXCEPTION 'data_reset_core: delete-order anchor not found'; END IF;
END $$;
