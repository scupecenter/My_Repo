-- 12312_trust_core: the trust core over document sign-off (1453) and the 0555 markers.
-- Items 1, 2, 3, 5, 9, 18, 23 and Steering 10. One assurance policy and one evidence
-- register; key purposes stay separate and are described by status only (no key
-- material is stored anywhere here). Numbered above the current main maximum
-- (12309) so it does not collide when this carrier is restacked.
-- Mirror: db/sql/12312_trust_core.sql (kept byte-identical).
--
--   1. trust_key_purposes + insert-only status events: purpose, owner, status.
--   2. trust_assurance_policies: scoped by entity/project/doc type/role, visible
--      winning source, assurance 0..3, mandatory/optional/conditional, bounded
--      visible exception/override with a second approver. Mandatory fails closed.
--   3. Frozen copy: source_sha256 is frozen at signing; trust_gate and the API
--      verify compare the current hash, so one changed byte or a replaced file
--      inherits nothing. PAdES/RFC3161 stay policy settings for their carrier.
--   5. document_signoffs gains void/supersede/expire beside revoke: insert-only
--      terminal rows, never a delete; a terminal row blocks later approval and
--      re-requests signing (evidence + central notification).
--   9. 0555 becomes an honest assurance-0 declaration: doc_mark_file says so,
--      it never satisfies a mandatory gate and a replaced file inherits no mark.
--  18. trust_evidence_log: insert-only hash chain (prev_hash -> entry_hash),
--      exportable and independently verifiable; a tampered export breaks.
--  23. trust_event_catalog: one fixed event schema over the central
--      notifications engine (notify_emit, dedupe by evidence id = once each).
--  Steering 10: trust_subject_links bind a decision/minutes/business case/plan
--      to a frozen evidence version; void/revoke/expire/supersede suspends it
--      and a changed evidence hash demands re-presentation, never inheritance.
SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------- settings
INSERT INTO settings (key, value, description, updated_at)
VALUES ('trust.settings', '{"version": 0, "evidence_retention_days": 3650, "anchor_period_days": 1, "verify_public": false, "channels": {"in_app": true, "email": false}, "exception_max_days": 30}'::jsonb,
        'Trust core settings (12312): evidence retention and anchoring, public verification, notification channels, exception bound. Changed only through admin_save_trust_settings.', now())
ON CONFLICT (key) DO NOTHING;
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
DROP TRIGGER IF EXISTS b_settings_trust ON settings;
DROP TRIGGER IF EXISTS b_settings_trust_update ON settings;
DROP TRIGGER IF EXISTS b_settings_trust_delete ON settings;
CREATE TRIGGER b_settings_trust BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'trust.settings') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_trust_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'trust.settings' OR NEW.key = 'trust.settings') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_trust_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'trust.settings') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION trust_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s jsonb;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value INTO s FROM public.settings WHERE key = 'trust.settings';
  RETURN coalesce(s, '{"version":0}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION admin_save_trust_settings(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; nxt jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'trust settings: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF coalesce((p_config ->> 'evidence_retention_days')::int, 0) < 365 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/evidence_retention_days', 'invalid', 'At least 365 days.'))); END IF;
  IF coalesce((p_config ->> 'exception_max_days')::int, 0) NOT BETWEEN 1 AND 365 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/exception_max_days', 'invalid', '1 to 365 days.'))); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'trust.settings' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'trust.settings';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  nxt := (p_config - 'version') || jsonb_build_object('version', v + 1);
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('trust.settings', nxt, 'Trust core settings (12312).', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('trust_settings_update', 'setting', 'trust.settings', cur - 'version', nxt - 'version', btrim(p_reason));
  RETURN nxt;
END $$;

-- ---------------------------------------------------------------- item 1: key purposes (description/status only)
CREATE TABLE IF NOT EXISTS trust_key_purposes (
  purpose text PRIMARY KEY CHECK (purpose ~ '^[a-z][a-z0-9_]{2,60}$'),
  owner_module text NOT NULL,
  description text NOT NULL,
  created_at timestamptz(6) NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS trust_key_purpose_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purpose text NOT NULL REFERENCES trust_key_purposes (purpose) ON DELETE RESTRICT,
  status text NOT NULL CHECK (status IN ('active', 'rotating', 'retired', 'compromised')),
  reason text NOT NULL CHECK (char_length(btrim(reason)) >= 3),
  actor_id uuid REFERENCES users (id),
  created_at timestamptz(6) NOT NULL DEFAULT now()
);
INSERT INTO trust_key_purposes (purpose, owner_module, description) VALUES
  ('document_signoff', 'documents', 'Internal stamp and frozen-copy evidence; no signing key is stored.'),
  ('esign_provider', 'integrations', 'External e-sign provider credentials, held by the provider integration only.'),
  ('report_seal', 'report_center', 'Sealing issued reports; separate from document sign-off.'),
  ('update_signing', 'installer', 'Signed updates; the private key stays outside the system.'),
  ('licence', 'installer', 'Licence issuance; separate from update signing.'),
  ('excel_hmac', 'excel', 'Workbook integrity HMAC; not a document signature.'),
  ('qr_verify', 'documents', 'Signed verification QR payloads; separate from sign-off.')
ON CONFLICT (purpose) DO NOTHING;
INSERT INTO trust_key_purpose_events (purpose, status, reason)
SELECT purpose, 'active', 'seeded by 12312' FROM trust_key_purposes p
WHERE NOT EXISTS (SELECT 1 FROM trust_key_purpose_events e WHERE e.purpose = p.purpose);

CREATE OR REPLACE FUNCTION trust_key_purposes_list() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('purpose', p.purpose, 'owner_module', p.owner_module,
      'description', p.description, 'status', coalesce(e.status, 'active')) ORDER BY p.purpose), '[]'::jsonb)
  FROM public.trust_key_purposes p
  LEFT JOIN LATERAL (SELECT status FROM public.trust_key_purpose_events x WHERE x.purpose = p.purpose ORDER BY x.created_at DESC, x.id DESC LIMIT 1) e ON true
$$;

CREATE OR REPLACE FUNCTION admin_set_key_purpose_status(p_purpose text, p_status text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'key purposes: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  IF p_status NOT IN ('active', 'rotating', 'retired', 'compromised') THEN PERFORM public.wf_err('validation_failed'); END IF;
  INSERT INTO public.trust_key_purpose_events (purpose, status, reason, actor_id)
  VALUES (p_purpose, p_status, btrim(p_reason), public.app_actor());
  PERFORM public.log_audit_write('trust_key_purpose_status', 'trust_key_purpose', p_purpose, NULL,
    jsonb_build_object('status', p_status), btrim(p_reason));
  RETURN public.trust_key_purposes_list();
END $$;

-- ---------------------------------------------------------------- item 23: event catalogue
CREATE TABLE IF NOT EXISTS trust_event_catalog (
  event_type text PRIMARY KEY,
  notification_kind text NOT NULL,
  mandatory boolean NOT NULL DEFAULT false,
  notify boolean NOT NULL DEFAULT true,
  description text NOT NULL
);
INSERT INTO trust_event_catalog (event_type, notification_kind, mandatory, notify, description) VALUES
  ('signed', 'trust_signed', false, true, 'A document was signed at an assurance level.'),
  ('revoked', 'trust_revoked', true, true, 'A sign-off was revoked; later approval is blocked.'),
  ('voided', 'trust_voided', true, true, 'A sign-off was voided without erasing it.'),
  ('superseded', 'trust_superseded', true, true, 'A sign-off was superseded by a newer one.'),
  ('expired', 'trust_expired', true, true, 'A sign-off expired.'),
  ('re_requested', 'trust_re_requested', true, true, 'Signing is requested again after a terminal event.'),
  ('exception_granted', 'trust_exception', true, true, 'A visible, bounded exception was granted.'),
  ('override_used', 'trust_override', true, true, 'A visible override was used; invalid evidence is never flipped.'),
  ('policy_changed', 'trust_policy_changed', false, true, 'The assurance policy changed; old evidence is not re-judged.'),
  ('verification_failed', 'trust_verification_failed', true, true, 'Independent verification of a frozen copy failed.'),
  ('subject_suspended', 'trust_subject_suspended', true, true, 'A steering subject was suspended by its evidence state.'),
  ('marked_only', 'trust_marked_only', false, false, 'Assurance-0 uploader declaration (0555); evidence only, no gate.')
ON CONFLICT (event_type) DO NOTHING;

-- ---------------------------------------------------------------- item 18: evidence hash chain
CREATE TABLE IF NOT EXISTS trust_evidence_log (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  event_type text NOT NULL REFERENCES trust_event_catalog (event_type) ON DELETE RESTRICT,
  doc_kind text CHECK (doc_kind IS NULL OR doc_kind IN ('file', 'generated')),
  doc_ref uuid,
  signoff_id uuid REFERENCES document_signoffs (id) ON DELETE RESTRICT,
  subject_kind text,
  subject_ref uuid,
  actor_id uuid REFERENCES users (id),
  region_id integer,
  source_sha256 text,
  copy_sha256 text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  payload_text text NOT NULL DEFAULT '{}',
  prev_hash text NOT NULL,
  entry_hash text NOT NULL UNIQUE,
  created_at timestamptz(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS trust_evidence_doc_idx ON trust_evidence_log (doc_kind, doc_ref, seq);
CREATE INDEX IF NOT EXISTS trust_evidence_subject_idx ON trust_evidence_log (subject_kind, subject_ref, seq);

CREATE OR REPLACE FUNCTION trust_evidence_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE prev text;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'trust_evidence_log is insert-only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('trust_evidence_log'));
  SELECT entry_hash INTO prev FROM public.trust_evidence_log ORDER BY seq DESC LIMIT 1;
  NEW.prev_hash := coalesce(prev, repeat('0', 64));
  NEW.created_at := now();
  NEW.payload_text := coalesce(NEW.payload, '{}'::jsonb)::text;
  NEW.entry_hash := encode(sha256(convert_to(
    NEW.prev_hash || '|' || NEW.seq::text || '|' || NEW.event_type || '|' ||
    coalesce(NEW.doc_kind, '') || ':' || coalesce(NEW.doc_ref::text, coalesce(NEW.subject_ref::text, '')) || '|' ||
    coalesce(NEW.actor_id::text, '') || '|' || coalesce(NEW.source_sha256, '') || '|' ||
    coalesce(NEW.copy_sha256, '') || '|' || NEW.payload_text, 'UTF8')), 'hex');
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a_trust_evidence_guard ON trust_evidence_log;
CREATE TRIGGER a_trust_evidence_guard BEFORE INSERT OR UPDATE OR DELETE ON trust_evidence_log
  FOR EACH ROW EXECUTE FUNCTION trust_evidence_guard();

-- Central notifications, once per evidence row (dedupe title carries the id).
CREATE OR REPLACE FUNCTION trust_evidence_notify() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cat record; recipients uuid[];
BEGIN
  SELECT * INTO cat FROM public.trust_event_catalog WHERE event_type = NEW.event_type;
  IF cat.event_type IS NULL OR NOT cat.notify THEN RETURN NULL; END IF;
  SELECT array_agg(DISTINCT u) INTO recipients FROM (
    SELECT NEW.actor_id AS u
    UNION SELECT s.signer_id FROM public.document_signoffs s WHERE s.doc_kind = NEW.doc_kind AND s.doc_ref = NEW.doc_ref
    UNION SELECT (NEW.payload ->> 'second_approver_id')::uuid WHERE NEW.payload ? 'second_approver_id'
  ) x WHERE u IS NOT NULL;
  IF recipients IS NOT NULL AND cardinality(recipients) > 0 THEN
    PERFORM public.notify_emit(recipients, cat.notification_kind,
      'trust:' || NEW.event_type || ':' || NEW.id::text,
      jsonb_build_object('event_type', NEW.event_type, 'evidence_id', NEW.id, 'seq', NEW.seq,
        'doc_kind', NEW.doc_kind, 'doc_ref', NEW.doc_ref, 'signoff_id', NEW.signoff_id,
        'subject_kind', NEW.subject_kind, 'subject_ref', NEW.subject_ref,
        'source_sha256', NEW.source_sha256, 'mandatory', cat.mandatory)::text,
      NULL, NULL, NEW.region_id, 'sites.documents', 'title', NULL);
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS z_trust_evidence_notify ON trust_evidence_log;
CREATE TRIGGER z_trust_evidence_notify AFTER INSERT ON trust_evidence_log
  FOR EACH ROW EXECUTE FUNCTION trust_evidence_notify();

CREATE OR REPLACE FUNCTION trust_evidence_export(p_limit integer DEFAULT 1000) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(row_to_json(x)::jsonb ORDER BY x.seq) FROM (
    SELECT seq, id, event_type, doc_kind, doc_ref, signoff_id, subject_kind, subject_ref, actor_id,
           source_sha256, copy_sha256, payload, payload_text, prev_hash, entry_hash, created_at
    FROM public.trust_evidence_log ORDER BY seq DESC LIMIT least(greatest(coalesce(p_limit, 1000), 1), 10000)) x), '[]'::jsonb);
END $$;

-- Recompute the whole chain in SQL; any tampered row breaks it at its seq.
CREATE OR REPLACE FUNCTION trust_verify_chain() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r record; prev text := repeat('0', 64); expect text; n int := 0;
BEGIN
  FOR r IN SELECT * FROM public.trust_evidence_log ORDER BY seq LOOP
    expect := encode(sha256(convert_to(
      r.prev_hash || '|' || r.seq::text || '|' || r.event_type || '|' ||
      coalesce(r.doc_kind, '') || ':' || coalesce(r.doc_ref::text, coalesce(r.subject_ref::text, '')) || '|' ||
      coalesce(r.actor_id::text, '') || '|' || coalesce(r.source_sha256, '') || '|' ||
      coalesce(r.copy_sha256, '') || '|' || r.payload_text, 'UTF8')), 'hex');
    IF r.prev_hash <> prev OR expect <> r.entry_hash THEN
      RETURN jsonb_build_object('ok', false, 'broken_seq', r.seq, 'checked', n);
    END IF;
    prev := r.entry_hash; n := n + 1;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'broken_seq', NULL, 'checked', n, 'head_hash', prev);
END $$;

-- ---------------------------------------------------------------- item 2: scoped assurance policy
CREATE TABLE IF NOT EXISTS trust_assurance_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  entity_key text,
  project_key text,
  doc_type_code text,
  role_code text,
  enabled boolean NOT NULL DEFAULT true,
  requirement text NOT NULL DEFAULT 'optional' CHECK (requirement IN ('mandatory', 'optional', 'conditional')),
  assurance integer NOT NULL DEFAULT 1 CHECK (assurance BETWEEN 0 AND 3),
  allow_exception boolean NOT NULL DEFAULT false,
  allow_override boolean NOT NULL DEFAULT false,
  exception_max_days integer NOT NULL DEFAULT 30 CHECK (exception_max_days BETWEEN 1 AND 365),
  second_approver_required boolean NOT NULL DEFAULT true,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  reason text NOT NULL CHECK (char_length(btrim(reason)) >= 3),
  created_by uuid REFERENCES users (id),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  CHECK (requirement <> 'mandatory' OR assurance >= 1)
);
INSERT INTO trust_assurance_policies (requirement, assurance, reason)
SELECT 'optional', 1, 'seeded global default by 12312'
WHERE NOT EXISTS (SELECT 1 FROM trust_assurance_policies);

CREATE TABLE IF NOT EXISTS trust_exceptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('exception', 'override')),
  doc_kind text CHECK (doc_kind IS NULL OR doc_kind IN ('file', 'generated')),
  doc_ref uuid,
  scope jsonb NOT NULL DEFAULT '{}'::jsonb,
  policy_id uuid REFERENCES trust_assurance_policies (id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (char_length(btrim(reason)) >= 3),
  requested_by uuid NOT NULL REFERENCES users (id),
  second_approver_id uuid REFERENCES users (id),
  starts_at timestamptz(6) NOT NULL DEFAULT now(),
  expires_at timestamptz(6) NOT NULL,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  CHECK (expires_at > starts_at),
  CHECK (second_approver_id IS NULL OR second_approver_id <> requested_by)
);
CREATE INDEX IF NOT EXISTS trust_exceptions_doc_idx ON trust_exceptions (doc_kind, doc_ref, expires_at DESC);

CREATE OR REPLACE FUNCTION trust_resolve_policy(p_scope jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r record; spec int;
BEGIN
  SELECT p.*, ((p.entity_key IS NOT NULL)::int * 8 + (p.project_key IS NOT NULL)::int * 4 +
               (p.doc_type_code IS NOT NULL)::int * 2 + (p.role_code IS NOT NULL)::int) AS specificity
    INTO r
  FROM public.trust_assurance_policies p
  WHERE p.enabled
    AND (p.entity_key IS NULL OR p.entity_key = p_scope ->> 'entity_key')
    AND (p.project_key IS NULL OR p.project_key = p_scope ->> 'project_key')
    AND (p.doc_type_code IS NULL OR p.doc_type_code = p_scope ->> 'doc_type_code')
    AND (p.role_code IS NULL OR p.role_code = p_scope ->> 'role_code')
  ORDER BY specificity DESC, p.seq DESC LIMIT 1;
  IF r.id IS NULL THEN
    RETURN jsonb_build_object('id', NULL, 'source', 'default', 'specificity', 0, 'enabled', true,
      'requirement', 'optional', 'assurance', 1, 'allow_exception', false, 'allow_override', false,
      'exception_max_days', 30, 'second_approver_required', true, 'settings', '{}'::jsonb, 'scope', p_scope);
  END IF;
  spec := r.specificity;
  RETURN jsonb_build_object('id', r.id, 'seq', r.seq, 'specificity', spec,
    'source', CASE WHEN r.entity_key IS NOT NULL THEN 'entity' WHEN r.project_key IS NOT NULL THEN 'project'
                   WHEN r.doc_type_code IS NOT NULL THEN 'doc_type' WHEN r.role_code IS NOT NULL THEN 'role' ELSE 'global' END,
    'enabled', r.enabled, 'requirement', r.requirement, 'assurance', r.assurance,
    'allow_exception', r.allow_exception, 'allow_override', r.allow_override,
    'exception_max_days', r.exception_max_days, 'second_approver_required', r.second_approver_required,
    'settings', r.settings, 'scope', p_scope,
    'policy_scope', jsonb_build_object('entity_key', r.entity_key, 'project_key', r.project_key,
      'doc_type_code', r.doc_type_code, 'role_code', r.role_code));
END $$;

CREATE OR REPLACE FUNCTION admin_save_trust_policy(p_policy jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE new_id uuid;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'trust policy: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  IF coalesce(p_policy ->> 'requirement', 'optional') NOT IN ('mandatory', 'optional', 'conditional')
     OR coalesce((p_policy ->> 'assurance')::int, 1) NOT BETWEEN 0 AND 3
     OR (p_policy ->> 'requirement' = 'mandatory' AND coalesce((p_policy ->> 'assurance')::int, 1) < 1) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/assurance', 'invalid', 'Mandatory assurance is 1 to 3; assurance 0 is declaration only.')));
  END IF;
  INSERT INTO public.trust_assurance_policies
    (entity_key, project_key, doc_type_code, role_code, enabled, requirement, assurance,
     allow_exception, allow_override, exception_max_days, second_approver_required, settings, reason, created_by)
  VALUES (nullif(p_policy ->> 'entity_key', ''), nullif(p_policy ->> 'project_key', ''),
    nullif(p_policy ->> 'doc_type_code', ''), nullif(p_policy ->> 'role_code', ''),
    coalesce((p_policy ->> 'enabled')::boolean, true), coalesce(p_policy ->> 'requirement', 'optional'),
    coalesce((p_policy ->> 'assurance')::int, 1), coalesce((p_policy ->> 'allow_exception')::boolean, false),
    coalesce((p_policy ->> 'allow_override')::boolean, false),
    least(greatest(coalesce((p_policy ->> 'exception_max_days')::int, 30), 1), 365),
    coalesce((p_policy ->> 'second_approver_required')::boolean, true),
    coalesce(p_policy -> 'settings', '{}'::jsonb), btrim(p_reason), public.app_actor())
  RETURNING id INTO new_id;
  INSERT INTO public.trust_evidence_log (event_type, actor_id, payload)
  VALUES ('policy_changed', public.app_actor(),
    jsonb_build_object('policy_id', new_id, 'policy', p_policy, 'reason', btrim(p_reason)));
  PERFORM public.log_audit_write('trust_policy_changed', 'trust_policy', new_id::text, NULL, p_policy, btrim(p_reason));
  RETURN public.trust_resolve_policy(jsonb_build_object(
    'entity_key', p_policy ->> 'entity_key', 'project_key', p_policy ->> 'project_key',
    'doc_type_code', p_policy ->> 'doc_type_code', 'role_code', p_policy ->> 'role_code'));
END $$;

CREATE OR REPLACE FUNCTION trust_grant_exception(p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); pol jsonb; exp_at timestamptz; new_id uuid; kind text := p_input ->> 'kind';
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_input ->> 'reason');
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  IF kind NOT IN ('exception', 'override') THEN PERFORM public.wf_err('validation_failed'); END IF;
  pol := public.trust_resolve_policy(coalesce(p_input -> 'scope', '{}'::jsonb));
  IF kind = 'exception' AND NOT coalesce((pol ->> 'allow_exception')::boolean, false) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF kind = 'override' AND NOT coalesce((pol ->> 'allow_override')::boolean, false) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  exp_at := coalesce((p_input ->> 'expires_at')::timestamptz, now() + interval '7 days');
  IF exp_at <= now() OR exp_at > now() + make_interval(days => coalesce((pol ->> 'exception_max_days')::int, 30)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/expires_at', 'invalid', 'Expiry must be future and within the policy bound.')));
  END IF;
  IF coalesce((pol ->> 'second_approver_required')::boolean, true)
     AND ((p_input ->> 'second_approver_id') IS NULL OR (p_input ->> 'second_approver_id')::uuid = actor) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/second_approver_id', 'invalid', 'A different second approver is required.')));
  END IF;
  INSERT INTO public.trust_exceptions (kind, doc_kind, doc_ref, scope, policy_id, reason, requested_by, second_approver_id, expires_at)
  VALUES (kind, p_input ->> 'doc_kind', (p_input ->> 'doc_ref')::uuid, coalesce(p_input -> 'scope', '{}'::jsonb),
    (pol ->> 'id')::uuid, btrim(p_input ->> 'reason'), actor, (p_input ->> 'second_approver_id')::uuid, exp_at)
  RETURNING id INTO new_id;
  INSERT INTO public.trust_evidence_log (event_type, doc_kind, doc_ref, actor_id, payload)
  VALUES (CASE WHEN kind = 'exception' THEN 'exception_granted' ELSE 'override_used' END,
    p_input ->> 'doc_kind', (p_input ->> 'doc_ref')::uuid, actor,
    jsonb_build_object('exception_id', new_id, 'kind', kind, 'reason', btrim(p_input ->> 'reason'),
      'second_approver_id', p_input ->> 'second_approver_id', 'expires_at', exp_at, 'visible', true));
  RETURN jsonb_build_object('id', new_id, 'kind', kind, 'expires_at', exp_at, 'visible', true, 'policy', pol);
END $$;

-- ---------------------------------------------------------------- items 3, 5, 9: sign-off states
ALTER TABLE document_signoffs ADD COLUMN IF NOT EXISTS assurance integer NOT NULL DEFAULT 1 CHECK (assurance BETWEEN 0 AND 3);
ALTER TABLE document_signoffs ADD COLUMN IF NOT EXISTS policy_id uuid REFERENCES trust_assurance_policies (id) ON DELETE RESTRICT;
ALTER TABLE document_signoffs ADD COLUMN IF NOT EXISTS policy_source jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE document_signoffs ADD COLUMN IF NOT EXISTS frozen_sha256 text;
ALTER TABLE document_signoffs ADD COLUMN IF NOT EXISTS expires_at timestamptz(6);
ALTER TABLE document_signoffs ADD COLUMN IF NOT EXISTS target_id uuid REFERENCES document_signoffs (id) ON DELETE RESTRICT;
ALTER TABLE document_signoffs ADD COLUMN IF NOT EXISTS replacement_id uuid REFERENCES document_signoffs (id) ON DELETE RESTRICT;
ALTER TABLE document_signoffs ADD COLUMN IF NOT EXISTS scope jsonb NOT NULL DEFAULT '{}'::jsonb;
UPDATE document_signoffs SET frozen_sha256 = source_sha256 WHERE frozen_sha256 IS NULL;
UPDATE document_signoffs SET target_id = revokes_id WHERE target_id IS NULL AND revokes_id IS NOT NULL;
ALTER TABLE document_signoffs DROP CONSTRAINT IF EXISTS document_signoffs_event_check;
ALTER TABLE document_signoffs ADD CONSTRAINT document_signoffs_event_check
  CHECK (event IN ('sign', 'revoke', 'void', 'supersede', 'expire'));
ALTER TABLE document_signoffs DROP CONSTRAINT IF EXISTS document_signoffs_shape;
ALTER TABLE document_signoffs ADD CONSTRAINT document_signoffs_shape CHECK (
  (event = 'sign' AND revokes_id IS NULL AND target_id IS NULL AND copy_key IS NOT NULL
     AND copy_sha256 IS NOT NULL AND copy_kind IS NOT NULL AND copy_size IS NOT NULL)
  OR (event IN ('revoke', 'void', 'expire') AND coalesce(target_id, revokes_id) IS NOT NULL
     AND copy_key IS NULL AND char_length(btrim(coalesce(reason, ''))) >= 3)
  OR (event = 'supersede' AND target_id IS NOT NULL AND replacement_id IS NOT NULL
     AND copy_key IS NULL AND char_length(btrim(coalesce(reason, ''))) >= 3));
CREATE UNIQUE INDEX IF NOT EXISTS document_signoffs_one_terminal_idx
  ON document_signoffs (target_id) WHERE event IN ('revoke', 'void', 'expire', 'supersede') AND target_id IS NOT NULL;

-- Current state of one sign row, derived from terminal rows and expiry only.
CREATE OR REPLACE FUNCTION trust_signoff_state(p_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE
    WHEN s.id IS NULL THEN 'none'
    WHEN t.event = 'revoke' THEN 'revoked'
    WHEN t.event = 'void' THEN 'void'
    WHEN t.event = 'supersede' THEN 'superseded'
    WHEN t.event = 'expire' OR (s.expires_at IS NOT NULL AND s.expires_at <= now()) THEN 'expired'
    ELSE 'active' END
  FROM public.document_signoffs s
  LEFT JOIN public.document_signoffs t ON t.target_id = s.id AND t.event IN ('revoke', 'void', 'expire', 'supersede')
  WHERE s.id = p_id AND s.event = 'sign'
$$;

-- The gate. Mirrors evaluateGate() in trust.ts; mandatory fails closed and an
-- exception/override never flips revoked/void/superseded/expired/tampered.
CREATE OR REPLACE FUNCTION trust_gate(p_doc_kind text, p_doc_ref uuid, p_scope jsonb DEFAULT '{}'::jsonb,
                                      p_condition_met boolean DEFAULT true) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE pol jsonb; d record; s record; state text; cur_hash text; exc record; marked boolean;
BEGIN
  pol := public.trust_resolve_policy(coalesce(p_scope, '{}'::jsonb));
  SELECT * INTO d FROM public.signoff_doc(p_doc_kind, p_doc_ref);
  cur_hash := d.sha256;
  SELECT * INTO s FROM public.document_signoffs x
   WHERE x.doc_kind = p_doc_kind AND x.doc_ref = p_doc_ref AND x.event = 'sign'
   ORDER BY x.level DESC, x.created_at DESC LIMIT 1;
  state := CASE WHEN s.id IS NULL THEN 'none' ELSE public.trust_signoff_state(s.id) END;
  IF state = 'active' AND cur_hash IS NOT NULL AND coalesce(s.frozen_sha256, s.source_sha256) <> cur_hash THEN
    state := 'tampered';
  END IF;
  marked := EXISTS (SELECT 1 FROM public.audit_log a WHERE a.action = 'document_file_marked'
                    AND a.entity_id = p_doc_ref::text
                    AND coalesce((a.after ->> 'signed')::boolean, false));
  IF NOT coalesce((pol ->> 'enabled')::boolean, true) OR pol ->> 'requirement' = 'optional'
     OR (pol ->> 'requirement' = 'conditional' AND NOT coalesce(p_condition_met, true)) THEN
    RETURN jsonb_build_object('satisfied', true, 'reason', 'not_required', 'via', 'not_required',
      'state', state, 'policy', pol, 'signoff_id', s.id, 'marked_only', marked AND s.id IS NULL);
  END IF;
  IF state IN ('revoked', 'void', 'superseded', 'expired', 'tampered') THEN
    RETURN jsonb_build_object('satisfied', false, 'reason', 'evidence_' || state, 'via', NULL,
      'state', state, 'policy', pol, 'signoff_id', s.id, 'visible_exception', false);
  END IF;
  IF s.id IS NULL AND marked THEN
    RETURN jsonb_build_object('satisfied', false, 'reason', 'assurance_0_declaration_only', 'via', NULL,
      'state', 'marked_only', 'achieved_assurance', 0, 'policy', pol, 'visible_exception', false);
  END IF;
  IF state = 'active' AND coalesce(s.assurance, 1) >= coalesce((pol ->> 'assurance')::int, 1) THEN
    RETURN jsonb_build_object('satisfied', true, 'reason', 'evidence_active', 'via', 'evidence',
      'state', state, 'achieved_assurance', s.assurance, 'policy', pol, 'signoff_id', s.id,
      'frozen_sha256', coalesce(s.frozen_sha256, s.source_sha256), 'current_sha256', cur_hash);
  END IF;
  SELECT * INTO exc FROM public.trust_exceptions e
   WHERE (e.doc_ref = p_doc_ref OR (e.doc_ref IS NULL
     AND (e.scope ->> 'entity_key' IS NULL OR e.scope ->> 'entity_key' = p_scope ->> 'entity_key')
     AND (e.scope ->> 'project_key' IS NULL OR e.scope ->> 'project_key' = p_scope ->> 'project_key')
     AND (e.scope ->> 'doc_type_code' IS NULL OR e.scope ->> 'doc_type_code' = p_scope ->> 'doc_type_code')
     AND (e.scope ->> 'role_code' IS NULL OR e.scope ->> 'role_code' = p_scope ->> 'role_code')))
   ORDER BY e.created_at DESC LIMIT 1;
  IF exc.id IS NOT NULL THEN
    IF exc.expires_at <= now() THEN
      RETURN jsonb_build_object('satisfied', false, 'reason', exc.kind || '_expired', 'via', NULL,
        'state', state, 'policy', pol, 'signoff_id', s.id, 'visible_exception', true);
    END IF;
    IF (exc.kind = 'exception' AND coalesce((pol ->> 'allow_exception')::boolean, false))
       OR (exc.kind = 'override' AND coalesce((pol ->> 'allow_override')::boolean, false)) THEN
      RETURN jsonb_build_object('satisfied', true, 'reason', exc.kind || '_visible', 'via', exc.kind,
        'state', state, 'policy', pol, 'signoff_id', s.id, 'exception_id', exc.id, 'visible_exception', true);
    END IF;
  END IF;
  RETURN jsonb_build_object('satisfied', false,
    'reason', CASE WHEN s.id IS NULL THEN 'evidence_missing' ELSE 'assurance_insufficient' END,
    'via', NULL, 'state', state, 'policy', pol, 'signoff_id', s.id, 'visible_exception', false);
END $$;

-- Guard: 1453 rules plus policy, frozen hash and the new terminal events.
CREATE OR REPLACE FUNCTION document_signoffs_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); d record; st jsonb; steps int; tl int;
        tgt public.document_signoffs; l1 public.document_signoffs; l2 public.document_signoffs;
        u record; pol jsonb; gate jsonb; scope jsonb;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'document_signoffs is insert-only' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext(NEW.doc_ref::text));
  st := public.signoff_settings_json();
  IF NOT coalesce((st ->> 'enabled')::boolean, false) AND NOT (NEW.event = 'expire' AND public.app_ctx_get('job_name') IS NOT NULL) THEN PERFORM public.wf_err('feature_off'); END IF;
  IF NOT public.app_ctx_stepup() AND NOT (NEW.event = 'expire' AND public.app_ctx_get('job_name') IS NOT NULL) THEN PERFORM public.wf_err('step_up_required'); END IF;
  SELECT x.display_name, x.employee_id INTO u FROM public.users x WHERE x.id = a;
  NEW.signer_id := a; NEW.signer_name := coalesce(u.display_name, ''); NEW.signer_employee_id := u.employee_id;
  NEW.created_at := now();
  IF NEW.event = 'sign' THEN
    SELECT * INTO d FROM public.signoff_doc(NEW.doc_kind, NEW.doc_ref);
    IF d.site_id IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The document does not exist or cannot be signed.')); END IF;
    IF d.mime LIKE 'image/%' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/doc_ref', 'not_supported', 'A photo is not signed.'))); END IF;
    IF NOT public.signoff_actor_may(NEW.doc_kind, NEW.doc_ref, d.region_id) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You do not hold the sign-off right for this region.')); END IF;
    NEW.site_id := d.site_id; NEW.region_id := d.region_id; NEW.source_sha256 := d.sha256;
    NEW.frozen_sha256 := d.sha256;  -- frozen at signing; a replaced file is a new doc_ref and inherits nothing
    NEW.assurance := 1;             -- internal stamp + step-up; assurance 2/3 arrive only through their provider carriers
    scope := coalesce(NEW.scope, '{}'::jsonb) || jsonb_build_object(
      'entity_key', coalesce(NEW.scope ->> 'entity_key', d.region_id::text),
      'project_key', coalesce(NEW.scope ->> 'project_key', d.site_id::text));
    NEW.scope := scope;
    pol := public.trust_resolve_policy(scope);
    NEW.policy_id := (pol ->> 'id')::uuid; NEW.policy_source := pol;
    IF pol ->> 'requirement' IN ('mandatory', 'conditional')
       AND coalesce((pol ->> 'assurance')::int, 1) > 1 THEN
      gate := public.trust_gate(NEW.doc_kind, NEW.doc_ref, scope, true);
      IF NOT coalesce((gate ->> 'satisfied')::boolean, false) THEN
        PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail',
          'Policy requires assurance ' || (pol ->> 'assurance') || ' from ' || (pol ->> 'source') ||
          '; internal signing is assurance 1 and no valid exception applies.'));
      END IF;
    END IF;
    steps := coalesce((st ->> 'steps')::int, 2);
    IF d.task_id IS NOT NULL THEN tl := public.wf_task_levels(d.task_id); IF tl IS NOT NULL THEN steps := least(steps, greatest(tl, 1)); END IF; END IF;
  ELSE
    NEW.target_id := coalesce(NEW.target_id, NEW.revokes_id);
    IF NEW.event = 'revoke' THEN NEW.revokes_id := NEW.target_id; END IF;
    SELECT * INTO tgt FROM public.document_signoffs s WHERE s.id = NEW.target_id;
    IF tgt.id IS NULL OR tgt.event <> 'sign' OR tgt.doc_kind <> NEW.doc_kind OR tgt.doc_ref <> NEW.doc_ref THEN
      PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The sign-off does not exist.'));
    END IF;
    IF public.trust_signoff_state(tgt.id) <> 'active' AND NEW.event <> 'expire' THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The sign-off is already terminal.'));
    END IF;
    IF NEW.event = 'supersede' THEN
      IF NEW.replacement_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.document_signoffs r WHERE r.id = NEW.replacement_id AND r.event = 'sign'
          AND r.doc_kind = NEW.doc_kind AND r.level = tgt.level AND public.trust_signoff_state(r.id) = 'active') THEN
        PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Supersede needs an active replacement sign-off.'));
      END IF;
    END IF;
    IF tgt.signer_id <> a AND NOT public.app_actor_is_system_admin() THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the signer or a System Admin ends a sign-off.'));
    END IF;
    NEW.site_id := tgt.site_id; NEW.region_id := tgt.region_id;
    NEW.source_sha256 := tgt.source_sha256; NEW.frozen_sha256 := coalesce(tgt.frozen_sha256, tgt.source_sha256);
    NEW.assurance := tgt.assurance; NEW.policy_id := tgt.policy_id; NEW.policy_source := tgt.policy_source;
    NEW.scope := tgt.scope; NEW.level := tgt.level;
  END IF;
  SELECT * INTO l1 FROM public.document_signoffs s WHERE s.doc_kind = NEW.doc_kind AND s.doc_ref = NEW.doc_ref AND s.event = 'sign' AND s.level = 1
    AND public.trust_signoff_state(s.id) = 'active' ORDER BY s.created_at DESC LIMIT 1;
  SELECT * INTO l2 FROM public.document_signoffs s WHERE s.doc_kind = NEW.doc_kind AND s.doc_ref = NEW.doc_ref AND s.event = 'sign' AND s.level = 2
    AND public.trust_signoff_state(s.id) = 'active' ORDER BY s.created_at DESC LIMIT 1;
  IF NEW.event = 'sign' THEN
    IF NEW.level > steps THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This document needs fewer sign-offs.')); END IF;
    IF NEW.level = 1 AND l1.id IS NOT NULL THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Level 1 is already signed.')); END IF;
    IF NEW.level = 2 THEN
      IF l1.id IS NULL THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Level 1 signs first.')); END IF;
      IF l2.id IS NOT NULL THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Level 2 is already signed.')); END IF;
      IF l1.signer_id = a THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Level 2 is signed by another person.')); END IF;
    END IF;
    IF NEW.copy_key !~ '^signoff/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/copy_key', 'invalid', 'Not a copy key.'))); END IF;
  ELSE
    IF tgt.level = 1 AND l2.id IS NOT NULL AND NEW.event IN ('revoke', 'void') THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'End level 2 first.'));
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- Evidence + audit + re-request + steering suspension, in the same transaction.
CREATE OR REPLACE FUNCTION document_signoffs_audit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE ev text; subj record;
BEGIN
  -- grant-gate: trigger-only audit writer; the guarded document_signoffs insert is the caller check.
  ev := CASE NEW.event WHEN 'sign' THEN 'signed' WHEN 'revoke' THEN 'revoked'
                       WHEN 'void' THEN 'voided' WHEN 'supersede' THEN 'superseded' ELSE 'expired' END;
  INSERT INTO public.trust_evidence_log (event_type, doc_kind, doc_ref, signoff_id, actor_id, region_id,
                                         source_sha256, copy_sha256, payload)
  VALUES (ev, NEW.doc_kind, NEW.doc_ref, NEW.id, NEW.signer_id, NEW.region_id,
          coalesce(NEW.frozen_sha256, NEW.source_sha256), NEW.copy_sha256,
          jsonb_build_object('level', NEW.level, 'assurance', NEW.assurance, 'target_id', NEW.target_id,
            'replacement_id', NEW.replacement_id, 'reason', NEW.reason, 'policy_source', NEW.policy_source,
            'scope', NEW.scope, 'expires_at', NEW.expires_at));
  PERFORM public.log_audit_write('document_signoff_' || NEW.event, 'document', NEW.doc_ref::text, NULL,
    jsonb_build_object('signoff_id', NEW.id, 'kind', NEW.doc_kind, 'level', NEW.level, 'assurance', NEW.assurance,
      'copy_kind', NEW.copy_kind, 'source_sha256', NEW.source_sha256, 'copy_sha256', NEW.copy_sha256,
      'target_id', NEW.target_id, 'replacement_id', NEW.replacement_id),
    NEW.reason, NEW.site_id, NEW.region_id);
  IF NEW.event IN ('revoke', 'void', 'expire', 'supersede') THEN
    INSERT INTO public.trust_evidence_log (event_type, doc_kind, doc_ref, signoff_id, actor_id, region_id, source_sha256, payload)
    VALUES ('re_requested', NEW.doc_kind, NEW.doc_ref, NEW.target_id, NEW.signer_id, NEW.region_id,
            coalesce(NEW.frozen_sha256, NEW.source_sha256),
            jsonb_build_object('because', ev, 'level', NEW.level, 'replacement_id', NEW.replacement_id));
    FOR subj IN SELECT * FROM public.trust_subject_links l WHERE l.signoff_id = NEW.target_id LOOP
      INSERT INTO public.trust_evidence_log (event_type, doc_kind, doc_ref, signoff_id, subject_kind, subject_ref,
                                             actor_id, region_id, source_sha256, payload)
      VALUES ('subject_suspended', NEW.doc_kind, NEW.doc_ref, NEW.target_id, subj.subject_kind, subj.subject_ref,
              NEW.signer_id, NEW.region_id, coalesce(NEW.frozen_sha256, NEW.source_sha256),
              jsonb_build_object('because', ev, 'action', 're_present'));
    END LOOP;
  END IF;
  RETURN NULL;
END $$;

-- Expire due sign-offs (admin/job door; each expiry is a terminal row).
CREATE OR REPLACE FUNCTION trust_expire_due() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record; n int := 0;
BEGIN
  IF NOT public.app_actor_is_system_admin() AND public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'expire due: System Admin or job only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  FOR r IN SELECT * FROM public.document_signoffs s WHERE s.event = 'sign'
           AND s.expires_at IS NOT NULL AND s.expires_at <= now()
           AND public.trust_signoff_state(s.id) = 'expired'
           AND NOT EXISTS (SELECT 1 FROM public.document_signoffs t WHERE t.target_id = s.id) LOOP
    INSERT INTO public.document_signoffs (event, doc_kind, doc_ref, level, target_id, reason)
    VALUES ('expire', r.doc_kind, r.doc_ref, r.level, r.id, 'sign-off expiry reached');
    n := n + 1;
  END LOOP;
  RETURN jsonb_build_object('expired', n);
END $$;

-- Slot approval gate: a mandatory policy blocks approval until the gate passes.
CREATE OR REPLACE FUNCTION trust_slot_approval_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE f record; gate jsonb; scope jsonb;
BEGIN
  IF NEW.status::text = 'approved' AND OLD.status::text <> 'approved' THEN
    SELECT df.id, dt.code INTO f FROM public.document_files df
      JOIN public.document_types dt ON dt.id = NEW.doc_type_id
     WHERE df.slot_id = NEW.id AND df.is_current AND df.withdrawn_at IS NULL
     ORDER BY df.version DESC LIMIT 1;
    scope := jsonb_build_object('entity_key', NEW.region_id::text, 'project_key', NEW.site_id::text,
                                'doc_type_code', f.code);
    gate := public.trust_gate('file', f.id, scope, true);
    IF (gate -> 'policy' ->> 'requirement') = 'mandatory'
       AND NOT coalesce((gate ->> 'satisfied')::boolean, false) THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail',
        'Trust gate: ' || (gate ->> 'reason') || ' (policy source ' || (gate -> 'policy' ->> 'source') || ').'));
    END IF;
    IF gate ->> 'via' IN ('exception', 'override') THEN
      INSERT INTO public.trust_evidence_log (event_type, doc_kind, doc_ref, actor_id, region_id, payload)
      VALUES (CASE WHEN gate ->> 'via' = 'exception' THEN 'exception_granted' ELSE 'override_used' END,
              'file', f.id, public.app_actor(), NEW.region_id,
              jsonb_build_object('slot_id', NEW.id, 'gate', gate, 'visible', true));
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS z_trust_slot_approval_guard ON document_slots;
CREATE TRIGGER z_trust_slot_approval_guard BEFORE UPDATE OF status ON document_slots
  FOR EACH ROW EXECUTE FUNCTION trust_slot_approval_guard();

-- ---------------------------------------------------------------- item 9: honest assurance 0
CREATE OR REPLACE FUNCTION doc_mark_file(p_file uuid, p_signed boolean, p_stamped boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); f public.document_files%ROWTYPE; s public.document_slots%ROWTYPE; res jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'document marks: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO f FROM public.document_files WHERE id = p_file;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO s FROM public.document_slots WHERE id = f.slot_id;
  IF NOT public.app_region_read(s.is_global, s.region_id) THEN PERFORM public.wf_err('not_found'); END IF;
  IF f.uploaded_by <> actor THEN
    PERFORM public.wf_err('not_eligible_holder', jsonb_build_object('detail', 'Only the person who uploaded a version marks it as the signed or stamped copy.'));
  END IF;
  -- Assurance 0: the uploader's declaration only. No hash of a signer, no
  -- identity proof, no gate: it never satisfies a mandatory policy, and the
  -- mark is bound to this file id so a replaced file inherits nothing.
  res := jsonb_build_object('signed', coalesce(p_signed, false), 'stamped', coalesce(p_stamped, false),
    'assurance', 0, 'declaration_only', true, 'gate_satisfied', false, 'file_sha256', f.sha256);
  PERFORM public.log_audit_write('document_file_marked', 'document_file', p_file::text, NULL, res,
    'Assurance-0 declaration: signed / stamped copy marker (not a signature)', NULL, s.region_id);
  INSERT INTO public.trust_evidence_log (event_type, doc_kind, doc_ref, actor_id, region_id, source_sha256, payload)
  VALUES ('marked_only', 'file', p_file, actor, s.region_id, f.sha256, res);
  RETURN res;
END $$;


-- Independent verification outcome (API recomputes SHA-256 over the frozen
-- copy bytes; a failure becomes evidence + a mandatory central notification).
CREATE OR REPLACE FUNCTION trust_record_verification(p_signoff uuid, p_ok boolean, p_actual_sha256 text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.document_signoffs WHERE id = p_signoff AND event = 'sign';
  IF s.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT coalesce(p_ok, false) THEN
    INSERT INTO public.trust_evidence_log (event_type, doc_kind, doc_ref, signoff_id, actor_id, region_id, source_sha256, copy_sha256, payload)
    VALUES ('verification_failed', s.doc_kind, s.doc_ref, s.id, public.app_actor(), s.region_id,
            coalesce(s.frozen_sha256, s.source_sha256), p_actual_sha256,
            jsonb_build_object('expected_copy_sha256', s.copy_sha256, 'actual_copy_sha256', p_actual_sha256));
  END IF;
  RETURN jsonb_build_object('ok', coalesce(p_ok, false), 'state', public.trust_signoff_state(s.id),
    'frozen_sha256', coalesce(s.frozen_sha256, s.source_sha256), 'expected_copy_sha256', s.copy_sha256);
END $$;

-- ---------------------------------------------------------------- Steering 10: subject links
CREATE TABLE IF NOT EXISTS trust_subject_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_kind text NOT NULL CHECK (subject_kind IN
    ('steering_decision', 'steering_minutes', 'business_case', 'plan', 'document', 'report')),
  subject_ref uuid NOT NULL,
  doc_kind text NOT NULL CHECK (doc_kind IN ('file', 'generated')),
  doc_ref uuid NOT NULL,
  signoff_id uuid REFERENCES document_signoffs (id) ON DELETE RESTRICT,
  frozen_sha256 text NOT NULL,
  created_by uuid REFERENCES users (id),
  created_at timestamptz(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS trust_subject_links_subject_idx ON trust_subject_links (subject_kind, subject_ref, created_at DESC);

CREATE OR REPLACE FUNCTION trust_subject_link(p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); s record; new_id uuid;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_input ->> 'reason');
  SELECT * INTO s FROM public.document_signoffs x WHERE x.id = (p_input ->> 'signoff_id')::uuid AND x.event = 'sign';
  IF s.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  INSERT INTO public.trust_subject_links (subject_kind, subject_ref, doc_kind, doc_ref, signoff_id, frozen_sha256, created_by)
  VALUES (p_input ->> 'subject_kind', (p_input ->> 'subject_ref')::uuid, s.doc_kind, s.doc_ref, s.id,
          coalesce(s.frozen_sha256, s.source_sha256), actor)
  RETURNING id INTO new_id;
  RETURN jsonb_build_object('id', new_id, 'frozen_sha256', coalesce(s.frozen_sha256, s.source_sha256),
                            'state', public.trust_subject_state(p_input ->> 'subject_kind', (p_input ->> 'subject_ref')::uuid, NULL));
END $$;

CREATE OR REPLACE FUNCTION trust_subject_state(p_kind text, p_ref uuid, p_current_sha256 text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE l record; state text; cur text;
BEGIN
  SELECT * INTO l FROM public.trust_subject_links x
   WHERE x.subject_kind = p_kind AND x.subject_ref = p_ref ORDER BY x.created_at DESC LIMIT 1;
  IF l.id IS NULL THEN RETURN jsonb_build_object('state', 'unlinked', 'action', 'link_evidence'); END IF;
  state := public.trust_signoff_state(l.signoff_id);
  cur := coalesce(p_current_sha256, (SELECT d.sha256 FROM public.signoff_doc(l.doc_kind, l.doc_ref) d));
  IF cur IS NOT NULL AND cur <> l.frozen_sha256 THEN
    RETURN jsonb_build_object('state', 'represent_required', 'action', 're_present',
      'frozen_sha256', l.frozen_sha256, 'current_sha256', cur, 'signoff_id', l.signoff_id);
  END IF;
  IF state <> 'active' THEN
    RETURN jsonb_build_object('state', 'suspended', 'action', 're_present', 'evidence_state', state,
      'frozen_sha256', l.frozen_sha256, 'signoff_id', l.signoff_id);
  END IF;
  RETURN jsonb_build_object('state', 'valid', 'action', 'none', 'evidence_state', state,
    'frozen_sha256', l.frozen_sha256, 'signoff_id', l.signoff_id);
END $$;

GRANT SELECT ON public.audit_log, public.document_files, public.document_slots, public.document_types TO pmis_definer;

-- ---------------------------------------------------------------- RLS, grants, reset coverage
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['trust_key_purposes', 'trust_key_purpose_events', 'trust_event_catalog',
    'trust_evidence_log', 'trust_assurance_policies', 'trust_exceptions', 'trust_subject_links'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS trust_definer_all ON %I', t);
    EXECUTE format('CREATE POLICY trust_definer_all ON %I TO pmis_definer USING (true) WITH CHECK (true)', t);
    EXECUTE format('DROP POLICY IF EXISTS trust_app_read ON %I', t);
    EXECUTE format('CREATE POLICY trust_app_read ON %I FOR SELECT TO pmis_app USING (public.app_actor() IS NOT NULL)', t);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT ON %I TO pmis_definer', t);
    EXECUTE format('GRANT SELECT ON %I TO pmis_app', t);
    EXECUTE format('GRANT SELECT, UPDATE ON %I TO pmis_reset_owner', t);
  END LOOP;
END $$;

DROP POLICY IF EXISTS trust_app_read ON trust_evidence_log;
CREATE POLICY trust_app_read ON trust_evidence_log FOR SELECT TO pmis_app
  USING (public.app_actor() IS NOT NULL AND (region_id IS NULL OR public.app_region_check(region_id)));

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'trust_settings_json()', 'admin_save_trust_settings(jsonb, text, integer)',
    'trust_key_purposes_list()', 'admin_set_key_purpose_status(text, text, text)',
    'trust_evidence_guard()', 'trust_evidence_notify()', 'trust_evidence_export(integer)', 'trust_verify_chain()',
    'trust_resolve_policy(jsonb)', 'admin_save_trust_policy(jsonb, text)', 'trust_grant_exception(jsonb)',
    'trust_signoff_state(uuid)', 'trust_gate(text, uuid, jsonb, boolean)', 'trust_expire_due()',
    'trust_slot_approval_guard()', 'trust_record_verification(uuid, boolean, text)', 'trust_subject_link(jsonb)', 'trust_subject_state(text, uuid, text)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION trust_settings_json(), admin_save_trust_settings(jsonb, text, integer),
      trust_key_purposes_list(), admin_set_key_purpose_status(text, text, text),
      trust_evidence_export(integer), trust_verify_chain(), trust_resolve_policy(jsonb),
      admin_save_trust_policy(jsonb, text), trust_grant_exception(jsonb), trust_signoff_state(uuid),
      trust_gate(text, uuid, jsonb, boolean), trust_expire_due(),
      trust_record_verification(uuid, boolean, text), trust_subject_link(jsonb), trust_subject_state(text, uuid, text) TO pmis_app;
  END IF;
END $$;

DO $$
DECLARE def text; t text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  FOREACH t IN ARRAY ARRAY['trust_key_purposes', 'trust_key_purpose_events', 'trust_event_catalog',
    'trust_evidence_log', 'trust_assurance_policies', 'trust_exceptions', 'trust_subject_links'] LOOP
    IF position('''' || t || '''' IN def) = 0 THEN
      IF position('''document_signoffs''' IN def) > 0 THEN
        def := replace(def, '''document_signoffs''', '''document_signoffs'', ''' || t || '''');
      ELSIF position('''company_score_config''' IN def) > 0 THEN
        def := replace(def, '''company_score_config''', '''company_score_config'', ''' || t || '''');
      ELSE
        RAISE EXCEPTION 'data_reset_plan: no anchor found for %', t;
      END IF;
    END IF;
  END LOOP;
  EXECUTE def;
END $$;
