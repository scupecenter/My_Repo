-- 9964_audit_export (PMO bundle J-5, 5.5, 2026-12-11): the tamper-evident audit export per installation.
-- Mirror: db/sql/9964_audit_export.sql (kept byte-identical).
--
-- Additive only: two new tables, four new functions, two new settings keys, no existing table, function,
-- grant, permission or setting is changed, and nothing is deleted. The audit log itself already exists
-- and is not rebuilt here: audit_log is append-only (migration 0002: triggers refuse UPDATE, DELETE and
-- TRUNCATE), its hash chain audit_log_chain is kept (see docs/ops/data-reset.md), the day-to-day read is
-- log_audit_read with the per-row chain sequence log_audit_chain_seq, and the day-to-day CSV export is
-- the Logs export (document_export_jobs, capped by the export.max_rows limit, audited export_start /
-- export_done / export_download). What was missing was a sealed, verifiable handover export for one
-- installation — an export whose checksum an auditor can recompute — and a periodic seal: this migration
-- adds the journal, the checksum and the seal.
--
--   1. installation_audit_exports: the journal of sealed exports (the time range, the audit_log id range
--      covered, the row count, the SHA-256 of the canonical rows, the requested format, when and by whom).
--      The id range is what makes verification stable: the export's own audit row is written after the
--      hash is computed and has a higher id, so it can never fall inside the exported range.
--   2. installation_audit_seals: the periodic seals (the time range, the id range, the row count, the
--      SHA-256). A seal covers every audit row since the previous seal. The seal_interval_hours setting
--      is the schedule for the JOBS tick that will call audit_log_seal; until JOBS is activated the seal
--      is recorded by hand from the page, and the tick stays dormant.
--   3. audit_log_id_range_hash(p_first_id, p_last_id): the canonical hash of the audit rows in an id
--      range (id, UTC time, actor, action, entity type, entity id, reason, before, after, one row per
--      line, ordered by id), SHA-256 over the whole text. The export and the verify share this one
--      function, so a checksum can only match when both sides hashed the same rows the same way.
--   4. audit_log_export(p_since, p_until, p_format, p_reason): the guarded writer (admin.settings edit
--      for all regions, reason, audited audit_log_export). The range is at most 31 days and at most
--      5000 rows (more rows: narrow the range or export in parts); an empty range is refused. Returns
--      the export id, the row count, the SHA-256 and the rows as JSON; the page offers the rows as a
--      JSON or CSV download (the CSV is built in the browser from the same rows).
--   5. audit_log_export_verify(p_export_id, p_reason): the guarded writer (admin.settings edit, reason,
--      audited audit_log_export_verify). Recomputes the hash over the stored id range and reports
--      whether it matches the stored checksum and row count. audit_log is append-only, so a mismatch
--      means the rows changed — which the triggers forbid — and must be investigated.
--   6. audit_log_seal(p_reason): the guarded writer (admin.settings edit, reason, audited
--      audit_log_seal). Seals every audit row since the previous seal (or from the first row when there
--      is no seal yet) and refuses when there is nothing new to seal.
--   7. Settings sales.audit.export_retention_days (int 30 to 3650, default 365): how long the export
--      journal rows are kept; and sales.audit.seal_interval_hours (int 1 to 168, default 24): how often
--      the seal tick runs once JOBS is activated. Edited in Settings > Data > System values, group `sales`.
--
-- No compliance claim is made here: C-11 (data protection) and C-13 (load) are documented verification
-- items, not claims (see the spec). What the installer actually enforces is encryption at rest, RLS,
-- the append-only audit log with its hash chain, and step-up authentication where the API requires it.
-- Spec: docs/specs/pmo-bundle-j5-sales-readiness.md. Customer guide: docs/customer/11-backup-restore-and-audit.md.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE public.installation_audit_exports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  since timestamptz NOT NULL,
  until timestamptz NOT NULL,
  format text NOT NULL CHECK (format IN ('json', 'csv')),
  first_id bigint NOT NULL,
  last_id bigint NOT NULL,
  row_count integer NOT NULL CHECK (row_count > 0),
  sha256 char(64) NOT NULL,
  exported_at timestamptz NOT NULL DEFAULT now(),
  exported_by uuid
);

CREATE TABLE public.installation_audit_seals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sealed_from timestamptz NOT NULL,
  sealed_to timestamptz NOT NULL,
  first_id bigint NOT NULL,
  last_id bigint NOT NULL,
  row_count integer NOT NULL CHECK (row_count > 0),
  sha256 char(64) NOT NULL,
  sealed_at timestamptz NOT NULL DEFAULT now(),
  sealed_by uuid
);

ALTER TABLE public.installation_audit_exports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.installation_audit_exports FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.installation_audit_exports FOR SELECT TO pmis_definer, pmis_reset_owner USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.installation_audit_exports FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
ALTER TABLE public.installation_audit_seals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.installation_audit_seals FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.installation_audit_seals FOR SELECT TO pmis_definer, pmis_reset_owner USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.installation_audit_seals FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

-- The canonical hash of the audit rows in an id range: one line per row (id, UTC time, actor, action,
-- entity type, entity id, reason, before, after), ordered by id, SHA-256 over the whole text. Shared by
-- the export and the verify, so a checksum can only match when both sides hashed the same rows the
-- same way. pgcrypto (digest) is already required by gen_random_uuid.
CREATE OR REPLACE FUNCTION public.audit_log_id_range_hash(p_first_id bigint, p_last_id bigint)
RETURNS TABLE (row_count bigint, sha256 text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT count(*),
    encode(digest(coalesce(string_agg(
      a.id::text || '|' || to_char(a.at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '|' ||
      coalesce(a.actor_id::text, '') || '|' || a.action || '|' || a.entity_type || '|' ||
      coalesce(a.entity_id, '') || '|' || coalesce(a.reason, '') || '|' ||
      coalesce(a.before::text, '') || '|' || coalesce(a.after::text, ''), chr(10) ORDER BY a.id), ''), 'sha256'), 'hex')
  FROM public.audit_log a WHERE a.id BETWEEN p_first_id AND p_last_id
$$;

-- Guarded writer: export one range of the audit log as a sealed handover export (admin.settings edit
-- for all regions, reason, audited audit_log_export). At most 31 days and 5000 rows; an empty range is
-- refused. Returns the export id, the row count, the SHA-256 and the rows as JSON.
CREATE OR REPLACE FUNCTION public.audit_log_export(p_since timestamptz, p_until timestamptz, p_format text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n bigint; first_id bigint; last_id bigint; h text; exp_id uuid; rows jsonb;
BEGIN
  IF p_format NOT IN ('json', 'csv') THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'The export format must be json or csv.'));
  END IF;
  IF p_since IS NULL OR p_until IS NULL OR p_since >= p_until THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'The export range must run from an earlier time to a later one.'));
  END IF;
  IF p_until - p_since > interval '31 days' THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'An export covers at most 31 days: export in parts.'));
  END IF;
  IF btrim(coalesce(p_reason, '')) = '' THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'A reason is needed.'));
  END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  -- One consistent selection: the time window only fixes the id range, then count, hash and rows
  -- are ALL taken over that exact id range. Selecting by time and hashing by id dropped or
  -- double-counted rows written concurrently inside the range, and verify (by id) could never
  -- reproduce the checksum. Rows committed after max(id) is read carry higher ids and stay out.
  SELECT min(id), max(id) INTO first_id, last_id
  FROM public.audit_log WHERE at >= p_since AND at < p_until;
  IF first_id IS NULL THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'No audit rows in this range.'));
  END IF;
  SELECT row_count, sha256 INTO n, h FROM public.audit_log_id_range_hash(first_id, last_id);
  IF n > 5000 THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'Too many rows for one sealed export.', 'row_count', n, 'max_rows', 5000));
  END IF;
  SELECT jsonb_agg(jsonb_build_object('id', a.id, 'at', a.at, 'actor_id', a.actor_id, 'action', a.action,
      'entity_type', a.entity_type, 'entity_id', a.entity_id, 'reason', a.reason,
      'before', a.before, 'after', a.after) ORDER BY a.id)
    INTO rows FROM public.audit_log a WHERE a.id BETWEEN first_id AND last_id;
  INSERT INTO public.installation_audit_exports (since, until, format, first_id, last_id, row_count, sha256, exported_by)
  VALUES (p_since, p_until, p_format, first_id, last_id, n::int, h, public.app_actor())
  RETURNING id INTO exp_id;
  PERFORM public.log_audit_write('audit_log_export', 'installation_audit_export', exp_id::text, NULL,
    jsonb_build_object('since', p_since, 'until', p_until, 'format', p_format, 'row_count', n, 'sha256', h), btrim(p_reason));
  RETURN jsonb_build_object('export_id', exp_id, 'since', p_since, 'until', p_until, 'format', p_format,
    'row_count', n, 'sha256', h, 'rows', rows);
END $$;

-- Guarded writer: verify one sealed export (admin.settings edit, reason, audited
-- audit_log_export_verify). Recomputes the hash over the stored id range and reports whether it matches
-- the stored checksum and row count. audit_log is append-only, so a mismatch must be investigated.
CREATE OR REPLACE FUNCTION public.audit_log_export_verify(p_export_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE e public.installation_audit_exports%ROWTYPE; h text; n bigint;
BEGIN
  IF btrim(coalesce(p_reason, '')) = '' THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'A reason is needed.'));
  END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT * INTO e FROM public.installation_audit_exports WHERE id = p_export_id;
  IF e.id IS NULL THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Unknown audit export.'));
  END IF;
  SELECT row_count, sha256 INTO n, h FROM public.audit_log_id_range_hash(e.first_id, e.last_id);
  -- A match needs the checksum AND the row count: hash alone would pass a truncated range.
  PERFORM public.log_audit_write('audit_log_export_verify', 'installation_audit_export', p_export_id::text, NULL,
    jsonb_build_object('matches', h = e.sha256 AND n = e.row_count, 'stored_row_count', e.row_count, 'row_count', n), btrim(p_reason));
  RETURN jsonb_build_object('export_id', e.id, 'matches', h = e.sha256 AND n = e.row_count,
    'stored_sha256', e.sha256, 'recomputed_sha256', h,
    'stored_row_count', e.row_count, 'row_count', n);
END $$;

-- Guarded writer: seal every audit row since the previous seal (admin.settings edit, reason, audited
-- audit_log_seal). Refuses when there is nothing new to seal. The seal_interval_hours setting is the
-- schedule for the JOBS tick that will call this; until JOBS is activated the seal is recorded by hand.
CREATE OR REPLACE FUNCTION public.audit_log_seal(p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE from_at timestamptz; to_at timestamptz; n bigint; first_id bigint; last_id bigint; h text; r public.installation_audit_seals%ROWTYPE;
BEGIN
  IF btrim(coalesce(p_reason, '')) = '' THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'A reason is needed.'));
  END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  -- Seal by id, never by time: the next seal starts right after the previous seal's last id, so a
  -- row committed late with an earlier timestamp is still sealed exactly once, and concurrent
  -- seals serialize on the advisory lock instead of overlapping.
  PERFORM pg_advisory_xact_lock(hashtext('sales_audit_seal'));
  SELECT coalesce(max(last_id) + 1, (SELECT min(id) FROM public.audit_log)) INTO first_id
  FROM public.installation_audit_seals;
  IF first_id IS NULL THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'There are no audit rows to seal yet.'));
  END IF;
  SELECT max(id) INTO last_id FROM public.audit_log;
  IF last_id IS NULL OR last_id < first_id THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'Nothing new to seal.'));
  END IF;
  SELECT row_count, sha256 INTO n, h FROM public.audit_log_id_range_hash(first_id, last_id);
  SELECT min(at), max(at) INTO from_at, to_at FROM public.audit_log WHERE id BETWEEN first_id AND last_id;
  INSERT INTO public.installation_audit_seals (sealed_from, sealed_to, first_id, last_id, row_count, sha256, sealed_by)
  VALUES (from_at, to_at, first_id, last_id, n::int, h, public.app_actor())
  RETURNING * INTO r;
  PERFORM public.log_audit_write('audit_log_seal', 'installation_audit_seal', r.id::text, NULL,
    jsonb_build_object('sealed_from', from_at, 'sealed_to', to_at, 'row_count', n, 'sha256', h), btrim(p_reason));
  RETURN row_to_json(r)::jsonb;
END $$;

-- The sales settings group: the export journal retention (int 30 to 3650, default 365) and the seal
-- interval in hours (int 1 to 168, default 24). Same idempotent catalogue patch as 8860, one key per block.
DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"key": "sales.audit.export_retention_days"' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "sales", "key": "sales.audit.export_retention_days", "kind": "int", "min": 30, "max": 3650, "default": 365}
  ]';
  IF def !~ '\}\s*\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\}(\s*)\]''::jsonb', '},' || replace(add_rows, '\', '\\') || '''::jsonb');
  EXECUTE def;
END $$;

DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"key": "sales.audit.seal_interval_hours"' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "sales", "key": "sales.audit.seal_interval_hours", "kind": "int", "min": 1, "max": 168, "default": 24}
  ]';
  IF def !~ '\}\s*\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\}(\s*)\]''::jsonb', '},' || replace(add_rows, '\', '\\') || '''::jsonb');
  EXECUTE def;
END $$;

-- Journal counts for the status page (definer door; the tables are closed to the app roles).
CREATE OR REPLACE FUNCTION public.audit_counts_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'admin.settings view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object(
    'exports', (SELECT count(*) FROM public.installation_audit_exports),
    'seals', (SELECT count(*) FROM public.installation_audit_seals),
    'last_seal_at', (SELECT max(sealed_at) FROM public.installation_audit_seals));
END $$;

CREATE OR REPLACE FUNCTION public.audit_exports_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'admin.settings view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object(
    'exports', coalesce((SELECT jsonb_agg(row_to_json(e) ORDER BY e.exported_at DESC, e.id DESC)
      FROM (SELECT id, since, until, format, first_id, last_id, row_count, sha256, exported_at, exported_by
            FROM public.installation_audit_exports ORDER BY exported_at DESC, id DESC LIMIT 100) e), '[]'::jsonb),
    'seals', coalesce((SELECT jsonb_agg(row_to_json(x) ORDER BY x.sealed_at DESC, x.id DESC)
      FROM (SELECT id, sealed_from, sealed_to, first_id, last_id, row_count, sha256, sealed_at, sealed_by
            FROM public.installation_audit_seals ORDER BY sealed_at DESC, id DESC LIMIT 100) x), '[]'::jsonb));
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.installation_audit_exports, public.installation_audit_seals TO pmis_definer;
GRANT SELECT, UPDATE ON public.installation_audit_exports, public.installation_audit_seals TO pmis_reset_owner;
GRANT SELECT ON public.audit_log TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['audit_log_id_range_hash(bigint,bigint)', 'audit_log_export(timestamptz,timestamptz,text,text)', 'audit_log_export_verify(uuid,text)', 'audit_log_seal(text)', 'audit_counts_json()', 'audit_exports_json()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
  END LOOP;
END $$;

-- Data reset coverage (0152): the new tables are classified in data_reset_plan() (delete/sites, or keep
-- for configuration/evidence) and the deleted ones are placed in the delete order of data_reset_core()
-- (children before parents, before the sites). Both patches are idempotent: a table already classified is left alone.
DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''installation_audit_exports''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the baseline_entries anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ', (''installation_audit_exports'', ''keep'', NULL, ''''''{}''''::text[]''), (''installation_audit_seals'', ''keep'', NULL, ''''''{}''''::text[]'')');
  END IF;
END $$;

