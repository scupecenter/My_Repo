-- 4087 (FINAL-S3): car_dispatcher.site_id gets the site picker through the table link mechanism of 1088/1089 (contract 0.15.4087). Additive: the field stays plain text
-- and keeps the site id as text, so the booking flow (075 fa_new_draft) and the booking trigger read it unchanged. No grant to a role changes, no permission or
-- visibility change, nothing is deleted.
-- Mirror: db/sql/4087_car_dispatcher_site_picker.sql (kept identical to prisma/migrations/4087_car_dispatcher_site_picker/migration.sql).
--
-- Why not a new field type: register_fields only allows the types of 056; a single site is multi_site with format single and stores a list, which would change the
-- stored value. The table link picker (1088) writes the id of the chosen row into the existing field, the same way task_code and gate_code work (1089).
--   1. register_table_links accepts the source `site` (the sites the caller may read: the value is the site id, the label is the site code and name).
--   2. table_link_options gets the branch for `site`, patched in place from its live text (idempotent).
--   3. one row: car_dispatcher.site_id -> site.
SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.register_table_links DROP CONSTRAINT IF EXISTS register_table_links_source_key_check;
ALTER TABLE public.register_table_links ADD CONSTRAINT register_table_links_source_key_check
  CHECK (source_key IN ('cluster', 'company_contact', 'document_slot', 'task_definition', 'phase_gate', 'site'));
GRANT SELECT ON public.sites TO pmis_definer;

DO $$
DECLARE def text; anchor text := E'  ELSE\n    RETURN ''[]''::jsonb;';
BEGIN
  def := pg_get_functiondef('public.table_link_options(text, uuid, boolean, text)'::regprocedure);
  IF position('p_source = ''site''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'table_link_options: the ELSE branch was not found'; END IF;
    def := replace(def, anchor,
      E'  ELSIF p_source = ''site'' THEN\n' ||
      E'    -- the value is the site id (the car dispatcher register stores the id as text)\n' ||
      E'    SELECT coalesce(jsonb_agg(z.j ORDER BY z.code, z.id), ''[]''::jsonb) INTO out FROM (\n' ||
      E'      SELECT s.id, s.site_code AS code, jsonb_build_object(''entity_id'', s.id, ''record_id'', s.id, ''site_id'', s.id,\n' ||
      E'               ''label'', s.site_code || coalesce('' · '' || nullif(s.name, ''''), '''')) AS j\n' ||
      E'        FROM public.sites s\n' ||
      E'       WHERE public.app_region_read(false, s.region_id)\n' ||
      E'         AND (coalesce(p_q, '''') = '''' OR (s.site_code || '' '' || coalesce(s.name, '''')) ILIKE ''%'' || p_q || ''%'')\n' ||
      E'       ORDER BY s.site_code LIMIT 500) z;\n' || anchor);
    EXECUTE def;
  END IF;
END $$;

INSERT INTO register_table_links (register_key, field_code, source_key, same_site, sort_order)
SELECT v.* FROM (VALUES ('car_dispatcher', 'site_id', 'site', false, 90)) v(register_key, field_code, source_key, same_site, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
ON CONFLICT (register_key, field_code) DO NOTHING;

SELECT tpl_sync_all();
