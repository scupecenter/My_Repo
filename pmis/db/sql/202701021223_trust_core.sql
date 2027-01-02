-- 202701021223_trust_core: the trust core over document sign-off (1453) and the 0555 markers.
-- Lexicographic migration order (migration-reservations.md) applies this file BEFORE
-- 202701021224_document_signoff ('12316' < '1453'), so nothing here may create, alter or
-- reference document_signoffs in DDL: the sign-off columns, constraints, foreign keys,
-- gate/guard/audit/expire/verify doors and the document-visible evidence policies are
-- late-bound in 1453, which sorts after this file. Functions below that mention
-- document_signoffs do so only inside plpgsql bodies resolved at call time, in a
-- complete install where 1453 has applied.
-- Items 1, 2, 3, 5, 9, 18, 23 and Steering 10. One assurance policy and one evidence
-- register; key purposes stay separate and are described by status only (no key
-- material is stored anywhere here). Numbered above the current main maximum
-- (12309) so it does not collide when this carrier is restacked.
-- Mirror: db/sql/202701021223_trust_core.sql (kept byte-identical).
--
--   1. trust_key_purposes + insert-only status events: purpose, owner, status.
--   2. trust_assurance_policies: scoped by entity/project/doc type/role, visible
--      winning source, assurance 0..3, mandatory/optional/conditional, bounded
--      visible exception/override with a second approver. Mandatory fails closed.
--   3. Frozen copy: source_sha256 is frozen at signing; trust_gate and the API
--      verify compare the current hash, so one changed byte or a replaced file
--      inherits nothing. PAdES/RFC3161 stay policy settings for their carrier.
--   5. document_signoffs gains void/supersede/expire beside revoke (late-bound in
--      1453): insert-only terminal rows, never a delete; a terminal row blocks later
--      approval and re-requests signing (evidence + central notification).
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
VALUES ('trust.settings', '{"version": 0, "enabled": false, "evidence_retention_days": 3650, "anchor_period_days": 1, "verify_public": false, "channels": {"in_app": true, "email": false}, "exception_max_days": 30}'::jsonb,
        'Trust core settings (12316): evidence retention and anchoring, public verification, notification channels, exception bound. Changed only through admin_save_trust_settings.', now())
ON CONFLICT (key) DO NOTHING;
GRANT SELECT, INSERT, UPDATE ON settings TO sham_definer;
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
  -- Projection, never the stored object whole: only the known non-secret
  -- activation keys are ever returned, so no secret can be displayed here.
  RETURN jsonb_build_object(
    'version', coalesce((s ->> 'version')::int, 0),
    'enabled', coalesce((s ->> 'enabled')::boolean, false),
    'evidence_retention_days', coalesce((s ->> 'evidence_retention_days')::int, 3650),
    'anchor_period_days', coalesce((s ->> 'anchor_period_days')::int, 1),
    'verify_public', coalesce((s ->> 'verify_public')::boolean, false),
    'exception_max_days', coalesce((s ->> 'exception_max_days')::int, 30),
    'channels', jsonb_build_object(
      'in_app', coalesce((s -> 'channels' ->> 'in_app')::boolean, true),
      'email', coalesce((s -> 'channels' ->> 'email')::boolean, false)));
END $$;

CREATE OR REPLACE FUNCTION admin_save_trust_settings(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; nxt jsonb; kk text;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'trust settings: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF coalesce((p_config ->> 'evidence_retention_days')::int, 0) < 365 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/evidence_retention_days', 'invalid', 'At least 365 days.'))); END IF;
  IF coalesce((p_config ->> 'exception_max_days')::int, 0) NOT BETWEEN 1 AND 365 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/exception_max_days', 'invalid', '1 to 365 days.'))); END IF;
  IF jsonb_typeof(p_config -> 'enabled') IS DISTINCT FROM 'boolean' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'invalid', 'true or false; activation is explicit, never assumed.'))); END IF;
  IF coalesce((p_config ->> 'anchor_period_days')::int, 0) NOT BETWEEN 1 AND 365 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/anchor_period_days', 'invalid', '1 to 365 days.'))); END IF;
  IF p_config ? 'verify_public' AND jsonb_typeof(p_config -> 'verify_public') IS DISTINCT FROM 'boolean' THEN PERFORM public.wf_err('validation_failed'); END IF;
  -- Whitelist, like admin_save_signoff_settings: an unknown key (a provider
  -- secret above all) is refused, never stored in this non-secret setting
  -- and never echoed by trust_settings_json or the audit copy below.
  FOR kk IN SELECT jsonb_object_keys(p_config) LOOP
    IF kk NOT IN ('enabled', 'evidence_retention_days', 'anchor_period_days', 'verify_public', 'exception_max_days', 'channels') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/' || kk, 'unknown_key', 'Unknown key.')));
    END IF;
  END LOOP;
  IF p_config ? 'channels' AND (jsonb_typeof(p_config -> 'channels') <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_config -> 'channels') k WHERE k NOT IN ('in_app', 'email'))
     OR EXISTS (SELECT 1 FROM jsonb_each(p_config -> 'channels') e WHERE jsonb_typeof(e.value) <> 'boolean')) THEN PERFORM public.wf_err('validation_failed'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'trust.settings' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'trust.settings';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  nxt := jsonb_build_object(
    'version', v + 1,
    'enabled', p_config -> 'enabled',
    'evidence_retention_days', (p_config ->> 'evidence_retention_days')::int,
    'anchor_period_days', (p_config ->> 'anchor_period_days')::int,
    'verify_public', coalesce((p_config ->> 'verify_public')::boolean, false),
    'exception_max_days', (p_config ->> 'exception_max_days')::int,
    'channels', jsonb_build_object(
      'in_app', coalesce((p_config -> 'channels' ->> 'in_app')::boolean, true),
      'email', coalesce((p_config -> 'channels' ->> 'email')::boolean, false)));
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('trust.settings', nxt, 'Trust core settings (12316).', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('trust_settings_update', 'setting', 'trust.settings', (public.trust_settings_json() - 'version'), nxt - 'version', btrim(p_reason));
  RETURN nxt;
END $$;

-- The activation switch is real: mandatory trust doors check it and fail closed
-- while it is off (trust_gate, trust_grant_exception, trust_subject_link,
-- trust_record_verification in 1453). Setup doors (policy, settings, key-purpose
-- status) stay open so an admin can prepare, then activate.
CREATE OR REPLACE FUNCTION trust_enabled() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  -- grant-gate: internal activation read for the trust doors; each caller door checks the signed actor.
  RETURN coalesce((SELECT (value ->> 'enabled')::boolean FROM public.settings WHERE key = 'trust.settings'), false);
END $$;

-- May this person act on trust for a document? A System Admin, or the holder of
-- the document's sign_documents right (signoff_actor_may, 1453, resolved at call
-- time). Scope-wide actions (no document) are System Admin only. A named second
-- approver is checked with the same rule for their own id, never trusted as typed.
CREATE OR REPLACE FUNCTION trust_actor_authorised(p_user uuid, p_doc_kind text, p_doc_ref uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE d record;
BEGIN
  -- grant-gate: internal authority helper for the trust doors; the caller door checks the signed actor.
  IF p_user IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user AND u.status = 'active') THEN RETURN false; END IF;
  IF public.app_user_is_system_admin(p_user) THEN RETURN true; END IF;
  IF p_doc_kind IS NULL OR p_doc_ref IS NULL THEN RETURN false; END IF;
  SELECT * INTO d FROM public.signoff_doc(p_doc_kind, p_doc_ref);
  IF d.site_id IS NULL THEN RETURN false; END IF;
  -- The sign_documents grid right of the document module in its region, judged for
  -- p_user directly (assignments, profiles, delegations), whoever the caller is.
  RETURN EXISTS (
    SELECT 1 FROM public.user_role_assignments ua
    WHERE ua.user_id = p_user AND ua.valid_from <= now() AND (ua.valid_to IS NULL OR ua.valid_to > now())
      AND (ua.all_regions OR EXISTS (SELECT 1 FROM public.user_role_assignment_regions r WHERE r.assignment_id = ua.id AND r.region_id = d.region_id))
      AND EXISTS (SELECT 1 FROM public.user_role_assignment_profiles ap
                  JOIN public.permission_profiles pp ON pp.id = ap.profile_id AND pp.is_active
                  JOIN public.permission_grants g ON g.profile_id = pp.id AND g.action = 'sign_documents'::"PermissionAction"
                  WHERE ap.assignment_id = ua.id AND (d.module_key = g.module_key OR d.module_key LIKE g.module_key || '.%')
                    AND (ua.all_modules OR EXISTS (SELECT 1 FROM public.user_role_assignment_modules m
                                                   WHERE m.assignment_id = ua.id AND m.module_key = split_part(g.module_key, '.', 1))))
  ) OR EXISTS (
    SELECT 1 FROM public.app_user_delegations(p_user) x(id) JOIN public.delegations dl ON dl.id = x.id
    WHERE public.deleg_covers(dl.id, d.module_key, 'sign_documents'::"PermissionAction")
      AND (dl.all_regions OR EXISTS (SELECT 1 FROM public.delegation_regions dr WHERE dr.delegation_id = dl.id AND dr.region_id = d.region_id))
  );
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
SELECT purpose, 'active', 'seeded by 12316' FROM trust_key_purposes p
WHERE NOT EXISTS (SELECT 1 FROM trust_key_purpose_events e WHERE e.purpose = p.purpose);

CREATE OR REPLACE FUNCTION trust_key_purposes_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('purpose', p.purpose, 'owner_module', p.owner_module,
      'description', p.description, 'status', coalesce(e.status, 'active')) ORDER BY p.purpose)
  FROM public.trust_key_purposes p
  LEFT JOIN LATERAL (SELECT status FROM public.trust_key_purpose_events x WHERE x.purpose = p.purpose ORDER BY x.created_at DESC, x.id DESC LIMIT 1) e ON true), '[]'::jsonb);
END $$;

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
  ('marked_only', 'trust_marked_only', false, false, 'Assurance-0 uploader declaration (0555); evidence only, no gate.'),
  ('chain_anchored', 'trust_chain_anchored', false, false, 'Periodic anchor of the evidence chain head hash (activation card 19).')
ON CONFLICT (event_type) DO NOTHING;

-- ---------------------------------------------------------------- item 18: evidence hash chain
CREATE TABLE IF NOT EXISTS trust_evidence_log (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  event_type text NOT NULL REFERENCES trust_event_catalog (event_type) ON DELETE RESTRICT,
  doc_kind text CHECK (doc_kind IS NULL OR doc_kind IN ('file', 'generated')),
  doc_ref uuid,
  signoff_id uuid,  -- foreign key to document_signoffs is late-bound in 1453 (lexicographic order)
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
  -- grant-gate: trigger-only hash-chain guard; the evidence insert door is the caller check.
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
  -- grant-gate: trigger-only notification producer; the evidence insert door is the caller check.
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
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'trust evidence export: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(row_to_json(x)::jsonb ORDER BY x.seq) FROM (
    SELECT seq, id, event_type, doc_kind, doc_ref, signoff_id, subject_kind, subject_ref, actor_id,
           source_sha256, copy_sha256, payload, payload_text, prev_hash, entry_hash, created_at
    FROM public.trust_evidence_log ORDER BY seq DESC LIMIT least(greatest(coalesce(p_limit, 1000), 1), 10000)) x), '[]'::jsonb);
END $$;

-- Recompute the whole chain in SQL; any tampered row breaks it at its seq.
-- Card 19 scoping: full detail (broken_seq/checked/head_hash) is System Admin
-- or job only; any other signed-in actor gets the verdict alone, so the
-- global chain state never leaks through a document evidence read.
CREATE OR REPLACE FUNCTION trust_verify_chain() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r record; prev text := repeat('0', 64); expect text; n int := 0; full_detail boolean;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  full_detail := public.app_actor_is_system_admin() OR public.app_ctx_get('job_name') IS NOT NULL;
  FOR r IN SELECT * FROM public.trust_evidence_log ORDER BY seq LOOP
    expect := encode(sha256(convert_to(
      r.prev_hash || '|' || r.seq::text || '|' || r.event_type || '|' ||
      coalesce(r.doc_kind, '') || ':' || coalesce(r.doc_ref::text, coalesce(r.subject_ref::text, '')) || '|' ||
      coalesce(r.actor_id::text, '') || '|' || coalesce(r.source_sha256, '') || '|' ||
      coalesce(r.copy_sha256, '') || '|' || r.payload_text, 'UTF8')), 'hex');
    IF r.prev_hash <> prev OR expect <> r.entry_hash THEN
      IF full_detail THEN RETURN jsonb_build_object('ok', false, 'broken_seq', r.seq, 'checked', n); END IF;
      RETURN jsonb_build_object('ok', false);
    END IF;
    prev := r.entry_hash; n := n + 1;
  END LOOP;
  IF full_detail THEN RETURN jsonb_build_object('ok', true, 'broken_seq', NULL, 'checked', n, 'head_hash', prev); END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

-- Card 19 anchoring: the anchor_period_days / evidence_retention_days screen
-- settings are consumed here, not decorative. System Admin (screen) or a job
-- anchors the verified head hash into the chain itself once per period
-- (force overrides the period, never the verification: a broken chain is
-- never anchored). Retention is insert-only by the guard above; the anchor
-- payload records the retention bound in force at anchoring time.
CREATE OR REPLACE FUNCTION trust_anchor_chain(p_force boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s jsonb; period int; retention int; last_at timestamptz; verdict jsonb; new_seq bigint; new_hash text;
BEGIN
  IF NOT public.app_actor_is_system_admin() AND public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'trust anchor: System Admin or job only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT public.trust_enabled() THEN
    -- The scheduled job asks daily; while trust is inert it answers quietly
    -- (no failure alert). A manual System Admin call still gets feature_off.
    IF public.app_ctx_get('job_name') IS NOT NULL AND NOT public.app_actor_is_system_admin() THEN
      RETURN jsonb_build_object('anchored', false, 'reason', 'feature_off');
    END IF;
    PERFORM public.wf_err('feature_off', jsonb_build_object('detail', 'Trust is not activated in Settings.'));
  END IF;
  s := public.trust_settings_json();
  period := greatest(coalesce((s ->> 'anchor_period_days')::int, 1), 1);
  retention := greatest(coalesce((s ->> 'evidence_retention_days')::int, 3650), 365);
  PERFORM pg_advisory_xact_lock(hashtext('trust_evidence_log'));
  SELECT max(created_at) INTO last_at FROM public.trust_evidence_log WHERE event_type = 'chain_anchored';
  IF NOT coalesce(p_force, false) AND last_at IS NOT NULL AND last_at + make_interval(days => period) > now() THEN
    RETURN jsonb_build_object('anchored', false, 'reason', 'not_due',
      'last_anchor_at', last_at, 'next_due_at', last_at + make_interval(days => period),
      'anchor_period_days', period);
  END IF;
  verdict := public.trust_verify_chain();
  IF NOT coalesce((verdict ->> 'ok')::boolean, false) THEN
    RETURN jsonb_build_object('anchored', false, 'reason', 'chain_broken', 'chain', verdict);
  END IF;
  INSERT INTO public.trust_evidence_log (event_type, actor_id, payload)
  VALUES ('chain_anchored', public.app_actor(), jsonb_build_object(
    'anchored_head_hash', verdict ->> 'head_hash', 'checked', (verdict ->> 'checked')::int,
    'anchor_period_days', period, 'evidence_retention_days', retention,
    'retention_until', (now() + make_interval(days => retention))::text,
    'forced', coalesce(p_force, false)))
  RETURNING seq, entry_hash INTO new_seq, new_hash;
  RETURN jsonb_build_object('anchored', true, 'seq', new_seq, 'entry_hash', new_hash,
    'anchored_head_hash', verdict ->> 'head_hash', 'checked', (verdict ->> 'checked')::int,
    'anchor_period_days', period, 'evidence_retention_days', retention,
    'next_due_at', now() + make_interval(days => period));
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
SELECT 'optional', 1, 'seeded global default by 12316'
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
  second_required boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'rejected')),
  second_approved_at timestamptz(6),
  decision_reason text,
  starts_at timestamptz(6) NOT NULL DEFAULT now(),
  expires_at timestamptz(6) NOT NULL,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  CHECK (expires_at > starts_at),
  CHECK (second_approver_id IS NULL OR second_approver_id <> requested_by),
  CHECK (NOT second_required OR second_approver_id IS NOT NULL),
  CHECK (status <> 'active' OR NOT second_required OR second_approved_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS trust_exceptions_doc_idx ON trust_exceptions (doc_kind, doc_ref, expires_at DESC);

CREATE OR REPLACE FUNCTION trust_resolve_policy(p_scope jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r record; spec int;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT p.*, ((p.entity_key IS NOT NULL)::int * 8 + (p.project_key IS NOT NULL)::int * 4 +
               (p.doc_type_code IS NOT NULL)::int * 2 + (p.role_code IS NOT NULL)::int) AS specificity
    INTO r
  FROM public.trust_assurance_policies p
  WHERE p.enabled
    AND (p.entity_key IS NULL OR p.entity_key = p_scope ->> 'entity_key')
    AND (p.project_key IS NULL OR p.project_key = p_scope ->> 'project_key')
    AND (p.doc_type_code IS NULL OR p.doc_type_code = p_scope ->> 'doc_type_code')
    AND (p.role_code IS NULL OR p.role_code = p_scope ->> 'role_code'
         OR p.role_code IN (SELECT jsonb_array_elements_text(coalesce(p_scope -> 'role_codes', '[]'::jsonb))))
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
  IF coalesce((p_policy ->> 'exception_max_days')::int, 30) NOT BETWEEN 1 AND 365
     OR (p_policy ? 'settings' AND jsonb_typeof(p_policy -> 'settings') <> 'object')
     OR EXISTS (SELECT 1 FROM (VALUES (p_policy ->> 'entity_key'), (p_policy ->> 'project_key'),
                    (p_policy ->> 'doc_type_code'), (p_policy ->> 'role_code')) v(k)
                WHERE k IS NOT NULL AND (char_length(btrim(k)) NOT BETWEEN 1 AND 200)) THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  INSERT INTO public.trust_assurance_policies
    (entity_key, project_key, doc_type_code, role_code, enabled, requirement, assurance,
     allow_exception, allow_override, exception_max_days, second_approver_required, settings, reason, created_by)
  VALUES (nullif(p_policy ->> 'entity_key', ''), nullif(p_policy ->> 'project_key', ''),
    nullif(p_policy ->> 'doc_type_code', ''), nullif(p_policy ->> 'role_code', ''),
    coalesce((p_policy ->> 'enabled')::boolean, true), coalesce(p_policy ->> 'requirement', 'optional'),
    coalesce((p_policy ->> 'assurance')::int, 1), coalesce((p_policy ->> 'allow_exception')::boolean, false),
    coalesce((p_policy ->> 'allow_override')::boolean, false),
    coalesce((p_policy ->> 'exception_max_days')::int, 30),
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
        doc_kind text := p_input ->> 'doc_kind'; doc_ref uuid := (p_input ->> 'doc_ref')::uuid;
        scope jsonb; second uuid := (p_input ->> 'second_approver_id')::uuid; second_required boolean; st text;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.trust_enabled() THEN
    -- The scheduled job asks daily; while trust is inert it answers quietly
    -- (no failure alert). A manual System Admin call still gets feature_off.
    IF public.app_ctx_get('job_name') IS NOT NULL AND NOT public.app_actor_is_system_admin() THEN
      RETURN jsonb_build_object('anchored', false, 'reason', 'feature_off');
    END IF;
    PERFORM public.wf_err('feature_off', jsonb_build_object('detail', 'Trust is not activated in Settings.'));
  END IF;
  PERFORM public.calc_require_reason(p_input ->> 'reason');
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  IF kind NOT IN ('exception', 'override') THEN PERFORM public.wf_err('validation_failed'); END IF;
  -- Authority: the grantor must hold it (System Admin, or the document's
  -- sign_documents right); a scope-wide exception is System Admin only, and an
  -- exception with neither a document nor a scope key would waive everything.
  IF (doc_kind IS NULL) <> (doc_ref IS NULL) THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF doc_ref IS NOT NULL THEN
    IF doc_kind NOT IN ('file', 'generated') THEN PERFORM public.wf_err('validation_failed'); END IF;
    scope := public.trust_scope_for_doc(doc_kind, doc_ref);  -- derived server-side, never the caller's scope
    IF scope IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  ELSE
    scope := coalesce(p_input -> 'scope', '{}'::jsonb);
    IF NOT EXISTS (SELECT 1 FROM (VALUES ('entity_key'), ('project_key'), ('doc_type_code'), ('role_code')) v(k)
                   WHERE nullif(scope ->> k, '') IS NOT NULL) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/scope', 'invalid', 'Name a document or at least one scope key; a global exception is not granted.')));
    END IF;
    scope := jsonb_build_object('entity_key', nullif(scope ->> 'entity_key', ''), 'project_key', nullif(scope ->> 'project_key', ''),
                                'doc_type_code', nullif(scope ->> 'doc_type_code', ''), 'role_code', nullif(scope ->> 'role_code', ''));
  END IF;
  IF NOT public.trust_actor_authorised(actor, doc_kind, doc_ref) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You do not hold the authority to grant a trust exception here.'));
  END IF;
  pol := public.trust_resolve_policy(scope);
  IF kind = 'exception' AND NOT coalesce((pol ->> 'allow_exception')::boolean, false) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF kind = 'override' AND NOT coalesce((pol ->> 'allow_override')::boolean, false) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  exp_at := coalesce((p_input ->> 'expires_at')::timestamptz, now() + interval '7 days');
  IF exp_at <= now() OR exp_at > now() + make_interval(days => coalesce((pol ->> 'exception_max_days')::int, 30)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/expires_at', 'invalid', 'Expiry must be future and within the policy bound.')));
  END IF;
  second_required := coalesce((pol ->> 'second_approver_required')::boolean, true);
  IF second_required THEN
    -- The second approver is a real, authorised person who must still approve
    -- (trust_approve_exception); naming an id here grants nothing by itself.
    IF second IS NULL OR second = actor OR NOT public.trust_actor_authorised(second, doc_kind, doc_ref) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/second_approver_id', 'invalid', 'A different, authorised second approver is required.')));
    END IF;
  END IF;
  st := CASE WHEN second_required THEN 'pending' ELSE 'active' END;
  INSERT INTO public.trust_exceptions (kind, doc_kind, doc_ref, scope, policy_id, reason, requested_by,
                                       second_approver_id, second_required, status, expires_at)
  VALUES (kind, doc_kind, doc_ref, scope, (pol ->> 'id')::uuid, btrim(p_input ->> 'reason'), actor, second,
          second_required, st, exp_at)
  RETURNING id INTO new_id;
  INSERT INTO public.trust_evidence_log (event_type, doc_kind, doc_ref, actor_id, payload)
  VALUES (CASE WHEN kind = 'exception' THEN 'exception_granted' ELSE 'override_used' END,
    doc_kind, doc_ref, actor,
    jsonb_build_object('exception_id', new_id, 'kind', kind, 'status', st, 'reason', btrim(p_input ->> 'reason'),
      'second_approver_id', second, 'expires_at', exp_at, 'scope', scope, 'visible', true));
  RETURN jsonb_build_object('id', new_id, 'kind', kind, 'status', st, 'expires_at', exp_at, 'visible', true, 'policy', pol);
END $$;

-- The designated second approver decides, in person, with step-up and a reason.
-- Until then the exception is pending and the gate ignores it.
CREATE OR REPLACE FUNCTION trust_approve_exception(p_id uuid, p_decision text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); e record; st text;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.trust_enabled() THEN
    -- The scheduled job asks daily; while trust is inert it answers quietly
    -- (no failure alert). A manual System Admin call still gets feature_off.
    IF public.app_ctx_get('job_name') IS NOT NULL AND NOT public.app_actor_is_system_admin() THEN
      RETURN jsonb_build_object('anchored', false, 'reason', 'feature_off');
    END IF;
    PERFORM public.wf_err('feature_off', jsonb_build_object('detail', 'Trust is not activated in Settings.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  IF p_decision NOT IN ('approve', 'reject') THEN PERFORM public.wf_err('validation_failed'); END IF;
  SELECT * INTO e FROM public.trust_exceptions x WHERE x.id = p_id FOR UPDATE;
  IF e.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF e.status <> 'pending' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The exception is not pending.')); END IF;
  IF e.second_approver_id IS DISTINCT FROM actor THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the designated second approver decides this exception.'));
  END IF;
  IF NOT public.trust_actor_authorised(actor, e.doc_kind, e.doc_ref) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You no longer hold the authority for this exception.'));
  END IF;
  IF e.expires_at <= now() THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The exception has expired.')); END IF;
  st := CASE WHEN p_decision = 'approve' THEN 'active' ELSE 'rejected' END;
  UPDATE public.trust_exceptions SET status = st, decision_reason = btrim(p_reason),
    second_approved_at = CASE WHEN p_decision = 'approve' THEN now() ELSE NULL END
  WHERE id = p_id;
  INSERT INTO public.trust_evidence_log (event_type, doc_kind, doc_ref, actor_id, payload)
  VALUES (CASE WHEN e.kind = 'exception' THEN 'exception_granted' ELSE 'override_used' END,
    e.doc_kind, e.doc_ref, actor,
    jsonb_build_object('exception_id', e.id, 'kind', e.kind, 'status', st, 'decision', p_decision,
      'reason', btrim(p_reason), 'requested_by', e.requested_by, 'expires_at', e.expires_at, 'visible', true));
  PERFORM public.log_audit_write('trust_exception_' || st, 'trust_exception', e.id::text, NULL,
    jsonb_build_object('kind', e.kind, 'status', st), btrim(p_reason));
  RETURN jsonb_build_object('id', e.id, 'kind', e.kind, 'status', st, 'expires_at', e.expires_at, 'visible', true);
END $$;

-- Items 3, 5, 9 (sign-off columns/states, gate, guard, audit, expire, slot guard,
-- honest assurance-0 marks, verification recording) are late-bound in
-- 202701021224_document_signoff: lexicographic order applies 12316 before 1453, and
-- document_signoffs does not exist yet at this point of a fresh install.

-- ---------------------------------------------------------------- Steering 10: subject links
CREATE TABLE IF NOT EXISTS trust_subject_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_kind text NOT NULL CHECK (subject_kind IN
    ('steering_decision', 'steering_minutes', 'business_case', 'plan', 'document', 'report')),
  subject_ref uuid NOT NULL,
  doc_kind text NOT NULL CHECK (doc_kind IN ('file', 'generated')),
  doc_ref uuid NOT NULL,
  signoff_id uuid,  -- foreign key to document_signoffs is late-bound in 1453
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
  IF NOT public.trust_enabled() THEN
    -- The scheduled job asks daily; while trust is inert it answers quietly
    -- (no failure alert). A manual System Admin call still gets feature_off.
    IF public.app_ctx_get('job_name') IS NOT NULL AND NOT public.app_actor_is_system_admin() THEN
      RETURN jsonb_build_object('anchored', false, 'reason', 'feature_off');
    END IF;
    PERFORM public.wf_err('feature_off', jsonb_build_object('detail', 'Trust is not activated in Settings.'));
  END IF;
  PERFORM public.calc_require_reason(p_input ->> 'reason');
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  SELECT * INTO s FROM public.document_signoffs x WHERE x.id = (p_input ->> 'signoff_id')::uuid AND x.event = 'sign';
  IF s.id IS NULL OR NOT public.signoff_doc_visible(s.doc_kind, s.doc_ref) THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.trust_actor_authorised(actor, s.doc_kind, s.doc_ref) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You do not hold the authority to bind a subject to this evidence.'));
  END IF;
  IF public.trust_signoff_state(s.id) <> 'active' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only active evidence is bound to a subject.'));
  END IF;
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
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO l FROM public.trust_subject_links x
   WHERE x.subject_kind = p_kind AND x.subject_ref = p_ref ORDER BY x.created_at DESC LIMIT 1;
  IF l.id IS NULL THEN RETURN jsonb_build_object('state', 'unlinked', 'action', 'link_evidence'); END IF;
  IF public.app_ctx_get('job_name') IS NULL AND NOT public.app_actor_is_system_admin()
     AND l.created_by IS DISTINCT FROM public.app_actor()
     AND NOT public.signoff_doc_visible(l.doc_kind, l.doc_ref) THEN
    RETURN jsonb_build_object('state', 'unlinked', 'action', 'link_evidence');
  END IF;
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

GRANT SELECT ON public.audit_log, public.document_files, public.document_slots, public.document_types TO sham_definer;

-- ---------------------------------------------------------------- RLS, grants, reset coverage
-- Reads are narrow: purposes/catalogue/policy are visible configuration (the
-- winning source must be visible); exceptions are read by their parties and a
-- System Admin only; evidence and subject links start admin/creator-only here
-- and are widened to document-visible readers in 1453, where signoff_doc_visible
-- exists. Nothing trust-shaped is readable by every signed-in user.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['trust_key_purposes', 'trust_key_purpose_events', 'trust_event_catalog',
    'trust_evidence_log', 'trust_assurance_policies', 'trust_exceptions', 'trust_subject_links'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS trust_definer_all ON %I', t);
    EXECUTE format('CREATE POLICY trust_definer_all ON %I TO sham_definer USING (true) WITH CHECK (true)', t);
    EXECUTE format('DROP POLICY IF EXISTS trust_app_read ON %I', t);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT ON %I TO sham_definer', t);
    EXECUTE format('GRANT SELECT ON %I TO sham_app', t);
    EXECUTE format('GRANT SELECT, UPDATE ON %I TO sham_reset_owner', t);
  END LOOP;
END $$;
GRANT UPDATE ON trust_exceptions TO sham_definer;  -- the second approver's decision, through its door only
CREATE POLICY trust_app_read ON trust_key_purposes FOR SELECT TO sham_app USING (public.app_actor() IS NOT NULL);
CREATE POLICY trust_app_read ON trust_key_purpose_events FOR SELECT TO sham_app USING (public.app_actor() IS NOT NULL);
CREATE POLICY trust_app_read ON trust_event_catalog FOR SELECT TO sham_app USING (public.app_actor() IS NOT NULL);
CREATE POLICY trust_app_read ON trust_assurance_policies FOR SELECT TO sham_app USING (public.app_actor() IS NOT NULL);
CREATE POLICY trust_app_read ON trust_exceptions FOR SELECT TO sham_app
  USING (public.app_actor_is_system_admin() OR requested_by = public.app_actor() OR second_approver_id = public.app_actor());
CREATE POLICY trust_app_read ON trust_evidence_log FOR SELECT TO sham_app
  USING (public.app_actor_is_system_admin());
CREATE POLICY trust_app_read ON trust_subject_links FOR SELECT TO sham_app
  USING (public.app_actor_is_system_admin() OR created_by = public.app_actor());

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'trust_settings_json()', 'admin_save_trust_settings(jsonb, text, integer)', 'trust_enabled()',
    'trust_actor_authorised(uuid, text, uuid)',
    'trust_key_purposes_list()', 'admin_set_key_purpose_status(text, text, text)',
    'trust_evidence_guard()', 'trust_evidence_notify()', 'trust_evidence_export(integer)', 'trust_verify_chain()', 'trust_anchor_chain(boolean)',
    'trust_resolve_policy(jsonb)', 'admin_save_trust_policy(jsonb, text)', 'trust_grant_exception(jsonb)',
    'trust_approve_exception(uuid, text, text)', 'trust_subject_link(jsonb)', 'trust_subject_state(text, uuid, text)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION trust_settings_json(), admin_save_trust_settings(jsonb, text, integer),
      trust_key_purposes_list(), admin_set_key_purpose_status(text, text, text),
      trust_evidence_export(integer), trust_verify_chain(), trust_anchor_chain(boolean), trust_resolve_policy(jsonb),
      admin_save_trust_policy(jsonb, text), trust_grant_exception(jsonb),
      trust_approve_exception(uuid, text, text), trust_subject_link(jsonb),
      trust_subject_state(text, uuid, text) TO sham_app;
  END IF;
END $$;

-- ARC-03: data-reset classification as cat_reset_table rows (data_reset_plan reads the catalogue; converted from the stored-text patch in 202701021223_trust_core).
SELECT public.cat_reset_table_upsert('trust_key_purposes', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021223_trust_core)');
SELECT public.cat_reset_table_upsert('trust_key_purpose_events', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021223_trust_core)');
SELECT public.cat_reset_table_upsert('trust_event_catalog', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021223_trust_core)');
SELECT public.cat_reset_table_upsert('trust_evidence_log', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021223_trust_core)');
SELECT public.cat_reset_table_upsert('trust_assurance_policies', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021223_trust_core)');
SELECT public.cat_reset_table_upsert('trust_exceptions', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021223_trust_core)');
SELECT public.cat_reset_table_upsert('trust_subject_links', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021223_trust_core)');

-- Card 19: the periodic anchor rides the daily job (registry switch trust_anchor,
-- daily, on by default; the SQL door decides due-ness and activation).
INSERT INTO job_registry (code, label_en, label_ar, cadence) VALUES
  ('trust_anchor', 'Trust evidence chain anchor', 'ترسيخ سلسلة أدلة الثقة', 'daily')
ON CONFLICT (code) DO NOTHING;

-- Settings registry (9640): trust.settings declared once with its seed default, owner door, screen and consumers,
-- so the registry completeness check stays empty and an admin edits it in one place.
SELECT set_config('app.region_ids', '*', true);
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('trust.settings', 'documents', 'object', '{"version": 0, "enabled": false, "evidence_retention_days": 3650, "anchor_period_days": 1, "verify_public": false, "channels": {"in_app": true, "email": false}, "exception_max_days": 30}'::jsonb, 'admin_save_trust_settings', '/settings/documents/signoff', 'Trust core settings (migration 12316): evidence retention and anchoring, public verification, notification channels, exception bound. Off by default.',
   'trust core (12316): key seeded by this migration, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["version","enabled"]}'::jsonb, '{"control":"json","section":"documents/signoff","label_en":"Trust settings","label_ar":"إعدادات الثقة","order":110}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/documents/signoff","en":"Document sign-off and trust settings screen","ar":"شاشة إعدادات توقيع المستندات والثقة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
  END IF;
END $$;

-- ARC-08: row-level security on the new table(s) in the same migration (202701021223_trust_core); signed-in read policy follows 99999992, writes stay through the definer doors.
ALTER TABLE public.trust_key_purposes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trust_key_purposes FORCE ROW LEVEL SECURITY;
ALTER TABLE public.trust_key_purpose_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trust_key_purpose_events FORCE ROW LEVEL SECURITY;
ALTER TABLE public.trust_event_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trust_event_catalog FORCE ROW LEVEL SECURITY;
ALTER TABLE public.trust_evidence_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trust_evidence_log FORCE ROW LEVEL SECURITY;
ALTER TABLE public.trust_assurance_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trust_assurance_policies FORCE ROW LEVEL SECURITY;
ALTER TABLE public.trust_exceptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trust_exceptions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.trust_subject_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trust_subject_links FORCE ROW LEVEL SECURITY;
