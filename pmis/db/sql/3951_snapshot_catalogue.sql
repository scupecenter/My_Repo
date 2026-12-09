-- 3951_snapshot_catalogue: U-10, one catalogue of every snapshot the system keeps, a place for manual snapshots, and one "History as of" picker.
-- Mirror: db/sql/3951_snapshot_catalogue.sql (kept identical to apps/api/prisma/migrations/3951_snapshot_catalogue/migration.sql).
--   Step 1 (read only): snapshot_catalogue(kind, from, to, limit, offset) lists the snapshots of site_snapshots, progress_snapshots, dash_snapshot_runs, plan_freezes,
--          company_score_history, baseline_versions, document_record_snapshots, document_task_snapshots, ps_manual_plans and the new table below in one shape:
--          kind, scope, taken_at, taken_by, reason, source_table, ref, row_count. No source table is changed, moved or renamed; each keeps its own reader.
--   Step 2: one new table public.snapshots(id, kind, scope, taken_at, payload jsonb, reason, taken_by) for manual snapshots (kinds manual, settings, report).
--          Append only: no update (trigger), no delete grant except to the data reset owner, closed by row level security with no policy, reached only through the doors below.
--          snapshot_take(kind, scope, payload, reason) and snapshot_get(id): System Admin or admin.settings for every region, reason required, taking one is audited.
-- No new role and no new permission key. The data reset removes the rows with the KPI part. SAFE TO REPEAT.

CREATE TABLE IF NOT EXISTS public.snapshots (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind      text NOT NULL CHECK (kind IN ('manual', 'settings', 'report')),
  scope     text NOT NULL CHECK (char_length(btrim(scope)) BETWEEN 1 AND 200),
  taken_at  timestamptz NOT NULL DEFAULT now(),
  payload   jsonb NOT NULL CHECK (octet_length(payload::text) <= 2000000),
  reason    text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 1000),
  taken_by  uuid REFERENCES public.users (id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS snapshots_kind_taken ON public.snapshots (kind, taken_at DESC);
COMMENT ON TABLE public.snapshots IS '3951: manual snapshots (U-10 step 2). Append only. Written and read only through snapshot_take / snapshot_get.';

CREATE OR REPLACE FUNCTION public.snapshots_append_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  RAISE EXCEPTION 'snapshots are append only' USING ERRCODE = 'check_violation';
END $$;
DROP TRIGGER IF EXISTS snapshots_append_only ON public.snapshots;
CREATE TRIGGER snapshots_append_only BEFORE UPDATE ON public.snapshots FOR EACH ROW EXECUTE FUNCTION public.snapshots_append_only();

ALTER TABLE public.snapshots ENABLE ROW LEVEL SECURITY;   -- closed to the application roles (no policy for them); only the definer functions below read or write it
ALTER TABLE public.snapshots FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    DROP POLICY IF EXISTS rls_definer ON public.snapshots;
    CREATE POLICY rls_definer ON public.snapshots FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;
GRANT SELECT, INSERT ON public.snapshots TO pmis_definer;
GRANT SELECT ON public.site_snapshots, public.progress_snapshots, public.dash_snapshot_runs, public.plan_freezes, public.company_score_history,
  public.baseline_versions, public.baseline_entries, public.document_record_snapshots, public.document_task_snapshots, public.ps_manual_plans, public.users TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN REVOKE ALL ON public.snapshots FROM pmis_app; END IF;
END $$;

-- Step 1: the catalogue. Counts are rows inside the snapshot; ref is the key the source reader takes (a date, an id, a version, a period).
CREATE OR REPLACE FUNCTION public.snapshot_catalogue(p_kind text DEFAULT NULL, p_from date DEFAULT NULL, p_to date DEFAULT NULL, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0)
RETURNS TABLE (kind text, scope text, taken_at timestamptz, taken_by text, reason text, source_table text, ref text, row_count bigint, total bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 500 THEN p_limit := 100; END IF;
  IF p_offset IS NULL OR p_offset < 0 THEN p_offset := 0; END IF;
  RETURN QUERY
  WITH s AS (
    SELECT 'site_snapshot'::text AS kind, 'all sites'::text AS scope, max(x.created_at) AS taken_at, NULL::text AS taken_by, 'daily snapshot'::text AS reason,
           'site_snapshots'::text AS source_table, x.snapshot_date::text AS ref, count(*)::bigint AS row_count
      FROM public.site_snapshots x GROUP BY x.snapshot_date
    UNION ALL
    SELECT 'progress', 'weight set ' || left(x.weight_set_id::text, 8), max(x.created_at), NULL, 'progress snapshot', 'progress_snapshots', x.snapshot_date::text || '/' || x.weight_set_id::text, count(*)
      FROM public.progress_snapshots x GROUP BY x.snapshot_date, x.weight_set_id
    UNION ALL
    SELECT 'dash_run', x.kind, x.taken_at, NULL, x.source, 'dash_snapshot_runs', x.snapshot_date::text || '/' || x.kind, x.sites::bigint
      FROM public.dash_snapshot_runs x
    UNION ALL
    SELECT 'plan_freeze', x.label || CASE WHEN x.removed_at IS NULL THEN '' ELSE ' (removed)' END, x.frozen_at, (SELECT u.display_name FROM public.users u WHERE u.id = x.frozen_by), x.note, 'plan_freezes', x.id::text, x.row_count::bigint
      FROM public.plan_freezes x
    UNION ALL
    SELECT 'company_score', 'companies', max(x.frozen_at), NULL, 'monthly score freeze', 'company_score_history', to_char(x.period, 'YYYY-MM'), count(*)
      FROM public.company_score_history x GROUP BY x.period
    UNION ALL
    SELECT 'baseline', 'v' || x.version || ' (' || x.status || ')' || coalesce(' ' || x.label, ''), coalesce(x.approved_at, x.created_at),
           (SELECT u.display_name FROM public.users u WHERE u.id = x.approved_by), NULL, 'baseline_versions', x.id::text,
           (SELECT count(*) FROM public.baseline_entries e WHERE e.version_id = x.id)
      FROM public.baseline_versions x
    UNION ALL
    SELECT 'document_record', 'document records', max(x.taken_at), NULL, 'document snapshot', 'document_record_snapshots', 'all', count(*) FROM public.document_record_snapshots x HAVING count(*) > 0
    UNION ALL
    SELECT 'document_task', 'document tasks', max(x.taken_at), NULL, 'document snapshot', 'document_task_snapshots', 'all', count(*) FROM public.document_task_snapshots x HAVING count(*) > 0
    UNION ALL
    SELECT 'manual_plan', x.item_code || ' v' || x.version, x.created_at, (SELECT u.display_name FROM public.users u WHERE u.id = x.entered_by), x.reason, 'ps_manual_plans', x.id::text, jsonb_array_length(x.points)::bigint
      FROM public.ps_manual_plans x
    UNION ALL
    SELECT 'manual', x.kind || ': ' || x.scope, x.taken_at, (SELECT u.display_name FROM public.users u WHERE u.id = x.taken_by), x.reason, 'snapshots', x.id::text, 1
      FROM public.snapshots x
  )
  SELECT s.kind, s.scope, s.taken_at, s.taken_by, s.reason, s.source_table, s.ref, s.row_count, count(*) OVER ()
    FROM s
   WHERE (p_kind IS NULL OR s.kind = p_kind)
     AND (p_from IS NULL OR s.taken_at::date >= p_from)
     AND (p_to IS NULL OR s.taken_at::date <= p_to)
   ORDER BY s.taken_at DESC NULLS LAST, s.kind, s.ref
   LIMIT p_limit OFFSET p_offset;
END $$;

-- Step 2: take one snapshot (System Admin or an all-regions settings delegate). The payload is a JSON object of at most 2 MB; the reason is required; audited.
CREATE OR REPLACE FUNCTION public.admin_snapshot_take(p_kind text, p_scope text, p_payload jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_id uuid; v_at timestamptz;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_kind IS NULL OR p_kind NOT IN ('manual', 'settings', 'report') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind', 'invalid', 'One of manual, settings, report.')));
  END IF;
  IF p_scope IS NULL OR char_length(btrim(p_scope)) NOT BETWEEN 1 AND 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/scope', 'invalid', 'A scope of 1 to 200 characters.')));
  END IF;
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' OR octet_length(p_payload::text) > 2000000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/payload', 'invalid', 'A JSON object of at most 2 MB.')));
  END IF;
  INSERT INTO public.snapshots (kind, scope, payload, reason, taken_by) VALUES (p_kind, btrim(p_scope), p_payload, btrim(p_reason), public.app_actor()) RETURNING id, taken_at INTO v_id, v_at;
  PERFORM public.log_audit_write('snapshot_take', 'snapshot', v_id::text, NULL, jsonb_build_object('kind', p_kind, 'scope', btrim(p_scope), 'bytes', octet_length(p_payload::text)), btrim(p_reason));
  RETURN jsonb_build_object('id', v_id, 'taken_at', v_at);
END $$;

CREATE OR REPLACE FUNCTION public.snapshot_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT jsonb_build_object('id', x.id, 'kind', x.kind, 'scope', x.scope, 'taken_at', x.taken_at, 'taken_by', (SELECT u.display_name FROM public.users u WHERE u.id = x.taken_by), 'reason', x.reason, 'payload', x.payload)
    INTO r FROM public.snapshots x WHERE x.id = p_id;
  IF r IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('what', 'snapshot')); END IF;
  RETURN r;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['snapshot_catalogue(text,date,date,integer,integer)', 'admin_snapshot_take(text,text,jsonb,text)', 'snapshot_get(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.snapshot_catalogue(text,date,date,integer,integer), public.admin_snapshot_take(text,text,jsonb,text), public.snapshot_get(uuid) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): manual snapshots are copies of project data, so they go with the KPI part like progress_snapshots (DELETE, part kpi). Patched in place, idempotently (1181 pattern).
DO $$
DECLARE def text;
  anchor text := '(''progress_snapshots'', ''delete'', ''kpi'', ''ARRAY[''''kpi'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''snapshots''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the anchor progress_snapshots was not found'; END IF;
    def := replace(def, anchor, anchor || ', (''snapshots'', ''delete'', ''kpi'', ''ARRAY[''''kpi'''']'')');
    EXECUTE def;
  END IF;
END $$;
DO $$
DECLARE r record; def text; marker text := '''baseline_entries'', ''baseline_versions'','; hit int := 0;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position(marker IN def) > 0 THEN
      hit := hit + 1;
      IF position('''snapshots'', ' IN def) = 0 THEN
        EXECUTE regexp_replace(def, marker, '''snapshots'', ' || marker);
      END IF;
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: the baseline_entries entry was not found'; END IF;
END $$;
GRANT SELECT, DELETE ON public.snapshots TO pmis_reset_owner;
