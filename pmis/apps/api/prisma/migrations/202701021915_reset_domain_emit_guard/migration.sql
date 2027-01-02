-- 202701021915_reset_domain_emit_guard: the domain emitters of 12735
-- enqueue one automation_event_outbox row per deleted register record /
-- movement line. Inside a running data reset those deletes are the reset
-- itself, not domain occurrences: the outbox is a LOG/KEEP table, so the
-- reset strict KEEP count rolled the whole reset back (main 80641ec3,
-- API shard 1: automation_event_outbox 0 -> 16). Both emitters are
-- re-declared whole (12735 body verbatim) with one added first line:
-- return at once while data_reset_deleting(). Outside a reset nothing
-- changes; no row deleted, no KEEP check weakened, no test changed.
-- CREATE OR REPLACE preserves owner and grants.
-- Mirror: db/sql/202701021915_reset_domain_emit_guard.sql (byte-identical).
-- The contract of the reset is docs/ops/data-reset.md.

SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.automation_register_domain_emit() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record; ev text; occ text;
BEGIN
  -- reset_domain_emit_guard_20270102: a reset delete is not a domain occurrence.
  IF public.data_reset_deleting() THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF;
  r := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  ev := CASE
    WHEN r.register_key ~* '(^|_)snags?(_|$)' THEN 'snag.' || lower(TG_OP)
    WHEN r.register_key ~* '(^|_)pac(_|$)' THEN 'custody.pac_' || lower(TG_OP)
    WHEN r.register_key ~* '(^|_)fac(_|$)' THEN 'custody.fac_' || lower(TG_OP)
    WHEN r.register_key ~* '(^|_)(dlp|warranty)(_|$)'
      THEN 'custody.dlp_' || lower(TG_OP)
    WHEN r.register_key ~* '(^|_)(custody|advance)(_|$)'
      THEN 'custody.' || lower(TG_OP)
    ELSE NULL END;
  IF ev IS NULL AND TG_OP <> 'DELETE' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  ev := coalesce(ev, 'register.deleted');
  occ := 'domain:' || r.register_key || ':' || r.entity_id::text || ':'
         || lower(TG_OP) || ':'
         || floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint::text;
  BEGIN
    PERFORM public.queue_enqueue('automation', ev,
      jsonb_build_object('register_key', r.register_key, 'entity_id', r.entity_id,
        'record_id', r.id, 'state', r.state, 'site_id', r.site_id,
        'region_id', r.region_id, 'op', lower(TG_OP), 'occurrence_key', occ),
      occ, NULL, 5, 'register');
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'domain emit % % failed: %', r.register_key, TG_OP, SQLERRM;
  END;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

CREATE OR REPLACE FUNCTION public.automation_warehouse_emit() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE occ text;
BEGIN
  -- reset_domain_emit_guard_20270102: a reset delete is not a domain occurrence.
  IF public.data_reset_deleting() THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF;
  occ := 'warehouse:movement:' || coalesce(NEW.movement_id, OLD.movement_id)::text
         || ':' || lower(TG_OP) || ':'
         || floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint::text;
  BEGIN
    PERFORM public.queue_enqueue('automation', 'warehouse.movement_changed',
      jsonb_build_object('movement_id', coalesce(NEW.movement_id, OLD.movement_id),
        'op', lower(TG_OP), 'occurrence_key', occ), occ, NULL, 5, 'warehouse');
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'warehouse emit failed: %', SQLERRM;
  END;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('data_reset_domain_emit_guard_applied', 'workflow', NULL,
        jsonb_build_object('emitters', jsonb_build_array('automation_register_domain_emit', 'automation_warehouse_emit'),
                           'guard', 'return at once while data_reset_deleting(); outside a reset unchanged'),
        'Data reset: domain emitters do not enqueue outbox events for reset deletes (migration 202701021915).');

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
