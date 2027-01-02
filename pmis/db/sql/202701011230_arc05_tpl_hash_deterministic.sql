-- 202701011230_arc05_tpl_hash_deterministic (ARC-05, #4658): the template
-- field-set hash must be a pure function of the catalogue data, never of the
-- query plan. The migrate-both-ways proof replayed the identical
-- 1240-migration list in identical order on two isolated virgin clusters and
-- still diverged intermittently by exactly 2 TPL-MASTER versions (fresh
-- template_versions 401 / audit_log 731 vs upgrade 399 / 729, Master reason
-- 150 vs 148; the next exact-head run converged 401/401 with no code change,
-- and a local replay of the same script converged 401/401). Identical input
-- with a different version count means a hash input was ordered by a tie the
-- planner, parallel workers, JIT or autoanalyze timing could break either
-- way mid-replay, so tpl_sync issued (or skipped) a Master version depending
-- on the plan of that moment. This migration redefines only the ordering of
-- the tpl hash chain with complete deterministic tiebreakers (COLLATE "C"
-- everywhere a text key can tie): tpl_master_parts (ord, part, sheet,
-- template_id), tpl_master_columns (candidates by task/field/stream, columns
-- by ord/letter), tpl_active_workflow (version, id), tpl_columns_core
-- (custom-entity pick by template_id, list codes and columns fully ordered),
-- tpl_stream_columns (fully ordered) and tpl_sync_all (both loops ordered;
-- the 9998 door guard is carried verbatim). No column, sheet, part or hash
-- input is added or removed, so a database whose current version already
-- carries the deterministic hash issues nothing; tpl_sync_all() below is the
-- convergent, idempotent re-sync: it issues at most the one version whose
-- hash actually changed, on fresh and upgrade alike, and a second run
-- issues none. Owners and ACLs are preserved by CREATE OR REPLACE.

CREATE OR REPLACE FUNCTION public.tpl_master_parts()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE out jsonb;
BEGIN
  WITH p AS (
    SELECT 0 AS ord, 'master'::text AS part, 'Master'::text AS sheet, 'master'::text AS kind, NULL::text AS ref, ''::text AS tie, public.tpl_master_columns() AS cols
    UNION ALL
    SELECT 10 + d.sort_order, d.register_key, coalesce(tp.sheet_name, left(btrim(regexp_replace(d.name, '[\[\]:*?/\\]', '', 'g')), 31)), 'register', d.register_key, d.template_id,
           public.tpl_master_register_columns(d.register_key)
    FROM public.template_definitions d
    JOIN public.register_definitions rd ON rd.register_key = d.register_key
    LEFT JOIN public.template_parts tp ON tp.template_id = 'TPL-MASTER' AND tp.register_key = d.register_key
    WHERE d.kind = 'register' AND d.is_active AND coalesce(rd.rules ->> 'master_export', 'true') <> 'false'
  )
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('part', p.part, 'sheet', p.sheet, 'kind', p.kind, 'ref', p.ref, 'columns', p.cols,
           'header_checksum', public.tpl_header_checksum(p.cols))) ORDER BY p.ord, p.part COLLATE "C", p.sheet COLLATE "C", p.tie COLLATE "C"), '[]'::jsonb)
  INTO out FROM p;
  RETURN out;
END $function$;

CREATE OR REPLACE FUNCTION public.tpl_master_columns()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE out jsonb;
BEGIN
  WITH tk AS (
    SELECT st.code AS stream, x.code AS task, x.mode
    FROM public.workflow_streams st CROSS JOIN LATERAL public.tpl_stream_tasks(st.code) x
    WHERE st.workflow_id = public.tpl_active_workflow()
  ), fm AS (
    SELECT f.master_col, count(*) AS n FROM public.template_task_fields f JOIN tk ON tk.task = f.task_code
    WHERE f.is_active AND f.master_col IS NOT NULL GROUP BY f.master_col
  ), m AS (
    SELECT mc.ord, mc.letter, mc.header, mc.owner, coalesce(fm.n, 0) AS n, f.task_code, f.field_key, f.field_type, f.options, f.read_only, tk.stream, tk.mode
    FROM public.master_columns mc
    LEFT JOIN fm ON fm.master_col = mc.letter
    LEFT JOIN public.template_task_fields f ON coalesce(fm.n, 0) = 1 AND f.master_col = mc.letter AND f.is_active
    LEFT JOIN tk ON tk.task = f.task_code
    WHERE mc.is_active
  ), mx AS (
    SELECT f.master_col,
      jsonb_agg(jsonb_strip_nulls(jsonb_build_object('task', f.task_code, 'field', f.field_key, 'stream', tk.stream, 'projection', f.projection, 'scenarios', to_jsonb(f.scenarios),
        'typed', NOT (f.read_only OR tk.mode <> 'edit' OR NOT public.tpl_field_writable(f.field_key))))
        ORDER BY f.task_code COLLATE "C", f.field_key COLLATE "C", tk.stream COLLATE "C") AS candidates,
      bool_or(NOT (f.read_only OR tk.mode <> 'edit' OR NOT public.tpl_field_writable(f.field_key))) AS typed,
      min(f.field_type) AS field_type, min(f.projection) AS projection
    FROM public.template_task_fields f JOIN tk ON tk.task = f.task_code
    WHERE f.is_active AND f.master_col IN (SELECT fm.master_col FROM fm WHERE fm.n > 1)
    GROUP BY f.master_col
  )
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(
    CASE WHEN m.owner = 'key' THEN jsonb_build_object('code', 'site_code', 'header', m.header, 'type', 'text', 'kind', 'site', 'required', true, 'derived', false, 'master_col', m.letter)
         WHEN m.n > 1 THEN jsonb_build_object('code', 'mx:' || m.letter, 'header', m.header, 'type', x.field_type, 'kind', 'task', 'required', false, 'derived', NOT x.typed,
           'field', 'mx', 'master_col', m.letter, 'candidates', x.candidates, 'projection', x.projection)
         WHEN m.task_code IS NOT NULL AND m.stream IS NOT NULL THEN jsonb_build_object('code', m.task_code || ':' || m.field_key, 'header', m.header, 'type', m.field_type, 'kind', 'task',
           'required', false, 'derived', m.read_only OR m.mode <> 'edit' OR NOT public.tpl_field_writable(m.field_key), 'options', m.options, 'task', m.task_code, 'field', m.field_key,
           'master_col', m.letter, 'stream', m.stream)
         ELSE jsonb_build_object('code', 'm:' || m.letter, 'header', m.header, 'type', 'text', 'kind', 'info', 'required', false, 'derived', true, 'master_col', m.letter, 'owner', m.owner)
    END) ORDER BY m.ord, m.letter COLLATE "C"), '[]'::jsonb)
  INTO out FROM m LEFT JOIN mx x ON x.master_col = m.letter;
  RETURN out;
END $function$;

CREATE OR REPLACE FUNCTION public.tpl_active_workflow()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT w.id FROM public.workflow_definitions w WHERE w.status = 'published' ORDER BY w.version DESC, w.id LIMIT 1
$function$;

CREATE OR REPLACE FUNCTION public.tpl_columns_core(p_register text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE d public.register_definitions%ROWTYPE; ent text; out jsonb;
BEGIN
  SELECT * INTO d FROM public.register_definitions WHERE register_key = p_register;
  IF NOT FOUND THEN RETURN '[]'::jsonb; END IF;
  SELECT t.custom_entity INTO ent FROM public.template_definitions t WHERE t.register_key = p_register ORDER BY t.template_id COLLATE "C" LIMIT 1;
  WITH cols AS (
    SELECT 10 AS grp, 0 AS ord, 'site_code'::text AS code, 'Site ID'::text AS label, 'text'::text AS type, 'site'::text AS kind, false AS required, false AS derived, NULL::jsonb AS options,
           NULL::boolean AS allow_other, NULL::boolean AS multiple
      WHERE d.site_scoped
    UNION ALL
    SELECT 20, 0, 'record_type', 'Record Type', 'list', 'record_type', false, false, to_jsonb(d.record_types), NULL, NULL WHERE cardinality(d.record_types) > 0
    UNION ALL
    SELECT 30, f.sort_order, f.code, f.label_en,
           CASE WHEN f.field_type = 'list_code' THEN CASE WHEN coalesce((f.options ->> 'multiple')::boolean, false) THEN 'multi_list' ELSE 'list' END ELSE f.field_type END,
           'field', f.required, f.derived OR f.field_type = 'file' OR (f.field_type = 'child_list' AND NOT coalesce((f.options ->> 'template_text')::boolean, false)),
           CASE WHEN f.list_catalogue IS NOT NULL THEN public.list_active_codes(f.list_catalogue)
                WHEN jsonb_typeof(f.options) = 'array' THEN f.options
                WHEN jsonb_typeof(f.options) = 'object' AND f.options ->> 'source' = 'permit_types'
                  THEN (SELECT coalesce(jsonb_agg(pt.code ORDER BY pt.sort_order, pt.code COLLATE "C"), '[]'::jsonb) FROM public.permit_types pt WHERE pt.is_active)
                WHEN f.field_type = 'yes_no' THEN '["Yes", "No"]'::jsonb END,
           CASE WHEN f.list_catalogue IS NOT NULL AND (SELECT c.allow_other FROM public.list_catalogues c WHERE c.code = f.list_catalogue) THEN true END,
           CASE WHEN f.field_type IN ('multi_user', 'multi_site') OR (f.field_type = 'list_code' AND coalesce((f.options ->> 'multiple')::boolean, false)) THEN true END
      FROM public.register_fields f WHERE f.register_key = p_register AND f.is_active AND f.in_template
    UNION ALL
    SELECT 40, c.sort_order, c.code, c.label_en,
           CASE c.data_type::text WHEN 'multi_list' THEN 'text' WHEN 'file' THEN 'text' WHEN 'external_party' THEN 'text' ELSE c.data_type::text END,
           'custom', c.required, false,
           CASE WHEN c.data_type::text = 'list' AND c.validation ->> 'list_catalogue' IS NOT NULL THEN public.list_active_codes(c.validation ->> 'list_catalogue')
                WHEN c.data_type::text = 'list' THEN (SELECT coalesce(jsonb_agg(l.code ORDER BY l.sort_order, l.code COLLATE "C"), '[]'::jsonb) FROM public.field_list_values l WHERE l.field_id = c.id AND l.is_active)
                WHEN c.data_type::text = 'yes_no' THEN '["Yes", "No"]'::jsonb END,
           NULL, NULL
      FROM public.field_definitions c
      WHERE ent IS NOT NULL AND c.entity_type::text = ent AND c.is_active AND c.in_templates AND c.task_code IS NULL
        AND c.data_type::text NOT IN ('file', 'multi_list', 'user', 'external_party')
    UNION ALL
    SELECT 90, 0, 'record_id', 'Record ID', 'text', 'record_id', false, false, NULL::jsonb, NULL, NULL
  ), numbered AS (
    SELECT c.*, count(*) OVER (PARTITION BY lower(c.label)) AS same
    FROM cols c
  )
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'code', n.code, 'header', CASE WHEN n.same > 1 THEN n.label || ' [' || n.code || ']' ELSE n.label END, 'type', n.type, 'kind', n.kind,
      'required', n.required, 'derived', n.derived, 'options', n.options, 'allow_other', n.allow_other, 'multiple', n.multiple)) ORDER BY n.grp, n.ord, n.code COLLATE "C", n.label COLLATE "C", n.kind COLLATE "C", n.type COLLATE "C"), '[]'::jsonb)
  INTO out FROM numbered n;
  RETURN out;
END $function$;

CREATE OR REPLACE FUNCTION public.tpl_stream_columns(p_stream text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE out jsonb;
BEGIN
  WITH t AS (SELECT * FROM public.tpl_stream_tasks(p_stream)),
  seeded AS (
    SELECT t.code AS task, t.stage_seq, t.sort_order AS task_ord, t.mode, f.field_key, f.label, f.field_type AS type, f.options, f.master_col,
           coalesce(mc.ord, 5000) AS ford, f.read_only
    FROM t JOIN public.template_task_fields f ON f.task_code = t.code AND f.is_active
    LEFT JOIN public.master_columns mc ON mc.letter = f.master_col
  ), generic AS (
    SELECT t.code AS task, t.stage_seq, t.sort_order AS task_ord, t.mode, g.field_key, g.label, 'date'::text AS type, NULL::jsonb AS options, NULL::text AS master_col,
           5000 + g.n AS ford, false AS read_only
    FROM t CROSS JOIN (VALUES ('planned_date', 'Planned Date', 1), ('actual_date', 'Actual Date', 2)) AS g(field_key, label, n)
    WHERE (g.field_key = 'actual_date' OR t.mode = 'edit')
      AND NOT EXISTS (SELECT 1 FROM public.template_task_fields f WHERE f.task_code = t.code AND f.field_key = g.field_key AND f.is_active)
  ), allf AS (SELECT * FROM seeded UNION ALL SELECT * FROM generic)
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'code', a.task || ':' || a.field_key, 'header', a.task || ' ' || a.label, 'type', a.type, 'kind', 'task', 'required', false,
      'derived', a.read_only OR a.mode <> 'edit' OR a.field_key !~ '^(planned_date|actual_start|actual_date|v:)', 'options', a.options, 'task', a.task, 'field', a.field_key, 'master_col', a.master_col, 'stream', p_stream))
    ORDER BY a.stage_seq, a.task_ord, a.task COLLATE "C", a.ford, a.field_key COLLATE "C", a.label COLLATE "C", a.type COLLATE "C"), '[]'::jsonb)
  INTO out FROM allf a;
  RETURN jsonb_build_array(
    jsonb_build_object('code', 'site_code', 'header', 'Site ID', 'type', 'text', 'kind', 'site', 'required', true, 'derived', false),
    jsonb_build_object('code', 'site_name', 'header', 'Site Name', 'type', 'text', 'kind', 'info', 'required', false, 'derived', true),
    jsonb_build_object('code', 'region', 'header', 'Region', 'type', 'text', 'kind', 'info', 'required', false, 'derived', true),
    jsonb_build_object('code', 'scenario', 'header', 'Delivery Scenario', 'type', 'text', 'kind', 'info', 'required', false, 'derived', true)) || out;
END $function$;

CREATE OR REPLACE FUNCTION public.tpl_sync_all()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE rd record; tr record; tid text;
BEGIN
  -- door rule (9998/ARC-19, tighten only): the migration session, or a signed
  -- context naming a caller -- an actor (register-field triggers run inside the
  -- acting user's transaction) or a signed job. A bare session, and a signed
  -- context with neither actor nor job, are refused.
  IF NOT public.app_ctx_legacy()
     AND (public.app_ctx() IS NULL
          OR (public.app_actor() IS NULL
              AND coalesce(public.app_ctx_get('job_name'), '') = '')) THEN
    RAISE EXCEPTION 'tpl_sync_all: signed actor or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  FOR rd IN SELECT r.register_key, r.name_en, r.name_ar, r.module_key, r.sort_order FROM public.register_definitions r
            WHERE r.is_active AND r.enabled AND NOT EXISTS (SELECT 1 FROM public.template_definitions t WHERE t.register_key = r.register_key) ORDER BY r.sort_order, r.register_key COLLATE "C" LOOP
    tid := 'TPL-' || upper(replace(rd.register_key, '_', '-'));
    IF NOT EXISTS (SELECT 1 FROM public.template_definitions t WHERE t.template_id = tid) THEN
      INSERT INTO public.template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, sort_order)
      VALUES (tid, rd.name_en, rd.name_ar, rd.register_key, 'register', rd.register_key, rd.module_key, rd.sort_order);
    END IF;
  END LOOP;
  UPDATE public.template_definitions t SET is_active = (r.is_active AND r.enabled), updated_at = now()
    FROM public.register_definitions r WHERE t.register_key = r.register_key AND t.is_active IS DISTINCT FROM (r.is_active AND r.enabled);
  FOR tr IN SELECT x.template_id FROM public.template_definitions x
            ORDER BY CASE x.kind WHEN 'register' THEN 0 WHEN 'stream' THEN 1 ELSE 2 END, x.sort_order, x.template_id COLLATE "C" LOOP
    PERFORM public.tpl_sync(tr.template_id);
  END LOOP;
END $function$;

-- Convergent re-sync under the deterministic ordering (idempotent: a second
-- run issues no version). Fresh and upgrade both end on the same hash.
SELECT public.tpl_sync_all();
