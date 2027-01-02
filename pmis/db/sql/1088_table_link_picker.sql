-- 1088_table_link_picker: a link field can point at a row of a list that is not a register (LS-1 items 5, 6, 12; contract 0.15.1088). Additive; no grant to a role changes,
-- no permission or visibility rule changes, nothing is deleted.
-- Mirror: db/sql/1088_table_link_picker.sql (kept identical to prisma/migrations/1088_table_link_picker/migration.sql).
--
-- Reuses the link mechanism of 0409: the same field, the same picker (register_link_options), the same list (register_links_of) and the same GET routes.
-- New: register_table_links, one row per link field whose target is a fixed source: cluster (clusters), company_contact (contacts of a company),
-- document_slot (a document of a site). The sources are a closed list inside table_link_options(); no table name comes from data.
-- Read rights are the existing ones: clusters and document slots follow the region rule (app_region_read), contacts follow the Contractors view (checked by the API
-- as for any link, through the view register named below). The picker never shows a row the caller could not already see in its own screen.
-- Also here: car_dispatcher.vehicle_id (already a vehicle id, checked by the booking trigger) is declared as a plain register link to the vehicle records.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS register_table_links (
  register_key  text    NOT NULL REFERENCES register_definitions (register_key) ON DELETE CASCADE ON UPDATE CASCADE,
  field_code    text    NOT NULL CHECK (field_code ~ '^[a-z][a-z0-9_]{0,40}$'),
  source_key    text    NOT NULL CHECK (source_key IN ('cluster', 'company_contact', 'document_slot')),
  same_site     boolean NOT NULL DEFAULT false,
  is_active     boolean NOT NULL DEFAULT true,
  sort_order    integer NOT NULL DEFAULT 0,
  PRIMARY KEY (register_key, field_code)
);
ALTER TABLE public.register_table_links OWNER TO pmis_definer;
REVOKE ALL ON public.register_table_links FROM PUBLIC;
GRANT SELECT ON public.register_table_links TO pmis_definer;
GRANT SELECT ON public.clusters, public.company_contacts, public.external_parties, public.document_slots, public.document_types TO pmis_definer;
GRANT SELECT, UPDATE ON public.register_table_links TO pmis_reset_owner;

-- data reset: configuration (KEEP), patched in place (0361 pattern)
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''register_table_links''' IN def) = 0 THEN
    IF position('''register_links''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the anchor register_links was not found'; END IF;
    EXECUTE replace(def, '''register_links''', '''register_links'', ''register_table_links''');
  END IF;
END $$;

-- the view register that governs a source (the API checks it, as for a register target); '' = the region rule alone
CREATE OR REPLACE FUNCTION table_link_view_register(p_source text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT CASE p_source WHEN 'company_contact' THEN 'contractors' ELSE '' END
$$;

CREATE OR REPLACE FUNCTION table_link_options(p_source text, p_site uuid DEFAULT NULL, p_same_site boolean DEFAULT false, p_q text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE out jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_source = 'cluster' THEN
    SELECT coalesce(jsonb_agg(z.j ORDER BY z.l, z.id), '[]'::jsonb) INTO out FROM (
      SELECT c.id, c.cluster_code AS l, jsonb_build_object('entity_id', c.id, 'record_id', c.id, 'label', c.cluster_code || coalesce(' · ' || nullif(c.name, ''), '')) AS j
        FROM public.clusters c
       WHERE public.app_region_read(c.is_global, c.region_id)
         AND (coalesce(p_q, '') = '' OR (c.cluster_code || ' ' || coalesce(c.name, '')) ILIKE '%' || p_q || '%')
       ORDER BY c.cluster_code LIMIT 500) z;
  ELSIF p_source = 'company_contact' THEN
    SELECT coalesce(jsonb_agg(z.j ORDER BY z.l, z.id), '[]'::jsonb) INTO out FROM (
      SELECT k.id, ep.name || k.name AS l, jsonb_build_object('entity_id', k.id, 'record_id', k.id, 'label', k.name || ' · ' || ep.name || coalesce(' · ' || nullif(k.role, ''), '')) AS j
        FROM public.company_contacts k JOIN public.external_parties ep ON ep.id = k.party_id
       WHERE k.is_active AND ep.is_active
         AND (coalesce(p_q, '') = '' OR (k.name || ' ' || ep.name || ' ' || coalesce(k.role, '')) ILIKE '%' || p_q || '%')
       ORDER BY ep.name, k.name LIMIT 500) z;
  ELSIF p_source = 'document_slot' THEN
    SELECT coalesce(jsonb_agg(z.j ORDER BY z.l, z.id), '[]'::jsonb) INTO out FROM (
      SELECT s.id, t.code || s.id::text AS l, jsonb_strip_nulls(jsonb_build_object('entity_id', s.id, 'record_id', s.id, 'site_id', s.site_id,
               'label', t.code || ' · ' || t.name_en || coalesce(' · ' || nullif(s.candidate_label, ''), '') || ' (' || s.status::text || ')')) AS j
        FROM public.document_slots s JOIN public.document_types t ON t.id = s.doc_type_id
       WHERE public.app_region_read(false, s.region_id)
         AND (NOT p_same_site OR p_site IS NULL OR s.site_id = p_site)
         AND (coalesce(p_q, '') = '' OR (t.code || ' ' || t.name_en || ' ' || coalesce(s.candidate_label, '')) ILIKE '%' || p_q || '%')
       ORDER BY t.code, s.id LIMIT 500) z;
  ELSE
    RETURN '[]'::jsonb;
  END IF;
  RETURN out;
END $$;

-- the declared links of a register, now with the table links (target_source set; target_register = the view register, '' when the region rule alone decides)
CREATE OR REPLACE FUNCTION register_links_of(p_register text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(x.j ORDER BY x.so, x.fc), '[]'::jsonb) FROM (
    SELECT k.sort_order AS so, k.field_code AS fc, jsonb_build_object('field', k.field_code, 'target_register', k.target_register, 'target_record_type', k.target_record_type,
             'same_site', k.same_site, 'enforce', k.enforce) AS j
      FROM public.register_links k WHERE k.register_key = p_register AND k.is_active
    UNION ALL
    SELECT 100000 + t.sort_order, t.field_code, jsonb_build_object('field', t.field_code, 'target_register', public.table_link_view_register(t.source_key), 'target_source', t.source_key,
             'same_site', t.same_site, 'enforce', false)
      FROM public.register_table_links t WHERE t.register_key = p_register AND t.is_active) x
$$;

CREATE OR REPLACE FUNCTION register_link_options(p_register text, p_field text, p_site uuid DEFAULT NULL, p_q text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE k jsonb; tr text; rt text; st text; ss boolean; lf text[]; regs int[]; out jsonb; tl public.register_table_links%ROWTYPE;
BEGIN
  SELECT to_jsonb(x) INTO k FROM public.register_link_def(p_register, p_field) x;
  IF k IS NULL THEN
    SELECT * INTO tl FROM public.register_table_links_def(p_register, p_field);
    IF tl.source_key IS NULL THEN RETURN '[]'::jsonb; END IF;
    RETURN public.table_link_options(tl.source_key, p_site, tl.same_site, p_q);
  END IF;
  tr := k ->> 'target_register'; rt := k ->> 'target_record_type'; st := k ->> 'target_state'; ss := (k ->> 'same_site')::boolean;
  SELECT array_agg(e) INTO lf FROM jsonb_array_elements_text(k -> 'label_fields') e;
  regs := public.wf_actor_regions(tr, 'view');
  SELECT coalesce(jsonb_agg(z.j ORDER BY z.created_at DESC, z.id), '[]'::jsonb) INTO out FROM (
    SELECT r.id, r.created_at, jsonb_strip_nulls(jsonb_build_object('entity_id', r.entity_id, 'record_id', r.id, 'site_id', r.site_id, 'record_type', r.record_type,
             'label', coalesce(public.register_link_label(r, lf), left(r.entity_id::text, 8)))) AS j
      FROM public.register_records r
     WHERE r.register_key = tr AND r.is_current AND r.state = st AND (rt IS NULL OR r.record_type = rt)
       AND public.register_link_filter_ok(r.data, k -> 'data_in', k -> 'data_not_like')
       AND (NOT ss OR p_site IS NULL OR r.site_id = p_site)
       AND public.app_region_read(r.is_global, r.region_id) AND (regs IS NULL OR r.is_global OR r.region_id = ANY (regs))
       AND (coalesce(p_q, '') = '' OR coalesce(public.register_link_label(r, lf), '') ILIKE '%' || p_q || '%')
     ORDER BY r.created_at DESC, r.id LIMIT 500) z;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION register_table_links_def(p_register text, p_field text) RETURNS SETOF register_table_links
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT * FROM public.register_table_links t WHERE t.register_key = p_register AND t.field_code = p_field AND t.is_active
$$;

DO $$
BEGIN
  ALTER FUNCTION table_link_options(text, uuid, boolean, text) OWNER TO pmis_definer;
  ALTER FUNCTION table_link_view_register(text) OWNER TO pmis_definer;
  ALTER FUNCTION register_table_links_def(text, text) OWNER TO pmis_definer;
  ALTER FUNCTION register_links_of(text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION table_link_options(text, uuid, boolean, text), table_link_view_register(text), register_table_links_def(text, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION table_link_options(text, uuid, boolean, text), table_link_view_register(text), register_table_links_def(text, text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION table_link_options(text, uuid, boolean, text), table_link_view_register(text), register_table_links_def(text, text) TO pmis_app;
  END IF;
END $$;

-- new optional fields (text, hold the id of the picked row), next to the old free-text ones, which stay as they are
INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
SELECT v.register_key, v.code, v.label_en, v.label_ar, 'text', false, false, false, NULL::jsonb, false,
       coalesce((SELECT f.section FROM register_fields f WHERE f.register_key = v.register_key ORDER BY f.sort_order DESC, f.code DESC LIMIT 1), 'Links'),
       coalesce((SELECT max(f.sort_order) FROM register_fields f WHERE f.register_key = v.register_key), 0) + 5
  FROM (VALUES
  ('rf_design', 'cluster_link_id', 'Cluster (picker)', 'العنقود (اختيار)'),
  ('rf_design', 'site_owner_contact_id', 'Site owner contact (optional)', 'جهة اتصال مالك الموقع (اختياري)'),
  ('rf_design', 'hld_doc_id', 'HLD document (optional)', 'وثيقة HLD (اختياري)'),
  ('rf_design', 'frequency_license_doc_id', 'Frequency license document (optional)', 'وثيقة ترخيص التردد (اختياري)'),
  ('acquisition', 'owner_contact_id', 'Owner / landlord contact (optional)', 'جهة اتصال المالك (اختياري)')
) v(register_key, code, label_en, label_ar)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_table_links (register_key, field_code, source_key, same_site, sort_order)
SELECT v.* FROM (VALUES
  ('rf_design', 'cluster_link_id', 'cluster', false, 10),
  ('rf_design', 'site_owner_contact_id', 'company_contact', false, 20),
  ('rf_design', 'hld_doc_id', 'document_slot', true, 30),
  ('rf_design', 'frequency_license_doc_id', 'document_slot', true, 40),
  ('acquisition', 'owner_contact_id', 'company_contact', false, 50)
) v(register_key, field_code, source_key, same_site, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- item 12: the booking's vehicle is already a vehicle record id; declare it so the picker, the Related records panel, the orphan report and the filters come with it (enforce off; the booking trigger keeps its own check)
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT 'car_dispatcher', 'vehicle_id', 'car_dispatcher', 'vehicle', false, ARRAY['plate_no', 'vehicle_type'], false, 1350
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'car_dispatcher')
ON CONFLICT (register_key, field_code) DO NOTHING;

SELECT tpl_sync_all();
