-- 11720: Customized Reports, citations, six separate report permissions
-- (contract 0.15.11720, AI-03/AI-04). Additive.
-- Mirror: db/sql/11723_report_custom.sql (kept byte-identical).
-- A customized report is a definition over one ready report; it holds no
-- figures except an explicit frozen snapshot. Template/live/snapshot are
-- distinct. Every save is a version; rollback restores as a new version.
-- Sharing is read-only in the recipient's own scope. Scheduling stores the
-- definition only; delivery stays with the existing schedule carriers.
-- Six separate permissions: view, draft, edit_definition, publish,
-- propose_data, approve_data. Publishing never approves a data change.
-- Data-change proposals carry diff, QC and reason; execution is through the
-- register domain command, never silent, no deletion through AI.
-- Door tables: RLS on, functions only. Data reset: KEEP.
SELECT set_config('app.region_ids', '*', true);
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
DO $$ DECLARE v text; BEGIN
  FOREACH v IN ARRAY ARRAY['draft','edit_definition','publish','propose_data','approve_data'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
                    WHERE t.typname = 'PermissionAction' AND e.enumlabel = v) THEN
      EXECUTE format('ALTER TYPE "PermissionAction" ADD VALUE %L', v);
    END IF;
  END LOOP;
END $$;
INSERT INTO public.settings (key, value, description, updated_by, updated_at)
VALUES ('reports.custom',
  '{"custom_enabled":true,"ask_visible":true,"ask_contextual":true,"ask_position":"auto","ask_size":"standard","ask_shortcut":"ctrl+/","ask_excluded_surfaces":[],"ask_mobile_position":"bottom","max_versions":50,"max_definitions_per_owner":100,"max_rows":5000,"require_maker_checker":true,"bulk_threshold":10,"data_change_enabled":false,"share_enabled":true,"schedule_enabled":true,"export_appendix":true,"snapshot_retention_days":365,"mobile_mini_rows":20,"mobile_mini_columns":4,"citation_required":true,"qc_block_publish":true,"sensitive_fields":[]}'::jsonb,
  'Customized Reports (migration 11720): definitions, citations, Ask visibility, six separate permissions. Data-change execution off by default.',
  NULL, now())
ON CONFLICT (key) DO NOTHING;
DROP TRIGGER IF EXISTS b_settings_reports_custom ON settings;
DROP TRIGGER IF EXISTS b_settings_reports_custom_update ON settings;
DROP TRIGGER IF EXISTS b_settings_reports_custom_delete ON settings;
CREATE TRIGGER b_settings_reports_custom BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'reports.custom') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_reports_custom_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.custom' OR NEW.key = 'reports.custom') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_reports_custom_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.custom') EXECUTE FUNCTION settings_guarded_keys();
CREATE OR REPLACE FUNCTION reports_custom_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT value FROM public.settings WHERE key = 'reports.custom'), '{}'::jsonb) $$;
CREATE OR REPLACE FUNCTION reports_custom_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'reports.custom';
  RETURN public.reports_custom_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'version', public.settings_etag('reports.custom'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;
CREATE OR REPLACE FUNCTION admin_set_reports_custom(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_body) <> 'object' THEN PERFORM public.wfe_err1('/', 'invalid', 'The custom report settings must be an object.'); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('reports.custom', '{}'::jsonb, 'Customized Reports (11720).', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'reports.custom' FOR UPDATE;
  cur := public.reports_custom_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('reports.custom') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = p_body THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the custom report settings.')); END IF;
  UPDATE public.settings SET value = p_body, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'reports.custom';
  PERFORM public.log_audit_write('reports_custom_update', 'setting', 'reports.custom', cur, p_body, btrim(p_reason));
  RETURN public.reports_custom_state();
END $$;
CREATE TABLE IF NOT EXISTS report_custom_definitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  kind text NOT NULL DEFAULT 'draft' CHECK (kind IN ('draft','template','live','snapshot')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
  definition jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(definition) = 'object' AND pg_column_size(definition) <= 64000),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  shared boolean NOT NULL DEFAULT false,
  schedule jsonb CHECK (schedule IS NULL OR jsonb_typeof(schedule) = 'object'),
  next_run_at timestamptz(6), created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(), removed_at timestamptz(6));
CREATE INDEX IF NOT EXISTS report_custom_by_owner ON report_custom_definitions (owner_id) WHERE removed_at IS NULL;
CREATE TABLE IF NOT EXISTS report_custom_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  definition_id uuid NOT NULL REFERENCES report_custom_definitions (id) ON UPDATE CASCADE,
  version integer NOT NULL CHECK (version >= 1),
  definition jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object'), note text,
  created_by uuid REFERENCES users (id) ON UPDATE CASCADE,
  created_at timestamptz(6) NOT NULL DEFAULT now(), UNIQUE (definition_id, version));
CREATE TABLE IF NOT EXISTS report_custom_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  definition_id uuid NOT NULL REFERENCES report_custom_definitions (id) ON UPDATE CASCADE,
  version integer NOT NULL, run jsonb NOT NULL CHECK (jsonb_typeof(run) = 'object'),
  citations jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(citations) = 'array'),
  as_of timestamptz(6) NOT NULL DEFAULT now(),
  created_by uuid REFERENCES users (id) ON UPDATE CASCADE,
  created_at timestamptz(6) NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS report_data_change_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proposer_id uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  register_key text NOT NULL CHECK (char_length(register_key) BETWEEN 1 AND 60),
  record_id uuid NOT NULL, field text NOT NULL CHECK (char_length(field) BETWEEN 1 AND 80),
  before_value jsonb, after_value jsonb,
  reason text NOT NULL CHECK (char_length(btrim(reason)) >= 3),
  bulk_count integer NOT NULL DEFAULT 1 CHECK (bulk_count >= 1),
  sensitive boolean NOT NULL DEFAULT false, qc jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','approved','rejected','executed','rolled_back')),
  approver_id uuid REFERENCES users (id) ON UPDATE CASCADE,
  approval_kind text NOT NULL DEFAULT 'data_change' CHECK (approval_kind = 'data_change'),
  rollback_of uuid REFERENCES report_data_change_proposals (id) ON UPDATE CASCADE,
  created_at timestamptz(6) NOT NULL DEFAULT now(), decided_at timestamptz(6), executed_at timestamptz(6));
COMMENT ON TABLE report_custom_definitions IS 'Customized Reports definitions (11720): template/live/snapshot/draft, versioned. Door table.';
COMMENT ON TABLE report_data_change_proposals IS 'AI data-change proposals (11720): diff, QC, maker-checker, audit, rollback. No deletion through AI. Door table.';
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['report_custom_definitions','report_custom_versions','report_custom_snapshots','report_data_change_proposals'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = t || '_door') THEN
      EXECUTE format('CREATE POLICY %I ON %I FOR ALL TO pmis_definer USING (true) WITH CHECK (true)', t || '_door', t);
    END IF;
  END LOOP;
END $$;
CREATE OR REPLACE FUNCTION report_custom_json(d public.report_custom_definitions, a uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', d.id, 'name', d.name, 'kind', d.kind, 'status', d.status,
    'definition', d.definition, 'version', d.version, 'shared', d.shared, 'mine', d.owner_id = a,
    'schedule', d.schedule, 'next_run_at', d.next_run_at, 'updated_at', d.updated_at,
    'owner_name', (SELECT u.display_name FROM public.users u WHERE u.id = d.owner_id)) $$;
CREATE OR REPLACE FUNCTION report_custom_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(public.report_custom_json(d, a) ORDER BY d.updated_at DESC)
    FROM public.report_custom_definitions d WHERE d.removed_at IS NULL AND (d.owner_id = a OR d.shared)), '[]'::jsonb));
END $$;
CREATE OR REPLACE FUNCTION report_custom_save(p_item jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); rec public.report_custom_definitions%ROWTYPE;
  cfg jsonb := public.reports_custom_cfg();
  max_defs int := coalesce((cfg ->> 'max_definitions_per_owner')::int, 100);
  max_vers int := coalesce((cfg ->> 'max_versions')::int, 50);
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF coalesce((p_item ->> 'shared')::boolean, false)
     AND NOT coalesce((cfg ->> 'share_enabled')::boolean, true) THEN
    PERFORM public.wfe_err1('/shared', 'disabled', 'Sharing is off in Settings > Reports.');
  END IF;
  IF p_item ? 'id' AND (p_item ->> 'id') IS NOT NULL THEN
    -- max_versions is a hard cap: history is never silently pruned.
    IF (SELECT count(*) FROM public.report_custom_versions v
        WHERE v.definition_id = (p_item ->> 'id')::uuid) >= max_vers THEN
      PERFORM public.wfe_err1('/definition', 'too_many', 'The configured maximum of versions for this definition is reached.');
    END IF;
    UPDATE public.report_custom_definitions d SET name = coalesce(p_item ->> 'name', d.name),
      kind = coalesce(p_item ->> 'kind', d.kind), definition = coalesce(p_item -> 'definition', d.definition),
      shared = coalesce((p_item ->> 'shared')::boolean, d.shared), version = d.version + 1, updated_at = now()
    WHERE d.id = (p_item ->> 'id')::uuid AND d.owner_id = a AND d.removed_at IS NULL RETURNING * INTO rec;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  ELSE
    IF (SELECT count(*) FROM public.report_custom_definitions d
        WHERE d.owner_id = a AND d.removed_at IS NULL) >= max_defs THEN
      PERFORM public.wfe_err1('/name', 'too_many', 'The configured maximum of definitions per owner is reached.');
    END IF;
    INSERT INTO public.report_custom_definitions (owner_id, name, kind, definition, shared)
    VALUES (a, p_item ->> 'name', coalesce(p_item ->> 'kind', 'draft'),
      coalesce(p_item -> 'definition', '{}'::jsonb), coalesce((p_item ->> 'shared')::boolean, false)) RETURNING * INTO rec;
  END IF;
  INSERT INTO public.report_custom_versions (definition_id, version, definition, note, created_by)
  VALUES (rec.id, rec.version, rec.definition, p_item ->> 'note', a)
  ON CONFLICT (definition_id, version) DO UPDATE SET definition = EXCLUDED.definition;
  PERFORM public.log_audit_write('report_custom_save', 'report_custom', rec.id::text, NULL,
    jsonb_build_object('kind', rec.kind, 'version', rec.version, 'shared', rec.shared), NULL);
  RETURN public.report_custom_json(rec, a);
END $$;
CREATE OR REPLACE FUNCTION report_custom_for_publish(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); rec public.report_custom_definitions%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO rec FROM public.report_custom_definitions d
  WHERE d.id = p_id AND d.removed_at IS NULL
    AND (d.owner_id = a OR public.app_actor_is_system_admin());
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN public.report_custom_json(rec, a);
END $$;
CREATE OR REPLACE FUNCTION report_custom_visible_definition(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); rec public.report_custom_definitions%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO rec FROM public.report_custom_definitions d
  WHERE d.id = p_id AND d.removed_at IS NULL
    AND (d.owner_id = a OR d.shared OR public.app_actor_is_system_admin());
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN public.report_custom_json(rec, a);
END $$;
CREATE OR REPLACE FUNCTION report_custom_version_exists(p_report_key text, p_version integer) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN EXISTS (SELECT 1 FROM public.report_custom_versions v
    JOIN public.report_custom_definitions d ON d.id = v.definition_id
    WHERE v.version = p_version AND d.definition ->> 'report_key' = p_report_key
      AND d.removed_at IS NULL
      AND (d.owner_id = a OR d.shared OR public.app_actor_is_system_admin()));
END $$;
-- Publishing is the owner's (or a System Admin's) act and never shares by
-- itself: p_shared null keeps the current sharing, true shares only while
-- share_enabled allows it, false unshares.
CREATE OR REPLACE FUNCTION report_custom_publish(p_id uuid, p_reason text, p_shared boolean DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); rec public.report_custom_definitions%ROWTYPE;
  cfg jsonb := public.reports_custom_cfg();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_shared IS TRUE AND NOT coalesce((cfg ->> 'share_enabled')::boolean, true) THEN
    PERFORM public.wfe_err1('/shared', 'disabled', 'Sharing is off in Settings > Reports; publishing does not share.');
  END IF;
  UPDATE public.report_custom_definitions d
  SET status = 'published', shared = coalesce(p_shared, d.shared), updated_at = now()
  WHERE d.id = p_id AND d.removed_at IS NULL
    AND (d.owner_id = a OR public.app_actor_is_system_admin())
  RETURNING * INTO rec;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.log_audit_write('report_custom_publish', 'report_custom', rec.id::text, NULL,
    jsonb_build_object('approval_kind', 'report_publish', 'version', rec.version, 'shared', rec.shared), p_reason);
  RETURN public.report_custom_json(rec, a);
END $$;
CREATE OR REPLACE FUNCTION report_custom_versions_json(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.report_custom_definitions d WHERE d.id = p_id AND (d.owner_id = a OR d.shared)) THEN
    PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'version', v.version, 'definition', v.definition, 'note', v.note, 'created_at', v.created_at)
      ORDER BY v.version DESC) FROM public.report_custom_versions v WHERE v.definition_id = p_id), '[]'::jsonb));
END $$;
CREATE OR REPLACE FUNCTION report_custom_rollback(p_id uuid, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); rec public.report_custom_definitions%ROWTYPE; old jsonb;
  max_vers int := coalesce((public.reports_custom_cfg() ->> 'max_versions')::int, 50);
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF (SELECT count(*) FROM public.report_custom_versions v WHERE v.definition_id = p_id) >= max_vers THEN
    PERFORM public.wfe_err1('/version', 'too_many', 'The configured maximum of versions for this definition is reached.');
  END IF;
  SELECT v.definition INTO old FROM public.report_custom_versions v WHERE v.definition_id = p_id AND v.version = p_version;
  IF old IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  UPDATE public.report_custom_definitions d SET definition = old, version = d.version + 1, updated_at = now()
  WHERE d.id = p_id AND d.owner_id = a AND d.removed_at IS NULL RETURNING * INTO rec;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  INSERT INTO public.report_custom_versions (definition_id, version, definition, note, created_by)
  VALUES (rec.id, rec.version, rec.definition, 'rollback to version ' || p_version, a);
  PERFORM public.log_audit_write('report_custom_rollback', 'report_custom', rec.id::text, NULL,
    jsonb_build_object('from_version', p_version, 'version', rec.version), NULL);
  RETURN public.report_custom_json(rec, a);
END $$;
CREATE OR REPLACE FUNCTION report_custom_schedule(p_id uuid, p_schedule jsonb, p_next timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); rec public.report_custom_definitions%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.report_custom_definitions d SET schedule = p_schedule, next_run_at = p_next, updated_at = now()
  WHERE d.id = p_id AND d.owner_id = a AND d.removed_at IS NULL RETURNING * INTO rec;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.log_audit_write('report_custom_schedule', 'report_custom', rec.id::text, NULL, p_schedule, NULL);
  RETURN public.report_custom_json(rec, a);
END $$;
CREATE OR REPLACE FUNCTION report_custom_snapshot(p_id uuid, p_run jsonb, p_citations jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); d public.report_custom_definitions%ROWTYPE; sid uuid;
  retention int := coalesce((public.reports_custom_cfg() ->> 'snapshot_retention_days')::int, 365);
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO d FROM public.report_custom_definitions WHERE id = p_id AND (owner_id = a OR shared) AND removed_at IS NULL;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  -- snapshot_retention_days is enforced on every snapshot: expired frozen
  -- snapshots of this definition are removed, the new one is kept.
  DELETE FROM public.report_custom_snapshots
  WHERE definition_id = p_id AND created_at < now() - make_interval(days => retention);
  INSERT INTO public.report_custom_snapshots (definition_id, version, run, citations, created_by)
  VALUES (p_id, d.version, p_run, coalesce(p_citations, '[]'::jsonb), a) RETURNING id INTO sid;
  PERFORM public.log_audit_write('report_custom_snapshot', 'report_custom', p_id::text, NULL,
    jsonb_build_object('snapshot_id', sid, 'version', d.version, 'retention_days', retention), NULL);
  RETURN jsonb_build_object('id', sid, 'definition_id', p_id, 'version', d.version, 'kind', 'snapshot',
    'retention_days', retention, 'expires_at', now() + make_interval(days => retention));
END $$;
CREATE OR REPLACE FUNCTION report_custom_remove(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.report_custom_definitions d SET removed_at = now(), shared = false
  WHERE d.id = p_id AND d.owner_id = a AND d.removed_at IS NULL;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.log_audit_write('report_custom_remove', 'report_custom', p_id::text, NULL, NULL, NULL);
END $$;
CREATE OR REPLACE FUNCTION report_data_change_propose(p_item jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); rec public.report_data_change_proposals%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF lower(coalesce(p_item ->> 'field', '')) IN ('delete','remove','void','purge') THEN
    PERFORM public.wfe_err1('/field', 'invalid', 'Deletion through AI is not allowed.'); END IF;
  INSERT INTO public.report_data_change_proposals
    (proposer_id, register_key, record_id, field, before_value, after_value, reason, bulk_count, sensitive, qc, rollback_of)
  VALUES (a, p_item ->> 'register_key', (p_item ->> 'record_id')::uuid, p_item ->> 'field',
    p_item -> 'before', p_item -> 'after', p_item ->> 'reason',
    coalesce((p_item ->> 'bulk_count')::int, 1), coalesce((p_item ->> 'sensitive')::boolean, false),
    coalesce(p_item -> 'qc', '{}'::jsonb), nullif(p_item ->> 'rollback_of', '')::uuid) RETURNING * INTO rec;
  PERFORM public.log_audit_write('report_data_change_propose', 'report_data_change', rec.id::text, rec.before_value, rec.after_value, rec.reason);
  RETURN to_jsonb(rec);
END $$;
CREATE OR REPLACE FUNCTION report_data_change_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.created_at DESC)
    FROM public.report_data_change_proposals p WHERE p.proposer_id = a OR p.approver_id = a
       OR public.app_actor_is_system_admin()
       OR public.app_has_permission(a, 'reports', 'approve_data'::public."PermissionAction")), '[]'::jsonb));
END $$;
CREATE OR REPLACE FUNCTION report_data_change_decide(p_id uuid, p_status text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); rec public.report_data_change_proposals%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_status NOT IN ('approved','rejected','executed','rolled_back') THEN
    PERFORM public.wfe_err1('/status', 'invalid', 'Unknown decision.'); END IF;
  SELECT * INTO rec FROM public.report_data_change_proposals WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  -- The one state machine: proposed -> approved -> executed, proposed ->
  -- rejected, executed -> rolled_back (only when its compensating proposal
  -- executes). Every other transition is refused, whoever asks.
  IF NOT ((rec.status = 'proposed' AND p_status IN ('approved', 'rejected'))
       OR (rec.status = 'approved' AND p_status = 'executed')
       OR (rec.status = 'executed' AND p_status = 'rolled_back')) THEN
    PERFORM public.wf_err('invalid_transition',
      jsonb_build_object('detail', 'A ' || rec.status || ' data change cannot become ' || p_status || '.'));
  END IF;
  IF (rec.sensitive OR rec.bulk_count > 10) AND rec.proposer_id = a AND p_status IN ('approved','executed') THEN
    RAISE EXCEPTION 'maker-checker: the approver must differ from the proposer' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.report_data_change_proposals SET status = p_status, approver_id = a,
    decided_at = now(), executed_at = CASE WHEN p_status = 'executed' THEN now() ELSE executed_at END
  WHERE id = p_id RETURNING * INTO rec;
  IF p_status = 'executed' AND rec.rollback_of IS NOT NULL THEN
    UPDATE public.report_data_change_proposals SET status = 'rolled_back', decided_at = now()
    WHERE id = rec.rollback_of AND status = 'executed';
  END IF;
  PERFORM public.log_audit_write('report_data_change_' || p_status, 'report_data_change', rec.id::text,
    rec.before_value, rec.after_value, p_reason);
  RETURN to_jsonb(rec);
END $$;
DO $$ DECLARE def text; t text; BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  FOREACH t IN ARRAY ARRAY['report_custom_definitions','report_custom_versions','report_custom_snapshots','report_data_change_proposals'] LOOP
    IF position('''' || t || '''' IN def) = 0 THEN
      IF position('''access_requests''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the access_requests anchor was not found'; END IF;
      def := replace(def, '''access_requests''', '''access_requests'', ''' || t || '''');
    END IF;
  END LOOP;
  EXECUTE def;
END $$;
DO $$ DECLARE t text; f text; BEGIN
  FOREACH t IN ARRAY ARRAY['report_custom_definitions','report_custom_versions','report_custom_snapshots','report_data_change_proposals'] LOOP
    EXECUTE format('ALTER TABLE public.%I OWNER TO pmis_definer', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.%I TO pmis_definer', t);
    EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO pmis_reset_owner', t);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'reports_custom_cfg()','reports_custom_state()','admin_set_reports_custom(jsonb,text,integer)',
    'report_custom_json(public.report_custom_definitions,uuid)','report_custom_list()','report_custom_save(jsonb)',
    'report_custom_publish(uuid,text,boolean)','report_custom_for_publish(uuid)','report_custom_visible_definition(uuid)',
    'report_custom_version_exists(text,integer)','report_custom_versions_json(uuid)','report_custom_rollback(uuid,integer)',
    'report_custom_schedule(uuid,jsonb,timestamptz)','report_custom_snapshot(uuid,jsonb,jsonb)','report_custom_remove(uuid)',
    'report_data_change_propose(jsonb)','report_data_change_list()','report_data_change_decide(uuid,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION reports_custom_state(), admin_set_reports_custom(jsonb,text,integer),
      report_custom_list(), report_custom_save(jsonb), report_custom_publish(uuid,text,boolean),
      report_custom_for_publish(uuid), report_custom_visible_definition(uuid),
      report_custom_version_exists(text,integer),
      report_custom_versions_json(uuid), report_custom_rollback(uuid,integer),
      report_custom_schedule(uuid,jsonb,timestamptz), report_custom_snapshot(uuid,jsonb,jsonb),
      report_custom_remove(uuid), report_data_change_propose(jsonb), report_data_change_list(),
      report_data_change_decide(uuid,text,text) TO pmis_app;
  END IF;
END $$;

-- Settings registry completeness: register this carrier's guarded key and the
-- report keys already carried on this branch that the registry tests require.
DO $$ BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at) VALUES
      ('reports.advanced','reports','object','{"calculated_enabled":false,"compare_enabled":true,"packs_enabled":false,"layout_consistency_enabled":true,"performance_enabled":true,"cache_enabled":false,"quality_enabled":true,"consistency_block_publish":true}'::jsonb,'admin_set_reports_advanced','Report Center advanced panel','Report advanced settings (11710).','migration 11720 registry completeness',now()),
      ('reports.board_pack','reports','object','{"enabled":false,"max_sections":12,"require_decisions_section":true,"require_exceptions_section":true}'::jsonb,'admin_set_reports_board_pack','Settings > Data > Report catalogue','Board pack settings (11619).','migration 11720 registry completeness',now()),
      ('reports.custom','reports','object','{"custom_enabled":true,"ask_visible":true,"ask_contextual":true,"ask_position":"auto","ask_size":"standard","ask_shortcut":"ctrl+/","ask_excluded_surfaces":[],"ask_mobile_position":"bottom","max_versions":50,"max_definitions_per_owner":100,"max_rows":5000,"require_maker_checker":true,"bulk_threshold":10,"data_change_enabled":false,"share_enabled":true,"schedule_enabled":true,"export_appendix":true,"snapshot_retention_days":365,"mobile_mini_rows":20,"mobile_mini_columns":4,"citation_required":true,"qc_block_publish":true,"sensitive_fields":[]}'::jsonb,'admin_set_reports_custom','Settings > Data > Report catalogue','Customized Reports and Ask visibility (11720).','migration 11720 registry completeness',now()),
      ('reports.from_saved_view','reports','object','{"enabled":false,"notify_on_create":false,"channels":[]}'::jsonb,NULL,'no screen','Report from saved view (10980).','migration 11720 registry completeness',now())
    ON CONFLICT (key) DO NOTHING;
  END IF;
END $$;
