-- 1386_library_read_functions (Library gaps, consolidated list items 18 and 21; contract 0.15.1386).
-- Mirror: apps/api/prisma/migrations/1386_library_read_functions/migration.sql (kept byte-identical).
--
-- Three read-only functions, each with an EXECUTE grant to pmis_app that is NOT a settings function (kept apart in this file so it can be
-- dropped on its own). No table or column grant changes: the html and data columns of library_generated_docs stay closed to pmis_app.
--   1. library_disposal_due_json(limit): the files past the retention of their type (1385). The caller's own rights (SECURITY INVOKER).
--   2. library_file_sha256(file): the checksum stored at upload, for a file the caller can read (SECURITY INVOKER).
--   3. library_generated_search(pattern, norm, limit): the generated forms whose number or text matches, for the Library search. The
--      text stays inside the function (SECURITY DEFINER, which reads text_norm); the row policy (region read) still applies to the caller;
--      only the number, the site, a short snippet and the total come back.

-- 1. the files past their retention (read only, the caller's own rights; a file under a legal hold, 1370, is never listed)
CREATE OR REPLACE FUNCTION library_disposal_due_json(p_limit integer DEFAULT 200) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lim integer := greatest(1, least(coalesce(p_limit, 200), 500)); out jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('document_types', false);
  WITH due AS (
    SELECT f.id AS file_id, f.original_name, f.version, f.is_current, f.uploaded_at, f.approved_date,
           s.site_id, si.site_code, s.region_id, dt.id AS doc_type_id, dt.code AS doc_code, dt.name_en AS doc_name_en, dt.name_ar AS doc_name_ar,
           r.retain_months, r.basis,
           (CASE WHEN r.basis = 'approved' THEN coalesce(f.approved_date::timestamp AT TIME ZONE 'Africa/Tripoli', f.uploaded_at) ELSE f.uploaded_at END
             + make_interval(months => r.retain_months)) AS due_at
    FROM public.document_files f
    JOIN public.document_slots s ON s.id = f.slot_id
    JOIN public.document_types dt ON dt.id = s.doc_type_id
    JOIN public.library_retention r ON r.doc_type_id = dt.id AND r.retain_months IS NOT NULL
    LEFT JOIN public.sites si ON si.id = s.site_id
    WHERE f.withdrawn_at IS NULL AND public.doc_legal_hold_on_file(f.id, f.slot_id) IS NULL
  ), past AS (SELECT * FROM due WHERE due_at <= now())
  SELECT jsonb_build_object('total', (SELECT count(*) FROM past),
    'items', coalesce((SELECT jsonb_agg(to_jsonb(x)) FROM (SELECT * FROM past ORDER BY due_at, file_id LIMIT lim) x), '[]'::jsonb)) INTO out;
  RETURN out;
END $$;

-- 2. the stored checksum of a file the caller can read
CREATE OR REPLACE FUNCTION library_file_sha256(p_file uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f public.document_files%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO f FROM public.document_files WHERE id = p_file;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The file does not exist.')); END IF;
  RETURN jsonb_build_object('file_id', p_file, 'sha256', f.sha256);
END $$;

-- 3. the generated forms that match a search
CREATE OR REPLACE FUNCTION library_generated_search(p_pattern text, p_norm text, p_limit integer DEFAULT 20) RETURNS TABLE (id uuid, number text, site_id uuid, region_id integer, snippet text, total integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT g.id, g.number, g.site_id, g.region_id,
         CASE WHEN public.search_document_text(g.number) LIKE p_pattern THEN NULL
              ELSE '...' || substr(g.text_norm, greatest(1, strpos(g.text_norm, p_norm) - 40), 120) || '...' END,
         (count(*) OVER ())::integer
  FROM public.library_generated_docs g
  WHERE public.app_actor() IS NOT NULL AND g.status = 'generated'
    AND (public.search_document_text(g.number) LIKE p_pattern OR g.text_norm LIKE p_pattern)
  ORDER BY g.number LIMIT greatest(1, least(coalesce(p_limit, 20), 200))
$$;

DO $$
DECLARE f text;
BEGIN
  ALTER FUNCTION library_generated_search(text,text,integer) OWNER TO pmis_definer;
  FOREACH f IN ARRAY ARRAY['library_disposal_due_json(integer)', 'library_file_sha256(uuid)', 'library_generated_search(text,text,integer)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['library_disposal_due_json(integer)', 'library_file_sha256(uuid)', 'library_generated_search(text,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
