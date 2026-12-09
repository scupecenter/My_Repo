-- 1091_link_types_manual: the semantic link types (FR-3, on FR-2's store of 0922): blocks, is_blocked_by, duplicates, relates, and the door that
-- writes a manual link between two records. Additive; no existing column, policy, grant or permission rule changes; types are hidden, never deleted.
-- Mirror: db/sql/1091_link_types_manual.sql (kept identical to prisma/migrations/1091_link_types_manual/migration.sql).
--
--   1. Four seeded types (decision 3 of 15, 2026-11-29): blocks and is_blocked_by between tasks (the stuck-site and critical-path meaning),
--      duplicates and relates between register records. Labels and order are edited in Settings > Registers > Link types (0922); the pairs are code.
--   2. record_link_add / record_link_remove: the only write door for manual links. The type must be active, manual and for these kinds; both ends
--      must exist and be in a region the caller may read (app_region_read, the same GUC scope the RLS policies use); the module edit right of each
--      end is checked by the API before the call. Reason and audit, like every settings write. The mirror keeps source_ref = 'manual'.
-- Reuses: link_types and record_links (0922), entity_ref and app_region_read (0921/0003), the audit and reason pattern (admin_save_link_type).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO link_types (code, name_en, name_ar, from_kind, to_kind, source, sort_order) VALUES
  ('blocks',        'Blocks',        'يحظر',          'task',            'task',            'manual', 20),
  ('is_blocked_by', 'Is blocked by', 'محظور بواسطة',  'task',            'task',            'manual', 30),
  ('duplicates',    'Duplicates',    'يكرّر',         'register_record', 'register_record', 'manual', 40),
  ('relates',       'Relates to',    'يرتبط بـ',      'register_record', 'register_record', 'manual', 50)
ON CONFLICT (code) DO NOTHING;

CREATE OR REPLACE FUNCTION record_link_add(p_type text, p_from_kind text, p_from_id uuid, p_to_kind text, p_to_id uuid, p_reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t public.link_types%ROWTYPE; ef record; et record; new_id uuid;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO t FROM public.link_types WHERE code = p_type AND is_active;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Unknown or inactive link type.')); END IF;
  IF t.source <> 'manual' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/link_type', 'invalid', 'Only a manual link type.'))); END IF;
  IF t.from_kind <> p_from_kind OR t.to_kind <> p_to_kind THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/link_type', 'invalid', 'This type links ' || t.from_kind || ' to ' || t.to_kind || '.'))); END IF;
  IF p_from_id = p_to_id AND p_from_kind = p_to_kind THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/to_id', 'invalid', 'A record does not link to itself.'))); END IF;
  SELECT kind, id, region_id INTO ef FROM public.entity_ref(p_from_kind, p_from_id);
  IF ef.id IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Unknown from record.')); END IF;
  SELECT kind, id, region_id INTO et FROM public.entity_ref(p_to_kind, p_to_id);
  IF et.id IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Unknown to record.')); END IF;
  IF NOT public.app_region_read(false, ef.region_id) OR NOT public.app_region_read(false, et.region_id) THEN PERFORM public.wf_err('forbidden'); END IF;
  INSERT INTO public.record_links (link_type, from_kind, from_id, to_kind, to_id, source_ref)
  VALUES (p_type, p_from_kind, p_from_id, p_to_kind, p_to_id, 'manual')
  ON CONFLICT (link_type, from_kind, from_id, to_kind, to_id, source_ref) DO NOTHING
  RETURNING id INTO new_id;
  IF new_id IS NULL THEN SELECT l.id INTO new_id FROM public.record_links l
    WHERE l.link_type = p_type AND l.from_kind = p_from_kind AND l.from_id = p_from_id AND l.to_kind = p_to_kind AND l.to_id = p_to_id AND l.source_ref = 'manual'; END IF;
  PERFORM public.log_audit_write('record_link_add', 'record_link', new_id::text, NULL,
    jsonb_build_object('link_type', p_type, 'from_kind', p_from_kind, 'from_id', p_from_id, 'to_kind', p_to_kind, 'to_id', p_to_id), btrim(p_reason));
  RETURN new_id;
END $$;

CREATE OR REPLACE FUNCTION record_link_remove(p_id uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.record_links%ROWTYPE; ef record; et record;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.record_links WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Unknown link.')); END IF;
  IF cur.source_ref <> 'manual' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/id', 'invalid', 'Only a manual link is removed here; a declared link follows its field.'))); END IF;
  SELECT kind, id, region_id INTO ef FROM public.entity_ref(cur.from_kind, cur.from_id);
  SELECT kind, id, region_id INTO et FROM public.entity_ref(cur.to_kind, cur.to_id);
  IF (ef.id IS NOT NULL AND NOT public.app_region_read(false, ef.region_id)) OR (et.id IS NOT NULL AND NOT public.app_region_read(false, et.region_id)) THEN PERFORM public.wf_err('forbidden'); END IF;
  DELETE FROM public.record_links WHERE id = p_id;
  PERFORM public.log_audit_write('record_link_remove', 'record_link', p_id::text,
    jsonb_build_object('link_type', cur.link_type, 'from_kind', cur.from_kind, 'from_id', cur.from_id, 'to_kind', cur.to_kind, 'to_id', cur.to_id), NULL, btrim(p_reason));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['record_link_add(text,text,uuid,text,uuid,text)', 'record_link_remove(uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.record_link_add(text, text, uuid, text, uuid, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.record_link_remove(uuid, text) TO pmis_app;
  END IF;
END $$;
