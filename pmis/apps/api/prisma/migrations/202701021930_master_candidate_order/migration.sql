-- 202701021930_master_candidate_order: deterministic Master candidate order (ARC-05).
-- Mirror: db/sql/202701021930_master_candidate_order.sql (byte-identical).

-- ARC-05 catalogue determinism (same carrier, before merge): the Master
-- candidates aggregate in tpl_master_columns() ordered by task_code only.
-- One task mapped to a Master column in several streams (or several fields)
-- ties on task_code, so the candidate order -- and therefore the Master
-- field_set_hash -- depended on the planner's join order. A later
-- tpl_sync_all() could then issue a spurious template version (audit
-- template_version_issued, reason 'Master columns, tasks or register
-- fields changed') with no column change at all: fresh replay issued 2
-- more Master versions than upgrade replay (catalogue md5 differed in
-- audit_field_changes/audit_log/audit_log_chain/template_versions).
-- Order candidates by (task_code, field_key, stream) so the hash is a pure
-- function of the columns. Body is 0060 verbatim except that ORDER BY.
-- CREATE OR REPLACE preserves owner and grants.
CREATE OR REPLACE FUNCTION public.tpl_master_columns() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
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
    END) ORDER BY m.ord), '[]'::jsonb)
  INTO out FROM m LEFT JOIN mx x ON x.master_col = m.letter;
  RETURN out;
END $$;

-- Settle the current Master version on the deterministic hash at once, so
-- no later sync can flip it by candidate order alone.
SELECT public.tpl_sync_all();
