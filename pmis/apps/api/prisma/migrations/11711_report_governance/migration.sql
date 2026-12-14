-- 11711: report definition versioning, approval workflow and quality monitor
-- (contract 0.15.11711). Additive.
-- Mirror: db/sql/11711_report_governance.sql (kept byte-identical).
--
-- Certification, lineage and the current quality status already exist
-- (10321) and are not rebuilt. New here: every report definition can be
-- versioned (draft -> in review -> approved/rejected, an approval supersedes
-- the previous approved version, rollback copies an old version into a new
-- draft), certification can require an approved version when the admin
-- switches that on, and source quality is kept as history so the monitor can
-- show trend, time in critical, flapping and stale measurements instead of
-- only the current badge. Door tables: RLS on, functions only.
-- Data reset: KEEP.

SELECT set_config('app.region_ids', '*', true);
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO public.settings (key, value, description, updated_by, updated_at)
VALUES ('reports.governance',
  '{"versioning_enabled":true,"approval_required":false,"separation_of_duties":false,"require_approved_for_certification":false,"max_versions_per_report":50,"quality_monitor_enabled":true,"quality_history_days":365,"quality_flap_changes":3,"quality_stale_warning_days":30}'::jsonb,
  'Report governance (migration 11711): definition versioning, approval workflow and quality monitor. Approval and the certification gate are off until a System Admin enables them.',
  NULL, now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_reports_governance ON settings;
DROP TRIGGER IF EXISTS b_settings_reports_governance_update ON settings;
DROP TRIGGER IF EXISTS b_settings_reports_governance_delete ON settings;
CREATE TRIGGER b_settings_reports_governance BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'reports.governance') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_reports_governance_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.governance' OR NEW.key = 'reports.governance') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_reports_governance_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.governance') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION reports_governance_normalize(p jsonb, p_strict boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d jsonb := '{"versioning_enabled":true,"approval_required":false,"separation_of_duties":false,"require_approved_for_certification":false,"max_versions_per_report":50,"quality_monitor_enabled":true,"quality_history_days":365,"quality_flap_changes":3,"quality_stale_warning_days":30}'::jsonb;
  bad text; out jsonb := '{}'::jsonb; k text;
  bools text[] := ARRAY['versioning_enabled','approval_required','separation_of_duties','require_approved_for_certification','quality_monitor_enabled'];
  nums jsonb := '{"max_versions_per_report":[1,500],"quality_history_days":[7,3650],"quality_flap_changes":[2,100],"quality_stale_warning_days":[1,3650]}'::jsonb;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    IF p_strict THEN PERFORM public.wfe_err1('/', 'invalid', 'The report governance settings must be an object.'); END IF;
    RETURN d;
  END IF;
  IF p_strict THEN
    SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p) key
     WHERE key NOT IN (SELECT jsonb_object_keys(d));
    IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  END IF;
  FOREACH k IN ARRAY bools LOOP
    IF jsonb_typeof(p -> k) = 'boolean' THEN out := out || jsonb_build_object(k, p -> k);
    ELSIF p_strict THEN PERFORM public.wfe_err1('/' || k, 'invalid', k || ' is true or false.');
    ELSE out := out || jsonb_build_object(k, d -> k); END IF;
  END LOOP;
  FOR k IN SELECT jsonb_object_keys(nums) LOOP
    IF jsonb_typeof(p -> k) = 'number' AND (p ->> k)::numeric = trunc((p ->> k)::numeric)
       AND (p ->> k)::numeric BETWEEN (nums -> k ->> 0)::numeric AND (nums -> k ->> 1)::numeric THEN
      out := out || jsonb_build_object(k, (p ->> k)::int);
    ELSIF p_strict THEN PERFORM public.wfe_err1('/' || k, 'invalid', k || ' is a whole number in its allowed range.');
    ELSE out := out || jsonb_build_object(k, d -> k); END IF;
  END LOOP;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION reports_governance_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.reports_governance_normalize(
    coalesce((SELECT value -> 'governance' FROM public.settings WHERE key = 'reports.config'),
             (SELECT value FROM public.settings WHERE key = 'reports.governance')), false)
$$;

CREATE OR REPLACE FUNCTION reports_governance_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'reports.governance';
  RETURN public.reports_governance_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'version', public.settings_etag('reports.governance'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_reports_governance(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  nxt := public.reports_governance_normalize(p_body, true);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('reports.governance', public.reports_governance_normalize(NULL, false), 'Report governance (11711).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'reports.governance' FOR UPDATE;
  cur := public.reports_governance_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('reports.governance') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the report governance settings.')); END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'reports.governance';
  PERFORM public.log_audit_write('reports_governance_update', 'setting', 'reports.governance', cur, nxt, btrim(p_reason));
  RETURN public.reports_governance_state();
END $$;

CREATE TABLE IF NOT EXISTS report_definition_versions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_key      text NOT NULL CHECK (char_length(btrim(report_key)) BETWEEN 1 AND 120),
  version         integer NOT NULL CHECK (version >= 1),
  definition      jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object' AND pg_column_size(definition) <= 65536),
  definition_hash text NOT NULL,
  status          text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'in_review', 'approved', 'rejected', 'superseded')),
  author_id       uuid REFERENCES users (id) ON UPDATE CASCADE ON DELETE SET NULL,
  note            text CHECK (note IS NULL OR char_length(note) <= 2000),
  submitted_at    timestamptz,
  decided_by      uuid REFERENCES users (id) ON UPDATE CASCADE ON DELETE SET NULL,
  decided_at      timestamptz,
  published_at    timestamptz,
  decision_note   text CHECK (decision_note IS NULL OR char_length(decision_note) <= 2000),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (report_key, version)
);
CREATE INDEX IF NOT EXISTS report_definition_versions_key ON report_definition_versions (report_key, version DESC);
COMMENT ON TABLE report_definition_versions IS 'Report definition versions (11711): draft, in review, approved, rejected, superseded. Door table.';

CREATE TABLE IF NOT EXISTS report_definition_version_log (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id  uuid NOT NULL REFERENCES report_definition_versions (id) ON UPDATE CASCADE,
  report_key  text NOT NULL,
  action      text NOT NULL CHECK (action IN ('created', 'submitted', 'approved', 'rejected', 'superseded', 'rollback_created')),
  actor_id    uuid REFERENCES users (id) ON UPDATE CASCADE ON DELETE SET NULL,
  note        text CHECK (note IS NULL OR char_length(note) <= 2000),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS report_definition_version_log_key ON report_definition_version_log (report_key, created_at DESC);

CREATE TABLE IF NOT EXISTS report_source_quality_history (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_key      text NOT NULL CHECK (source_key ~ '^src_[a-z][a-z0-9_]{1,60}$'),
  quality_status  text NOT NULL CHECK (quality_status IN ('ok', 'warning', 'critical')),
  row_count       bigint,
  last_updated_at timestamptz,
  actor_id        uuid REFERENCES users (id) ON UPDATE CASCADE ON DELETE SET NULL,
  reason          text CHECK (reason IS NULL OR char_length(reason) <= 1000),
  measured_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS report_source_quality_history_key ON report_source_quality_history (source_key, measured_at DESC);
COMMENT ON TABLE report_source_quality_history IS 'Source quality history (11711): every measured status, for trend, flapping and stale-measurement monitoring. Door table.';

ALTER TABLE report_definition_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_definition_version_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_source_quality_history ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'report_definition_versions' AND policyname = 'report_definition_versions_door') THEN
    CREATE POLICY report_definition_versions_door ON report_definition_versions FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'report_definition_version_log' AND policyname = 'report_definition_version_log_door') THEN
    CREATE POLICY report_definition_version_log_door ON report_definition_version_log FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'report_source_quality_history' AND policyname = 'report_source_quality_history_door') THEN
    CREATE POLICY report_source_quality_history_door ON report_source_quality_history FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION report_version_json(v public.report_definition_versions) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', v.id, 'report_key', v.report_key, 'version', v.version,
    'definition', v.definition, 'definition_hash', v.definition_hash, 'status', v.status,
    'author_id', v.author_id, 'note', v.note, 'submitted_at', v.submitted_at,
    'decided_by', v.decided_by, 'decided_at', v.decided_at, 'published_at', v.published_at,
    'published', v.status = 'approved', 'decision_note', v.decision_note,
    'created_at', v.created_at, 'updated_at', v.updated_at)
$$;

CREATE OR REPLACE FUNCTION report_version_list(p_report_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('report_key', btrim(p_report_key),
    'approved_version', (SELECT version FROM public.report_definition_versions
      WHERE report_key = btrim(p_report_key) AND status = 'approved' ORDER BY version DESC LIMIT 1),
    'published_version', (SELECT version FROM public.report_definition_versions
      WHERE report_key = btrim(p_report_key) AND status = 'approved' ORDER BY version DESC LIMIT 1),
    'certified_version', (SELECT certified_version FROM public.report_certifications
      WHERE report_key = btrim(p_report_key)),
    'certification_stale', EXISTS (
      SELECT 1 FROM public.report_certifications c
      WHERE c.report_key = btrim(p_report_key) AND c.status = 'certified'
        AND c.certified_version IS DISTINCT FROM (
          SELECT version FROM public.report_definition_versions
           WHERE report_key = btrim(p_report_key) AND status = 'approved'
           ORDER BY version DESC LIMIT 1)),
    'items', coalesce((SELECT jsonb_agg(public.report_version_json(v) ORDER BY v.version DESC)
      FROM public.report_definition_versions v WHERE v.report_key = btrim(p_report_key)), '[]'::jsonb),
    'log', coalesce((SELECT jsonb_agg(jsonb_build_object('action', l.action, 'actor_id', l.actor_id, 'note', l.note, 'created_at', l.created_at)
      ORDER BY l.created_at DESC) FROM public.report_definition_version_log l WHERE l.report_key = btrim(p_report_key)), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION report_version_create(p_report_key text, p_definition jsonb, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); cfg jsonb := public.reports_governance_cfg();
  rec public.report_definition_versions%ROWTYPE; h text; nxt int;
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  IF coalesce((cfg ->> 'versioning_enabled')::boolean, false) IS NOT TRUE THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Report versioning is off in Settings > Reports > Governance.'));
  END IF;
  IF p_report_key IS NULL OR char_length(btrim(p_report_key)) NOT BETWEEN 1 AND 120
     OR p_definition IS NULL OR jsonb_typeof(p_definition) <> 'object' OR pg_column_size(p_definition) > 65536 THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  h := md5(p_definition::text);
  SELECT * INTO rec FROM public.report_definition_versions
   WHERE report_key = btrim(p_report_key) ORDER BY version DESC LIMIT 1;
  IF FOUND AND rec.definition_hash = h AND rec.status IN ('draft', 'in_review', 'approved') THEN
    RETURN public.report_version_json(rec);
  END IF;
  IF (SELECT count(*) FROM public.report_definition_versions WHERE report_key = btrim(p_report_key))
     >= (cfg ->> 'max_versions_per_report')::int THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The configured maximum of versions per report is reached.'));
  END IF;
  nxt := coalesce((SELECT max(version) FROM public.report_definition_versions WHERE report_key = btrim(p_report_key)), 0) + 1;
  INSERT INTO public.report_definition_versions (report_key, version, definition, definition_hash, author_id, note)
  VALUES (btrim(p_report_key), nxt, p_definition, h, me, NULLIF(btrim(coalesce(p_note, '')), ''))
  RETURNING * INTO rec;
  INSERT INTO public.report_definition_version_log (version_id, report_key, action, actor_id, note)
  VALUES (rec.id, rec.report_key, 'created', me, rec.note);
  PERFORM public.log_audit_write('report_version_create', 'report_version', rec.id::text, NULL,
    jsonb_build_object('report', rec.report_key, 'version', rec.version, 'hash', h), rec.note);
  RETURN public.report_version_json(rec);
END $$;

CREATE OR REPLACE FUNCTION report_version_submit(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); rec public.report_definition_versions%ROWTYPE;
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  UPDATE public.report_definition_versions SET status = 'in_review', submitted_at = now(), updated_at = now()
   WHERE id = p_id AND status IN ('draft', 'rejected') RETURNING * INTO rec;
  IF NOT FOUND THEN
    IF EXISTS (SELECT 1 FROM public.report_definition_versions WHERE id = p_id) THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a draft or rejected version can be submitted.'));
    END IF;
    PERFORM public.wf_err('not_found');
  END IF;
  INSERT INTO public.report_definition_version_log (version_id, report_key, action, actor_id)
  VALUES (rec.id, rec.report_key, 'submitted', me);
  PERFORM public.log_audit_write('report_version_submit', 'report_version', rec.id::text, NULL,
    jsonb_build_object('report', rec.report_key, 'version', rec.version), NULL);
  RETURN public.report_version_json(rec);
END $$;

CREATE OR REPLACE FUNCTION report_version_decide(p_id uuid, p_approve boolean, p_note text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); cfg jsonb := public.reports_governance_cfg();
  rec public.report_definition_versions%ROWTYPE; old record;
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT (public.app_actor_is_admin('reports', 'certify') OR public.app_actor_is_system_admin()) THEN
    RAISE EXCEPTION 'report approval: reports.certify required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO rec FROM public.report_definition_versions WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF rec.status <> 'in_review' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a version in review can be approved or rejected.'));
  END IF;
  IF coalesce((cfg ->> 'separation_of_duties')::boolean, false) AND rec.author_id = me
     AND NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'report approval: the author cannot decide their own version' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_approve THEN
    FOR old IN SELECT id, report_key FROM public.report_definition_versions
      WHERE report_key = rec.report_key AND status = 'approved' AND id <> rec.id LOOP
      UPDATE public.report_definition_versions SET status = 'superseded', updated_at = now() WHERE id = old.id;
      INSERT INTO public.report_definition_version_log (version_id, report_key, action, actor_id, note)
      VALUES (old.id, old.report_key, 'superseded', me, 'Superseded by version ' || rec.version);
    END LOOP;
  END IF;
  UPDATE public.report_definition_versions
     SET status = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
         published_at = CASE WHEN p_approve THEN now() ELSE published_at END,
         decided_by = me, decided_at = now(),
         decision_note = NULLIF(btrim(coalesce(p_note, '')), ''), updated_at = now()
   WHERE id = p_id RETURNING * INTO rec;
  INSERT INTO public.report_definition_version_log (version_id, report_key, action, actor_id, note)
  VALUES (rec.id, rec.report_key, CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END, me, rec.decision_note);
  PERFORM public.log_audit_write(CASE WHEN p_approve THEN 'report_version_approve' ELSE 'report_version_reject' END,
    'report_version', rec.id::text, jsonb_build_object('status', 'in_review'),
    jsonb_build_object('report', rec.report_key, 'version', rec.version, 'status', rec.status), btrim(p_reason));
  RETURN public.report_version_json(rec);
END $$;

-- Rollback: copy an old version into a new draft; it goes through approval
-- again, so history is never rewritten.
CREATE OR REPLACE FUNCTION report_version_rollback(p_report_key text, p_version integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); src public.report_definition_versions%ROWTYPE; rec public.report_definition_versions%ROWTYPE; nxt int;
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO src FROM public.report_definition_versions
   WHERE report_key = btrim(p_report_key) AND version = p_version;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  nxt := coalesce((SELECT max(version) FROM public.report_definition_versions WHERE report_key = btrim(p_report_key)), 0) + 1;
  INSERT INTO public.report_definition_versions (report_key, version, definition, definition_hash, author_id, note)
  VALUES (btrim(p_report_key), nxt, src.definition, src.definition_hash, me, 'Rollback of version ' || p_version)
  RETURNING * INTO rec;
  INSERT INTO public.report_definition_version_log (version_id, report_key, action, actor_id, note)
  VALUES (rec.id, rec.report_key, 'rollback_created', me, btrim(p_reason));
  PERFORM public.log_audit_write('report_version_rollback', 'report_version', rec.id::text, NULL,
    jsonb_build_object('report', rec.report_key, 'from_version', p_version, 'version', rec.version), btrim(p_reason));
  RETURN public.report_version_json(rec);
END $$;

-- Certification gate (11711): when the admin requires it, only a report with
-- an approved definition version can be certified. The rest of the grant
-- door is the 10321 body unchanged.
CREATE OR REPLACE FUNCTION report_certification_grant(p_report_key text, p_note text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); cfg jsonb := public.report_source_index_cfg(); gov jsonb := public.reports_governance_cfg(); days int;
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT (public.app_actor_is_admin('reports', 'certify') OR public.app_actor_is_system_admin()) THEN
    RAISE EXCEPTION 'report certification: reports.certify required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce((gov ->> 'require_approved_for_certification')::boolean, false)
     AND NOT EXISTS (SELECT 1 FROM public.report_definition_versions
       WHERE report_key = btrim(p_report_key) AND status = 'approved') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Certification needs an approved definition version first.'));
  END IF;
  days := (cfg ->> 'certification_duration_days')::int;
  UPDATE report_certifications SET status = 'certified', certified_by = me, certified_at = now(),
    certified_version = (SELECT version FROM public.report_definition_versions
      WHERE report_key = btrim(p_report_key) AND status = 'approved' ORDER BY version DESC LIMIT 1),
    certified_definition_hash = (SELECT definition_hash FROM public.report_definition_versions
      WHERE report_key = btrim(p_report_key) AND status = 'approved' ORDER BY version DESC LIMIT 1),
    expires_at = now() + make_interval(days => days), review_notified_at = NULL,
    note = NULLIF(btrim(coalesce(p_note, '')), ''), updated_at = now() WHERE report_key = btrim(p_report_key);
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  INSERT INTO report_certification_log (report_key, action, actor_id, note) VALUES (btrim(p_report_key), 'certified', me, NULLIF(btrim(coalesce(p_note, '')), ''));
  PERFORM public.log_audit_write('report_certification_grant', 'report_certification', btrim(p_report_key),
    jsonb_build_object('status', 'requested'), jsonb_build_object('status', 'certified', 'expires_at', now() + make_interval(days => days)), btrim(p_reason));
  RETURN public.report_certification_get(p_report_key);
END $$;

-- 8422: certification binds to the exact approved (published) version.
ALTER TABLE public.report_certifications
  ADD COLUMN IF NOT EXISTS certified_version integer,
  ADD COLUMN IF NOT EXISTS certified_definition_hash text;

CREATE OR REPLACE FUNCTION report_certification_get(p_report_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c report_certifications%ROWTYPE; approved int;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO c FROM report_certifications WHERE report_key = btrim(p_report_key);
  IF NOT FOUND THEN RETURN jsonb_build_object('report_key', btrim(p_report_key), 'status', 'uncertified', 'certified', false); END IF;
  SELECT version INTO approved FROM public.report_definition_versions
   WHERE report_key = c.report_key AND status = 'approved' ORDER BY version DESC LIMIT 1;
  RETURN jsonb_build_object('report_key', c.report_key, 'status', c.status, 'certified', (c.status = 'certified'),
    'requested_by', c.requested_by, 'requested_at', c.requested_at, 'certified_by', c.certified_by,
    'certified_at', c.certified_at, 'expires_at', c.expires_at, 'note', c.note,
    'certified_version', c.certified_version, 'certified_definition_hash', c.certified_definition_hash,
    'approved_version', approved,
    'certification_stale', c.status = 'certified' AND c.certified_version IS DISTINCT FROM approved,
    'log', (SELECT coalesce(jsonb_agg(jsonb_build_object('action', l.action, 'actor_id', l.actor_id, 'note', l.note, 'created_at', l.created_at)
      ORDER BY l.created_at DESC), '[]'::jsonb) FROM report_certification_log l WHERE l.report_key = c.report_key));
END $$;


-- Quality monitor: record the current measured status into history (called
-- after a refresh or a quality change), with retention from settings.
CREATE OR REPLACE FUNCTION report_quality_monitor_record(p_source_key text, p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.reports_governance_cfg(); s public.report_source_stats%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  IF coalesce((cfg ->> 'quality_monitor_enabled')::boolean, false) IS NOT TRUE THEN
    RETURN jsonb_build_object('recorded', false, 'reason', 'disabled');
  END IF;
  SELECT * INTO s FROM public.report_source_stats WHERE source_key = p_source_key;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  INSERT INTO public.report_source_quality_history (source_key, quality_status, row_count, last_updated_at, actor_id, reason)
  VALUES (s.source_key, s.quality_status, s.row_count, s.last_updated_at, public.app_actor(), NULLIF(btrim(coalesce(p_reason, '')), ''));
  DELETE FROM public.report_source_quality_history
   WHERE measured_at < now() - make_interval(days => (cfg ->> 'quality_history_days')::int);
  RETURN jsonb_build_object('recorded', true, 'source_key', s.source_key, 'quality_status', s.quality_status);
END $$;

CREATE OR REPLACE FUNCTION report_quality_monitor_json(p_days integer DEFAULT 30) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.reports_governance_cfg(); days int := greatest(1, least(coalesce(p_days, 30), 3650));
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('days', days, 'settings', cfg,
    'sources', coalesce((SELECT jsonb_agg(x ORDER BY x.source_key) FROM (
      SELECT s.source_key, s.register_key, s.quality_status AS current_status, s.quality_measured_at,
        s.row_count, s.last_updated_at,
        (SELECT count(*)::int FROM public.report_source_quality_history h
          WHERE h.source_key = s.source_key AND h.measured_at >= now() - make_interval(days => days)) AS measurements,
        (SELECT count(*)::int FROM (
           SELECT h.quality_status, lag(h.quality_status) OVER (ORDER BY h.measured_at) AS prev
           FROM public.report_source_quality_history h
           WHERE h.source_key = s.source_key AND h.measured_at >= now() - make_interval(days => days)) c
          WHERE c.prev IS NOT NULL AND c.quality_status <> c.prev) AS changes,
        (SELECT coalesce(jsonb_agg(jsonb_build_object('status', h.quality_status, 'measured_at', h.measured_at) ORDER BY h.measured_at), '[]'::jsonb)
           FROM public.report_source_quality_history h
          WHERE h.source_key = s.source_key AND h.measured_at >= now() - make_interval(days => days)) AS history
      FROM public.report_source_stats s) x), '[]'::jsonb));
END $$;

-- data reset: KEEP, patched in place (0361 pattern)
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''report_definition_versions''' IN def) = 0 THEN
    IF position('''access_requests''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the access_requests anchor was not found'; END IF;
    def := replace(def, '''access_requests''',
      '''access_requests'', ''report_definition_versions'', ''report_definition_version_log'', ''report_source_quality_history''');
    EXECUTE def;
  END IF;
END $$;

ALTER TABLE public.report_definition_versions OWNER TO pmis_definer;
ALTER TABLE public.report_definition_version_log OWNER TO pmis_definer;
ALTER TABLE public.report_source_quality_history OWNER TO pmis_definer;
REVOKE ALL ON public.report_definition_versions FROM PUBLIC;
REVOKE ALL ON public.report_definition_version_log FROM PUBLIC;
REVOKE ALL ON public.report_source_quality_history FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.report_definition_versions TO pmis_definer;
GRANT SELECT, INSERT ON public.report_definition_version_log TO pmis_definer;
GRANT SELECT, INSERT, DELETE ON public.report_source_quality_history TO pmis_definer;
GRANT SELECT, UPDATE ON public.report_definition_versions TO pmis_reset_owner;
GRANT SELECT, UPDATE ON public.report_definition_version_log TO pmis_reset_owner;
GRANT SELECT, UPDATE ON public.report_source_quality_history TO pmis_reset_owner;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'reports_governance_normalize(jsonb,boolean)', 'reports_governance_cfg()', 'reports_governance_state()',
    'admin_set_reports_governance(jsonb,text,integer)',
    'report_version_list(text)', 'report_version_create(text,jsonb,text)', 'report_version_submit(uuid)',
    'report_version_decide(uuid,boolean,text,text)', 'report_version_rollback(text,integer,text)',
    'report_quality_monitor_record(text,text)', 'report_quality_monitor_json(integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION reports_governance_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_reports_governance(jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_version_list(text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_version_create(text, jsonb, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_version_submit(uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_version_decide(uuid, boolean, text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_version_rollback(text, integer, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_quality_monitor_record(text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_quality_monitor_json(integer) TO pmis_app;
    REVOKE ALL ON FUNCTION reports_governance_normalize(jsonb, boolean) FROM pmis_app;
    REVOKE ALL ON FUNCTION reports_governance_cfg() FROM pmis_app;
  END IF;
END $$;

-- Central settings registry (9639): declare reports.governance once, with its seed default,
-- owner door and screen, so the registry completeness check stays empty.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('reports.governance', 'reports', 'object', '{"versioning_enabled":true,"approval_required":false,"separation_of_duties":false,"require_approved_for_certification":false,"max_versions_per_report":50,"quality_monitor_enabled":true,"quality_history_days":365,"quality_flap_changes":3,"quality_stale_warning_days":30}'::jsonb, 'admin_set_reports_governance', '/settings/data/report-library', 'Report governance (migration 11711): definition versioning, approval workflow, certification gate and quality monitor.',
   'report governance (11711): key seeded by this migration, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["versioning_enabled","approval_required","quality_monitor_enabled"]}'::jsonb, '{"control":"json","section":"data/report-library","label_en":"Report governance","label_ar":"حوكمة التقارير","order":111}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/report-library","en":"Report library settings","ar":"إعدادات مكتبة التقارير"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
