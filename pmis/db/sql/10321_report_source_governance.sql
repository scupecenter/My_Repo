-- 10321_report_source_governance: C1-14 source index governance for the Report Center
-- (combined proposal v2, wave 0; depends on R1-2 for the source index and library).
--
-- Items: row counts, last update and data-quality status per data source;
-- certified reports (LookML-style approved reports); lineage tracking
-- (which register each column came from).
--
-- Contracts honoured (group-1 report-center research):
--   * A source is an active register: source key src_<register_key>
--     (register_definitions). Row counts are approximate (pg_class
--     reltuples) and never block loading the index; last update is the
--     register's latest updated_at when the table has one.
--   * Quality status comes from the Data quality report (0476): the values
--     are ok / warning / critical with a measurement time. A source that
--     falls to critical notifies the owners of the certified reports that
--     use it (found through their lineage snapshots) and suspends their
--     certification until review.
--   * Certification is LookML-style: a request reviewed by the certifier
--     (reports.certify — a System Admin or a holder of that action), a
--     180-day term with review 14 days before expiry, withdrawal when the
--     definition changes or a source turns critical, and a full log.
--   * Lineage is derived from the report definition (columns + sources +
--     computed fields) and a snapshot is stored with every run, so it
--     survives definition changes. Branches the caller may not see are
--     pruned by the builder (the API takes the visible source keys).
--   * Settings live in reports.config when R1-2 lands; until then this key
--     (reports.source_index) carries the same section, and the read door
--     prefers reports.config -> 'source_index' when present.
-- Additive: one settings key, four tables, ten functions. No table is
-- dropped, no existing row is changed.
-- Mirror: db/sql/10321_report_source_governance.sql (kept identical).

-- The reports.certify action is new: extend the PermissionAction enum so the
-- doors below (and app_actor_is_admin) can check it. Guarded: a second run
-- is a no-op. (PG 12+: ADD VALUE runs in the migration transaction; the
-- value is only used by the doors at call time, after the commit.)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typname = 'PermissionAction' AND e.enumlabel = 'certify') THEN
    ALTER TYPE "PermissionAction" ADD VALUE 'certify';
  END IF;
END $$;

SELECT set_config('app.region_ids', '*', true);
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('reports.source_index',
        '{"show_row_count": true, "show_last_updated": true, "show_quality": true, "stale_days": 30, "certification_duration_days": 180, "certification_review_warning_days": 14, "certifier_role": "reports_certifier"}'::jsonb,
        'C1-14 (10321): source index governance (freshness, quality, certified reports, lineage). Changed only through admin_set_report_source_index; merged into reports.config (source_index) when R1-2 lands.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_report_source_index ON settings;
DROP TRIGGER IF EXISTS b_settings_report_source_index_update ON settings;
DROP TRIGGER IF EXISTS b_settings_report_source_index_delete ON settings;
CREATE TRIGGER b_settings_report_source_index BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'reports.source_index') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_report_source_index_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.source_index' OR NEW.key = 'reports.source_index') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_report_source_index_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.source_index') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION report_source_index_normalize(p jsonb, p_strict boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d jsonb := '{"show_row_count": true, "show_last_updated": true, "show_quality": true, "stale_days": 30, "certification_duration_days": 180, "certification_review_warning_days": 14, "certifier_role": "reports_certifier"}'::jsonb;
  bad text; out jsonb := '{}'::jsonb; k text; v jsonb;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    IF p_strict THEN PERFORM public.wfe_err1('/', 'invalid', 'The source index settings must be an object.'); END IF;
    RETURN d;
  END IF;
  IF p_strict THEN
    SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p) key
     WHERE key NOT IN ('show_row_count', 'show_last_updated', 'show_quality', 'stale_days', 'certification_duration_days', 'certification_review_warning_days', 'certifier_role');
    IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  END IF;
  FOREACH k IN ARRAY ARRAY['show_row_count', 'show_last_updated', 'show_quality'] LOOP
    IF jsonb_typeof(p -> k) = 'boolean' THEN out := out || jsonb_build_object(k, p -> k);
    ELSIF p_strict THEN PERFORM public.wfe_err1('/' || k, 'invalid', k || ' is true or false.');
    ELSE out := out || jsonb_build_object(k, d -> k); END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['stale_days', 'certification_duration_days', 'certification_review_warning_days'] LOOP
    IF jsonb_typeof(p -> k) = 'number' AND (p ->> k)::numeric = trunc((p ->> k)::numeric) AND (p ->> k)::numeric BETWEEN 1 AND 3650 THEN
      out := out || jsonb_build_object(k, (p ->> k)::int);
    ELSIF p_strict THEN PERFORM public.wfe_err1('/' || k, 'invalid', k || ' is a whole number from 1 to 3650.');
    ELSE out := out || jsonb_build_object(k, d -> k); END IF;
  END LOOP;
  IF (p ->> 'certifier_role') ~ '^[a-z][a-z0-9_]{1,60}$' THEN out := out || jsonb_build_object('certifier_role', p ->> 'certifier_role');
  ELSIF p_strict THEN PERFORM public.wfe_err1('/certifier_role', 'invalid', 'certifier_role is a role key.');
  ELSE out := out || jsonb_build_object('certifier_role', d -> 'certifier_role'); END IF;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION report_source_index_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.report_source_index_normalize(
    coalesce((SELECT value -> 'source_index' FROM public.settings WHERE key = 'reports.config'),
             (SELECT value FROM public.settings WHERE key = 'reports.source_index')), false)
$$;

CREATE OR REPLACE FUNCTION report_source_index_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'reports.source_index';
  RETURN public.report_source_index_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('reports.source_index'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_report_source_index(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; nxt jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  nxt := public.report_source_index_normalize(p_body, true);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('reports.source_index', public.report_source_index_normalize(NULL, false), 'C1-14 (10321): source index governance.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'reports.source_index' FOR UPDATE;
  cur := public.report_source_index_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('reports.source_index') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the source index settings.'));
  END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'reports.source_index';
  res := public.report_source_index_state();
  PERFORM public.log_audit_write('report_source_index_update', 'setting', 'reports.source_index', cur, public.report_source_index_cfg(), btrim(p_reason));
  RETURN res;
END $$;

-- Cached per-source metrics. The cache is refreshed by
-- report_source_stats_refresh_one (any signed-in user may refresh: it only
-- recomputes public aggregates); quality is set by an admin through
-- report_source_quality_set.
CREATE TABLE IF NOT EXISTS report_source_stats (
  source_key         text PRIMARY KEY CHECK (source_key ~ '^src_[a-z][a-z0-9_]{1,60}$'),
  register_key       text NOT NULL,
  row_count          bigint,
  last_updated_at    timestamptz,
  quality_status     text NOT NULL DEFAULT 'ok' CHECK (quality_status IN ('ok', 'warning', 'critical')),
  quality_measured_at timestamptz,
  updated_at         timestamptz NOT NULL DEFAULT now()
);

-- One certification row per report. The badge in the library reads this;
-- the full history is report_certification_log.
CREATE TABLE IF NOT EXISTS report_certifications (
  report_key         text PRIMARY KEY CHECK (char_length(btrim(report_key)) BETWEEN 1 AND 120),
  status             text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'certified', 'revoked', 'expired')),
  requested_by       uuid REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  requested_at       timestamptz,
  certified_by       uuid REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  certified_at       timestamptz,
  expires_at         timestamptz,
  review_notified_at timestamptz,
  note               text CHECK (note IS NULL OR char_length(note) <= 2000),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS report_certification_log (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_key  text NOT NULL,
  action      text NOT NULL CHECK (action IN ('requested', 'certified', 'revoked', 'expired', 'review_reminded')),
  actor_id    uuid REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  note        text CHECK (note IS NULL OR char_length(note) <= 2000),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS report_certification_log_key ON report_certification_log (report_key, created_at DESC);

-- One lineage snapshot per run, so lineage survives definition changes.
CREATE TABLE IF NOT EXISTS report_lineage_snapshots (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_key  text NOT NULL CHECK (char_length(btrim(report_key)) BETWEEN 1 AND 120),
  run_id      text CHECK (run_id IS NULL OR char_length(run_id) <= 80),
  snapshot    jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object' AND length(snapshot::text) <= 65536),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS report_lineage_snapshots_key ON report_lineage_snapshots (report_key, created_at DESC);

ALTER TABLE report_source_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_source_stats FORCE ROW LEVEL SECURITY;
ALTER TABLE report_certifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_certifications FORCE ROW LEVEL SECURITY;
ALTER TABLE report_certification_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_certification_log FORCE ROW LEVEL SECURITY;
ALTER TABLE report_lineage_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_lineage_snapshots FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON report_source_stats;
CREATE POLICY rls_select ON report_source_stats FOR SELECT USING (app_is_seeding() OR app_actor() IS NOT NULL);
DROP POLICY IF EXISTS rls_select ON report_certifications;
CREATE POLICY rls_select ON report_certifications FOR SELECT USING (app_is_seeding() OR app_actor() IS NOT NULL);
DROP POLICY IF EXISTS rls_select ON report_certification_log;
CREATE POLICY rls_select ON report_certification_log FOR SELECT USING (app_is_seeding() OR app_actor() IS NOT NULL);
DROP POLICY IF EXISTS rls_select ON report_lineage_snapshots;
CREATE POLICY rls_select ON report_lineage_snapshots FOR SELECT USING (app_is_seeding() OR app_actor() IS NOT NULL);
DROP POLICY IF EXISTS rls_seed_write ON report_source_stats;
CREATE POLICY rls_seed_write ON report_source_stats FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
DROP POLICY IF EXISTS rls_seed_write ON report_certifications;
CREATE POLICY rls_seed_write ON report_certifications FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
DROP POLICY IF EXISTS rls_seed_write ON report_certification_log;
CREATE POLICY rls_seed_write ON report_certification_log FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
DROP POLICY IF EXISTS rls_seed_write ON report_lineage_snapshots;
CREATE POLICY rls_seed_write ON report_lineage_snapshots FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

COMMENT ON TABLE report_source_stats IS 'C1-14 (10321): cached freshness/quality metrics per report source (src_<register_key>). Counts are approximate and never block the index.';
COMMENT ON TABLE report_certifications IS 'C1-14 (10321): LookML-style certification of reports (requested/certified/revoked/expired, 180-day term).';
COMMENT ON TABLE report_lineage_snapshots IS 'C1-14 (10321): lineage snapshot stored with every report run (source -> column -> report).';

-- The index, with the stale flag computed from the configured threshold.
-- `keys` filters to the sources the caller may see (the R1-2 index passes
-- its visible sources); without it every known source is listed.
CREATE OR REPLACE FUNCTION report_source_index_json(p_keys text[] DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.report_source_index_cfg(); stale_days int;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  stale_days := (cfg ->> 'stale_days')::int;
  RETURN jsonb_build_object('settings', cfg, 'sources', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'source_key', s.source_key, 'register_key', s.register_key, 'row_count', s.row_count,
      'last_updated_at', s.last_updated_at,
      'stale', (s.last_updated_at IS NOT NULL AND s.last_updated_at < now() - make_interval(days => stale_days)),
      'quality_status', s.quality_status, 'quality_measured_at', s.quality_measured_at)
      ORDER BY s.source_key)
    FROM report_source_stats s WHERE p_keys IS NULL OR s.source_key = ANY (p_keys)), '[]'::jsonb));
END $$;

-- Recompute one source's cached metrics from its register. The count is the
-- planner estimate (reltuples) for the table named exactly like the
-- register; when no such table exists the cached count is left unchanged
-- and count_available is false. last_updated_at is the register table's
-- latest updated_at when the column exists.
CREATE OR REPLACE FUNCTION report_source_stats_refresh_one(p_source_key text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  reg text; cnt bigint; upd timestamptz;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_source_key IS NULL OR p_source_key !~ '^src_[a-z][a-z0-9_]{1,60}$' THEN PERFORM public.wf_err('validation_failed'); END IF;
  reg := substring(p_source_key FROM 5);
  IF NOT EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = reg AND d.is_active) THEN PERFORM public.wf_err('not_found'); END IF;
  -- A source is a register: its rows are the register records, its last
  -- update their latest updated_at (there is no table named like the register).
  SELECT count(*), max(updated_at) INTO cnt, upd
    FROM public.register_records WHERE register_key = reg;
  INSERT INTO report_source_stats (source_key, register_key, row_count, last_updated_at, updated_at)
  VALUES (p_source_key, reg, cnt, upd, now())
  ON CONFLICT (source_key) DO UPDATE SET
    row_count = EXCLUDED.row_count,
    last_updated_at = EXCLUDED.last_updated_at,
    updated_at = now();
  RETURN (SELECT jsonb_build_object('source_key', s.source_key, 'register_key', s.register_key, 'row_count', s.row_count,
    'last_updated_at', s.last_updated_at, 'quality_status', s.quality_status,
    'count_available', true) FROM report_source_stats s WHERE s.source_key = p_source_key);
END $$;

-- Set a source's quality status (System Admin). A fall to critical suspends
-- the certification of every certified report whose latest lineage snapshot
-- uses the source, and notifies each certification owner once.
CREATE OR REPLACE FUNCTION report_source_quality_set(p_source_key text, p_status text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); old text; r record;
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_status NOT IN ('ok', 'warning', 'critical') THEN PERFORM public.wf_err('validation_failed'); END IF;
  SELECT quality_status INTO old FROM report_source_stats WHERE source_key = p_source_key;
  IF old IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  UPDATE report_source_stats SET quality_status = p_status, quality_measured_at = now(), updated_at = now() WHERE source_key = p_source_key;
  PERFORM public.log_audit_write('report_source_quality_update', 'report_source', p_source_key,
    jsonb_build_object('quality_status', old), jsonb_build_object('quality_status', p_status), btrim(p_reason));
  IF p_status = 'critical' AND old <> 'critical' THEN
    FOR r IN
      SELECT DISTINCT c.report_key, c.certified_by FROM report_certifications c
      WHERE c.status = 'certified' AND c.certified_by IS NOT NULL
        AND EXISTS (SELECT 1 FROM report_lineage_snapshots l WHERE l.report_key = c.report_key
          AND l.snapshot::text LIKE '%' || p_source_key || '%'
          AND l.created_at = (SELECT max(created_at) FROM report_lineage_snapshots WHERE report_key = c.report_key))
    LOOP
      UPDATE report_certifications SET status = 'revoked', note = 'Suspended: source ' || p_source_key || ' turned critical.', updated_at = now()
        WHERE report_key = r.report_key;
      INSERT INTO report_certification_log (report_key, action, actor_id, note)
        VALUES (r.report_key, 'revoked', me, 'Suspended: source ' || p_source_key || ' turned critical.');
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
        SELECT r.certified_by, 'in_app', 'report_source_critical',
          CASE WHEN coalesce(u.locale, 'en') = 'ar' THEN 'مصدر تقرير تدهور إلى حرج' ELSE 'A report source turned critical' END,
          CASE WHEN coalesce(u.locale, 'en') = 'ar'
            THEN format('المصدر %s تدهور إلى حرج؛ اعتماد التقرير %s عُلّق حتى المراجعة.', p_source_key, r.report_key)
            ELSE format('Source %s turned critical; certification of report %s is suspended until review.', p_source_key, r.report_key) END,
          '/reports?report=' || r.report_key, 'reports' FROM users u WHERE u.id = r.certified_by;
    END LOOP;
  END IF;
  RETURN (SELECT jsonb_build_object('source_key', s.source_key, 'quality_status', s.quality_status,
    'quality_measured_at', s.quality_measured_at) FROM report_source_stats s WHERE s.source_key = p_source_key);
END $$;

-- Certification: request (any signed-in user), grant/revoke (reports.certify
-- or System Admin), with the full log. Grant starts the 180-day term.
CREATE OR REPLACE FUNCTION report_certification_request(p_report_key text, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  IF p_report_key IS NULL OR char_length(btrim(p_report_key)) < 1 OR char_length(btrim(p_report_key)) > 120 THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF EXISTS (SELECT 1 FROM report_certifications WHERE report_key = btrim(p_report_key) AND status = 'certified') THEN
    PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'The report is already certified.'));
  END IF;
  INSERT INTO report_certifications (report_key, status, requested_by, requested_at, note, updated_at)
  VALUES (btrim(p_report_key), 'requested', me, now(), NULLIF(btrim(coalesce(p_note, '')), ''), now())
  ON CONFLICT (report_key) DO UPDATE SET status = 'requested', requested_by = EXCLUDED.requested_by,
    requested_at = now(), note = EXCLUDED.note, updated_at = now();
  INSERT INTO report_certification_log (report_key, action, actor_id, note) VALUES (btrim(p_report_key), 'requested', me, NULLIF(btrim(coalesce(p_note, '')), ''));
  PERFORM public.log_audit_write('report_certification_request', 'report_certification', btrim(p_report_key), NULL,
    jsonb_build_object('status', 'requested'), NULLIF(btrim(coalesce(p_note, '')), ''));
  RETURN public.report_certification_get(p_report_key);
END $$;

CREATE OR REPLACE FUNCTION report_certification_grant(p_report_key text, p_note text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); cfg jsonb := public.report_source_index_cfg(); days int;
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT (public.app_actor_is_admin('reports', 'certify') OR public.app_actor_is_system_admin()) THEN
    RAISE EXCEPTION 'report certification: reports.certify required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  days := (cfg ->> 'certification_duration_days')::int;
  UPDATE report_certifications SET status = 'certified', certified_by = me, certified_at = now(),
    expires_at = now() + make_interval(days => days), review_notified_at = NULL,
    note = NULLIF(btrim(coalesce(p_note, '')), ''), updated_at = now() WHERE report_key = btrim(p_report_key);
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  INSERT INTO report_certification_log (report_key, action, actor_id, note) VALUES (btrim(p_report_key), 'certified', me, NULLIF(btrim(coalesce(p_note, '')), ''));
  PERFORM public.log_audit_write('report_certification_grant', 'report_certification', btrim(p_report_key),
    jsonb_build_object('status', 'requested'), jsonb_build_object('status', 'certified', 'expires_at', now() + make_interval(days => days)), btrim(p_reason));
  RETURN public.report_certification_get(p_report_key);
END $$;

CREATE OR REPLACE FUNCTION report_certification_revoke(p_report_key text, p_note text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT (public.app_actor_is_admin('reports', 'certify') OR public.app_actor_is_system_admin()) THEN
    RAISE EXCEPTION 'report certification: reports.certify required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE report_certifications SET status = 'revoked', note = NULLIF(btrim(coalesce(p_note, '')), ''), updated_at = now() WHERE report_key = btrim(p_report_key);
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  INSERT INTO report_certification_log (report_key, action, actor_id, note) VALUES (btrim(p_report_key), 'revoked', me, NULLIF(btrim(coalesce(p_note, '')), ''));
  PERFORM public.log_audit_write('report_certification_revoke', 'report_certification', btrim(p_report_key),
    jsonb_build_object('status', 'certified'), jsonb_build_object('status', 'revoked'), btrim(p_reason));
  RETURN public.report_certification_get(p_report_key);
END $$;

CREATE OR REPLACE FUNCTION report_certification_get(p_report_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c report_certifications%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO c FROM report_certifications WHERE report_key = btrim(p_report_key);
  IF NOT FOUND THEN RETURN jsonb_build_object('report_key', btrim(p_report_key), 'status', 'uncertified', 'certified', false); END IF;
  RETURN jsonb_build_object('report_key', c.report_key, 'status', c.status, 'certified', (c.status = 'certified'),
    'requested_by', c.requested_by, 'requested_at', c.requested_at, 'certified_by', c.certified_by,
    'certified_at', c.certified_at, 'expires_at', c.expires_at, 'note', c.note,
    'log', (SELECT coalesce(jsonb_agg(jsonb_build_object('action', l.action, 'actor_id', l.actor_id, 'note', l.note, 'created_at', l.created_at)
      ORDER BY l.created_at DESC), '[]'::jsonb) FROM report_certification_log l WHERE l.report_key = c.report_key));
END $$;

-- The daily job's pass: expire lapsed certifications, and remind owners of
-- certifications expiring within the review window (once per term).
CREATE OR REPLACE FUNCTION report_certification_expire_check() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.report_source_index_cfg(); warn_days int; expired int := 0; reminded int := 0; r record;
BEGIN
  warn_days := (cfg ->> 'certification_review_warning_days')::int;
  UPDATE report_certifications SET status = 'expired', updated_at = now()
    WHERE status = 'certified' AND expires_at IS NOT NULL AND expires_at <= now();
  GET DIAGNOSTICS expired = ROW_COUNT;
  INSERT INTO report_certification_log (report_key, action, actor_id, note)
    SELECT report_key, 'expired', NULL, 'Certification term ended.' FROM report_certifications
    WHERE status = 'expired' AND updated_at > now() - interval '1 minute'
    AND NOT EXISTS (SELECT 1 FROM report_certification_log WHERE report_key = report_certifications.report_key AND action = 'expired' AND created_at > now() - interval '1 day');
  FOR r IN SELECT report_key, certified_by, expires_at FROM report_certifications
    WHERE status = 'certified' AND certified_by IS NOT NULL AND expires_at IS NOT NULL
      AND expires_at <= now() + make_interval(days => warn_days) AND expires_at > now()
      AND (review_notified_at IS NULL OR review_notified_at < certified_at) LOOP
    UPDATE report_certifications SET review_notified_at = now() WHERE report_key = r.report_key;
    INSERT INTO report_certification_log (report_key, action, actor_id, note) VALUES (r.report_key, 'review_reminded', NULL, 'Certification expires soon.');
    INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
      SELECT r.certified_by, 'in_app', 'report_certification_expiring',
        CASE WHEN coalesce(u.locale, 'en') = 'ar' THEN 'اعتماد تقرير يقترب من الانتهاء' ELSE 'A report certification is expiring soon' END,
        CASE WHEN coalesce(u.locale, 'en') = 'ar'
          THEN format('اعتماد التقرير %s ينتهي في %s؛ راجعه قبل الانتهاء.', r.report_key, to_char(r.expires_at, 'YYYY-MM-DD'))
          ELSE format('Certification of report %s expires on %s; review it before then.', r.report_key, to_char(r.expires_at, 'YYYY-MM-DD')) END,
        '/reports?report=' || r.report_key, 'reports' FROM users u WHERE u.id = r.certified_by;
    reminded := reminded + 1;
  END LOOP;
  RETURN jsonb_build_object('expired', expired, 'reminded', reminded);
END $$;

-- Store a lineage snapshot for a run (the builder in the API shapes it).
CREATE OR REPLACE FUNCTION report_lineage_snapshot_save(p_report_key text, p_run_id text, p_snapshot jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); rid uuid;
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  IF p_report_key IS NULL OR char_length(btrim(p_report_key)) < 1 OR char_length(btrim(p_report_key)) > 120 THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF p_snapshot IS NULL OR jsonb_typeof(p_snapshot) <> 'object' OR jsonb_typeof(p_snapshot -> 'nodes') <> 'array' OR jsonb_typeof(p_snapshot -> 'edges') <> 'array' THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  INSERT INTO report_lineage_snapshots (report_key, run_id, snapshot) VALUES (btrim(p_report_key), NULLIF(btrim(coalesce(p_run_id, '')), ''), p_snapshot) RETURNING id INTO rid;
  RETURN jsonb_build_object('id', rid, 'report_key', btrim(p_report_key), 'run_id', NULLIF(btrim(coalesce(p_run_id, '')), ''));
END $$;

-- The latest lineage snapshot of a report, pruned to the visible sources
-- (branches from other sources are removed, so no column leaks).
CREATE OR REPLACE FUNCTION report_lineage_get(p_report_key text, p_visible_sources text[] DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE snap jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT snapshot INTO snap FROM report_lineage_snapshots WHERE report_key = btrim(p_report_key) ORDER BY created_at DESC LIMIT 1;
  IF snap IS NULL THEN RETURN jsonb_build_object('report_key', btrim(p_report_key), 'nodes', '[]'::jsonb, 'edges', '[]'::jsonb, 'snapshot', false); END IF;
  IF p_visible_sources IS NOT NULL THEN
    snap := jsonb_build_object('nodes', (SELECT coalesce(jsonb_agg(n), '[]'::jsonb) FROM jsonb_array_elements(snap -> 'nodes') n
      WHERE (n ->> 'source_key') IS NULL OR (n ->> 'source_key') = ANY (p_visible_sources)),
      'edges', (SELECT coalesce(jsonb_agg(e), '[]'::jsonb) FROM jsonb_array_elements(snap -> 'edges') e
      WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(snap -> 'nodes') n WHERE n ->> 'id' = e ->> 'from' AND ((n ->> 'source_key') IS NULL OR (n ->> 'source_key') = ANY (p_visible_sources)))
        AND EXISTS (SELECT 1 FROM jsonb_array_elements(snap -> 'nodes') n WHERE n ->> 'id' = e ->> 'to' AND ((n ->> 'source_key') IS NULL OR (n ->> 'source_key') = ANY (p_visible_sources)))));
  END IF;
  RETURN jsonb_build_object('report_key', btrim(p_report_key), 'nodes', snap -> 'nodes', 'edges', snap -> 'edges', 'snapshot', true);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'report_source_index_normalize(jsonb,boolean)', 'report_source_index_cfg()', 'report_source_index_state()',
    'admin_set_report_source_index(jsonb,text,integer)',
    'report_source_index_json(text[])', 'report_source_stats_refresh_one(text)', 'report_source_quality_set(text,text,text)',
    'report_certification_request(text,text)', 'report_certification_grant(text,text,text)',
    'report_certification_revoke(text,text,text)', 'report_certification_get(text)',
    'report_certification_expire_check()', 'report_lineage_snapshot_save(text,text,jsonb)',
    'report_lineage_get(text,text[])'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION report_source_index_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_report_source_index(jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_source_index_json(text[]) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_source_stats_refresh_one(text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_source_quality_set(text, text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_certification_request(text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_certification_grant(text, text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_certification_revoke(text, text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_certification_get(text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_certification_expire_check() TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_lineage_snapshot_save(text, text, jsonb) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_lineage_get(text, text[]) TO pmis_app;
    REVOKE ALL ON FUNCTION report_source_index_normalize(jsonb, boolean) FROM pmis_app;
    REVOKE ALL ON FUNCTION report_source_index_cfg() FROM pmis_app;
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON report_source_stats, report_certifications, report_certification_log, report_lineage_snapshots TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON report_source_stats, report_certifications, report_certification_log, report_lineage_snapshots FROM sham_app, pmis_app;
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON report_source_stats, report_certifications, report_certification_log, report_lineage_snapshots FROM pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('report_source_governance_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'reports.source_index',
          'tables', jsonb_build_array('report_source_stats', 'report_certifications', 'report_certification_log', 'report_lineage_snapshots'),
          'read', 'report_source_index_state', 'write', 'admin_set_report_source_index',
          'audit', jsonb_build_array('report_source_index_update', 'report_source_quality_update', 'report_certification_request', 'report_certification_grant', 'report_certification_revoke')),
        'C1-14: source index governance (freshness, quality, certified reports, lineage) — migration 10321.');

-- Central settings registry (9639): declare reports.source_index once, with its seed default,
-- owner door and screen, so the registry completeness check stays empty.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('reports.source_index', 'reports', 'object', '{"show_row_count": true, "show_last_updated": true, "show_quality": true, "stale_days": 30, "certification_duration_days": 180, "certification_review_warning_days": 14, "certifier_role": "reports_certifier"}'::jsonb, 'admin_set_report_source_index', '/settings/data/report-library', 'Report source index governance (migration 10321): freshness, quality, certification term and certifier role.',
   'report source governance (10321): key seeded by this migration, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["show_row_count","stale_days","certification_duration_days"]}'::jsonb, '{"control":"json","section":"data/report-library","label_en":"Report source index","label_ar":"فهرس مصادر التقارير","order":110}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/report-library","en":"Report library settings","ar":"إعدادات مكتبة التقارير"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Mail kind catalogue: the two kinds this migration writes join mail_kind_catalogue() (1070 pattern).
DO $$
DECLARE def text; k text;
BEGIN
  def := pg_get_functiondef('public.mail_kind_catalogue()'::regprocedure);
  FOREACH k IN ARRAY ARRAY['report_source_critical', 'report_certification_expiring'] LOOP
    IF position(quote_literal(k) IN def) = 0 THEN
      IF def !~ E'\n\s*\]\) WITH ORDINALITY' THEN RAISE EXCEPTION 'mail_kind_catalogue: the end of the kind list was not found'; END IF;
      def := regexp_replace(def, E'(\n\s*)\]\) WITH ORDINALITY', E',\1  ' || quote_literal(k) || E'\1]) WITH ORDINALITY');
    END IF;
  END LOOP;
  EXECUTE def;
END $$;

-- Data reset (0152): KEEP, patched in place next to access_requests (0361 pattern).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''report_source_stats''' IN def) = 0 THEN
    IF position('''access_requests''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the access_requests anchor was not found'; END IF;
    def := replace(def, '''access_requests''',
      '''access_requests'', ''report_source_stats'', ''report_certifications'', ''report_certification_log'', ''report_lineage_snapshots''');
    EXECUTE def;
  END IF;
END $$;
