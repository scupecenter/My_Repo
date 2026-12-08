-- 1293 (LH-11 follow-up, R3-26): a WARNING (never a block) when a link makes a second record a source of the same open task of the same site.
-- Additive. Stacked on 1292 (link guards). No permission, RLS or grant change on an existing table.
-- Interpretation (please correct): "conflict with task_source_rules" = two current records of one site that are linked to each other and both match a
-- task_source_rules row (register_task_sources) of the same task code while that task is still open. The link is never refused; the warning is a read.
--   * link_types.warn_task_source (default on): Settings > Registers > Link types switch for the warning. link_types_json() and admin_save_link_type() carry it.
--   * link_source_warnings(kind, id, link types): SECURITY INVOKER read (row security of register_records and record_links applies; the API passes the link types whose
--     warn_task_source switch is on, so the function never reads link_types). Returns [{task_code, count}]: the task and
--     the NUMBER of other linked records that are also its source. It names no other record, so it shows nothing the links list does not already show.
SELECT set_config('app.region_ids', '*', true);

ALTER TABLE link_types ADD COLUMN IF NOT EXISTS warn_task_source boolean NOT NULL DEFAULT true;

CREATE OR REPLACE FUNCTION link_types_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('code', t.code, 'name_en', t.name_en, 'name_ar', t.name_ar, 'from_kind', t.from_kind, 'to_kind', t.to_kind,
    'source', t.source, 'is_active', t.is_active, 'block_self', t.block_self, 'block_duplicate', t.block_duplicate, 'block_loop', t.block_loop, 'warn_task_source', t.warn_task_source, 'sort_order', t.sort_order, 'version', t.version,
    'link_count', (SELECT count(*) FROM public.record_links l WHERE l.link_type = t.code)) ORDER BY t.sort_order, t.code), '[]'::jsonb)
  FROM public.link_types t);
END $$;

CREATE OR REPLACE FUNCTION admin_save_link_type(p_code text, p_patch jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.link_types%ROWTYPE; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; k text; n_en text; n_ar text; act boolean; srt int; b_self boolean; b_dup boolean; b_loop boolean; w_src boolean;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.link_types WHERE code = p_code FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Unknown link type.')); END IF;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF jsonb_typeof(p_patch) <> 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.'))); END IF;
  FOR k IN SELECT jsonb_object_keys(p_patch) LOOP
    IF NOT (k = ANY (ARRAY['name_en', 'name_ar', 'is_active', 'sort_order', 'block_self', 'block_duplicate', 'block_loop', 'warn_task_source'])) THEN errs := errs || public.reg_err_item('/' || k, 'unknown_field', 'name_en, name_ar, is_active, sort_order, block_self, block_duplicate, block_loop or warn_task_source.'); END IF;
  END LOOP;
  n_en := coalesce(p_patch ->> 'name_en', cur.name_en);
  n_ar := CASE WHEN p_patch ? 'name_ar' THEN nullif(btrim(p_patch ->> 'name_ar'), '') ELSE cur.name_ar END;
  IF char_length(btrim(n_en)) NOT BETWEEN 2 AND 100 THEN errs := errs || public.reg_err_item('/name_en', 'invalid', '2 to 100 characters.'); END IF;
  FOREACH k IN ARRAY ARRAY['is_active', 'block_self', 'block_duplicate', 'block_loop', 'warn_task_source'] LOOP
    IF p_patch ? k AND jsonb_typeof(p_patch -> k) <> 'boolean' THEN errs := errs || public.reg_err_item('/' || k, 'invalid', 'true or false.'); END IF;
  END LOOP;
  IF p_patch ? 'sort_order' AND (jsonb_typeof(p_patch -> 'sort_order') <> 'number' OR (p_patch ->> 'sort_order') !~ '^[0-9]{1,5}$') THEN errs := errs || public.reg_err_item('/sort_order', 'invalid', 'A whole number 0 to 99999.'); END IF;
  IF errs <> '[]'::jsonb THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  act := coalesce((p_patch ->> 'is_active')::boolean, cur.is_active);
  srt := coalesce((p_patch ->> 'sort_order')::int, cur.sort_order);
  b_self := coalesce((p_patch ->> 'block_self')::boolean, cur.block_self);
  b_dup := coalesce((p_patch ->> 'block_duplicate')::boolean, cur.block_duplicate);
  b_loop := coalesce((p_patch ->> 'block_loop')::boolean, cur.block_loop);
  w_src := coalesce((p_patch ->> 'warn_task_source')::boolean, cur.warn_task_source);
  before := jsonb_build_object('code', cur.code, 'name_en', cur.name_en, 'name_ar', cur.name_ar, 'is_active', cur.is_active, 'sort_order', cur.sort_order, 'block_self', cur.block_self, 'block_duplicate', cur.block_duplicate, 'block_loop', cur.block_loop, 'warn_task_source', cur.warn_task_source, 'version', cur.version);
  UPDATE public.link_types SET name_en = btrim(n_en), name_ar = n_ar, is_active = act, sort_order = srt, block_self = b_self, block_duplicate = b_dup, block_loop = b_loop, warn_task_source = w_src, version = version + 1, updated_at = now(), updated_by = public.app_actor() WHERE code = p_code;
  SELECT jsonb_build_object('code', t.code, 'name_en', t.name_en, 'name_ar', t.name_ar, 'is_active', t.is_active, 'sort_order', t.sort_order, 'block_self', t.block_self, 'block_duplicate', t.block_duplicate, 'block_loop', t.block_loop, 'warn_task_source', t.warn_task_source, 'version', t.version) INTO after FROM public.link_types t WHERE t.code = p_code;
  PERFORM public.log_audit_write('link_type_update', 'link_type', p_code, before, after, btrim(p_reason));
  RETURN after || jsonb_build_object('from_kind', cur.from_kind, 'to_kind', cur.to_kind, 'source', cur.source,
    'link_count', (SELECT count(*) FROM public.record_links l WHERE l.link_type = p_code));
END $$;

CREATE OR REPLACE FUNCTION link_source_warnings(p_kind text, p_id uuid, p_types text[]) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  WITH me AS (
    SELECT r.id, r.entity_id, r.register_key, r.site_id FROM public.register_records r
     WHERE p_kind = 'register_record' AND r.entity_id = p_id AND r.state <> 'voided' AND r.site_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)
  ), src AS (
    SELECT me.*, s.task_code FROM me
      JOIN public.register_task_sources s ON s.register_key = me.register_key AND s.is_active
     WHERE public.reg_source_matches(me.id, s.task_code)
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('task_code', x.task_code, 'count', x.n) ORDER BY x.task_code), '[]'::jsonb) FROM (
    SELECT src.task_code, count(DISTINCT o.entity_id) AS n
      FROM src
      JOIN public.register_records o ON o.site_id = src.site_id AND o.entity_id <> src.entity_id AND o.state <> 'voided'
       AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = o.entity_id AND n.version_no > o.version_no)
      JOIN public.record_links l ON l.from_kind = 'register_record' AND l.to_kind = 'register_record'
       AND ((l.from_id = src.entity_id AND l.to_id = o.entity_id) OR (l.to_id = src.entity_id AND l.from_id = o.entity_id))
       AND l.link_type = ANY (p_types)
     WHERE public.reg_source_matches(o.id, src.task_code)
       AND EXISTS (SELECT 1 FROM public.task_instances ti JOIN public.task_definitions td ON td.id = ti.task_def_id
                    WHERE ti.site_id = src.site_id AND td.code = src.task_code AND ti.state NOT IN ('approved', 'na', 'skipped') AND NOT ti.is_na)
     GROUP BY src.task_code) x
$$;
DO $$
BEGIN
  REVOKE ALL ON FUNCTION link_source_warnings(text, uuid, text[]) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT EXECUTE ON FUNCTION public.link_source_warnings(text, uuid, text[]) TO pmis_app; END IF;
END $$;
