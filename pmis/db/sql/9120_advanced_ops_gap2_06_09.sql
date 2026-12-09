-- 9120_advanced_ops_gap2_06_09 (Report 3, GAP2-06..09 / B6..B9)
-- Mirror: db/sql/9120_advanced_ops_gap2_06_09.sql (kept byte-identical).
-- Additive, every area OFF by default in the setting advanced_ops; external
-- notification/export switches inside it also default OFF and nothing here
-- sends anything outside the system.
-- B6 approvals: N-of-M quorum policies, parallel branches (policies sharing a
--    parallel_group must each reach quorum), value-conditional applicability
--    (value_min/value_max/currency), append-only votes, evaluated state.
--    Existing level engine (#1948 decision log, all_members votes) is untouched;
--    this is the missing quorum layer beside it.
-- B7 contractor/vendor SLA: rules per party (or all parties), automatic
--    assessment (late_tasks counted from task_instances, other metrics take a
--    measured value), penalty/deduction rows with caps, periodic scorecards
--    (monthly/quarterly snapshots). Complements the performance view, the
--    company score and the penalty calculators in open PRs #593/#989, which
--    compute amounts on read but store no deduction or scorecard.
-- B8 documents: version compare/redlining from document_texts (added/removed
--    words, metadata diff, stored review) and multi-reviewer stamps with a
--    minimum-reviewer rule. Complements signed/stamped copy markers (0555)
--    and the sign-off stamp in open PR #1536.
-- B9 incidents: structured investigation (method, timeline, contributing
--    factors, root cause) on the incidents register, CAPA actions with
--    effectiveness verification, closure gate, safety indicators.
--    Complements the incidents register (0183), HSE module (#1946) and the
--    NCR/CAPA register (#3099/#971), none of which carry an investigation
--    record linked to an incident with a verified CAPA closure.
-- RESERVED: new tables, RLS and EXECUTE grants are in this migration; merging
-- is reserved for Ahmed (auth/RLS gate). No permission key is added. The
-- GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer below is part of
-- that reserved gate: it is flagged here and in the PR/master, not silently
-- changed or removed, and this PR must not merge without Ahmed's approval.
-- Doors check existing modules (settings/approvals/contractors/incidents)
-- or named eligibility; the document-review doors also check the caller's
-- document visibility (sites.documents view regions, plus the register
-- module of a register-record slot, like the Documents screen).
-- Data reset (0152): approval_quorum_policies and vendor_sla_rules are
-- configuration (KEEP, with sla_rules); approval_quorum_votes go with the
-- sites part, vendor_sla_deductions and vendor_scorecards with kpi,
-- document_version_reviews and document_review_stamps with documents, and
-- incident_capa_actions and incident_investigations with incidents (DELETE).
-- data_reset_plan() and the delete order of data_reset_core() are patched in
-- place and idempotently (0361 pattern), never redefined from an old base.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at) VALUES
  ('advanced_ops',
   '{"approval_quorum":{"enabled":false,"require_reason":true},"vendor_sla":{"enabled":false,"auto_deductions":false,"external_notify":false,"scorecard_period":"monthly"},"document_review":{"enabled":false,"min_reviewers":2,"external_notify":false},"incident_investigation":{"enabled":false,"require_capa_verification":true,"external_notify":false}}'::jsonb,
   'GAP2-06..09 advanced operations: approval quorum, vendor SLA penalties and scorecards, document version review, incident investigation. All off by default; external notification off. / العمليات المتقدمة: نصاب الاعتماد، غرامات وبطاقات أداء المقاولين، مراجعة إصدارات المستندات، التحقيق في الحوادث. الكل معطّل افتراضيًا.',
   now())
ON CONFLICT (key) DO NOTHING;

-- B6 tables ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS approval_quorum_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  area text NOT NULL,
  register_key text,
  branch_key text NOT NULL DEFAULT 'main',
  parallel_group text,
  name_en text NOT NULL,
  name_ar text NOT NULL,
  quorum_n integer NOT NULL CHECK (quorum_n >= 1),
  quorum_m integer NOT NULL CHECK (quorum_m >= quorum_n),
  reject_n integer NOT NULL DEFAULT 1 CHECK (reject_n >= 1),
  value_field text,
  value_min numeric,
  value_max numeric,
  currency text,
  eligible_user_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (value_min IS NULL OR value_max IS NULL OR value_max >= value_min),
  UNIQUE (area, register_key, branch_key, value_min, value_max)
);
CREATE TABLE IF NOT EXISTS approval_quorum_votes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  policy_id uuid NOT NULL REFERENCES approval_quorum_policies (id) ON DELETE RESTRICT,
  subject_type text NOT NULL,
  subject_id text NOT NULL,
  round integer NOT NULL DEFAULT 1 CHECK (round >= 1),
  voter_id uuid NOT NULL REFERENCES users (id),
  decision text NOT NULL CHECK (decision IN ('approve', 'reject', 'abstain')),
  value_amount numeric,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (policy_id, subject_type, subject_id, round, voter_id)
);
CREATE INDEX IF NOT EXISTS approval_quorum_votes_subject
  ON approval_quorum_votes (subject_type, subject_id, round);

-- B7 tables ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS vendor_sla_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  party_id uuid REFERENCES external_parties (id) ON DELETE RESTRICT,
  metric text NOT NULL,
  name_en text NOT NULL,
  name_ar text NOT NULL,
  target_value numeric NOT NULL DEFAULT 0,
  penalty_per_unit numeric NOT NULL DEFAULT 0 CHECK (penalty_per_unit >= 0),
  cap_amount numeric CHECK (cap_amount IS NULL OR cap_amount >= 0),
  currency text NOT NULL DEFAULT 'LYD',
  period_type text NOT NULL DEFAULT 'monthly' CHECK (period_type IN ('monthly', 'quarterly')),
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS vendor_sla_deductions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  party_id uuid NOT NULL REFERENCES external_parties (id) ON DELETE RESTRICT,
  rule_id uuid NOT NULL REFERENCES vendor_sla_rules (id) ON DELETE RESTRICT,
  period_start date NOT NULL,
  period_end date NOT NULL,
  measured_value numeric NOT NULL,
  breach_units numeric NOT NULL CHECK (breach_units >= 0),
  amount numeric NOT NULL CHECK (amount >= 0),
  currency text NOT NULL,
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'approved', 'applied', 'waived')),
  source_ref text,
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (period_end >= period_start),
  UNIQUE (party_id, rule_id, period_start, period_end)
);
CREATE TABLE IF NOT EXISTS vendor_scorecards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  party_id uuid NOT NULL REFERENCES external_parties (id) ON DELETE RESTRICT,
  period_start date NOT NULL,
  period_end date NOT NULL,
  period_type text NOT NULL CHECK (period_type IN ('monthly', 'quarterly')),
  score numeric NOT NULL CHECK (score >= 0 AND score <= 100),
  grade text NOT NULL CHECK (grade IN ('A', 'B', 'C', 'D')),
  deductions_total numeric NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'LYD',
  metrics jsonb NOT NULL DEFAULT '{}'::jsonb,
  generated_by uuid REFERENCES users (id),
  generated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (period_end >= period_start),
  UNIQUE (party_id, period_start, period_end)
);

-- B8 tables ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS document_version_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_id uuid NOT NULL REFERENCES document_files (id) ON DELETE RESTRICT,
  compare_file_id uuid NOT NULL REFERENCES document_files (id) ON DELETE RESTRICT,
  same_slot boolean NOT NULL DEFAULT false,
  metadata_diff jsonb NOT NULL DEFAULT '{}'::jsonb,
  redlines jsonb NOT NULL DEFAULT '[]'::jsonb,
  added_words integer NOT NULL DEFAULT 0,
  removed_words integer NOT NULL DEFAULT 0,
  text_available boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (file_id <> compare_file_id)
);
CREATE TABLE IF NOT EXISTS document_review_stamps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_id uuid NOT NULL REFERENCES document_files (id) ON DELETE RESTRICT,
  review_id uuid REFERENCES document_version_reviews (id) ON DELETE SET NULL,
  reviewer_id uuid NOT NULL REFERENCES users (id),
  stamp_type text NOT NULL CHECK (stamp_type IN ('reviewed', 'approved', 'rejected', 'commented')),
  note text,
  position jsonb NOT NULL DEFAULT '{}'::jsonb,
  round integer NOT NULL DEFAULT 1 CHECK (round >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (file_id, reviewer_id, stamp_type, round)
);
CREATE INDEX IF NOT EXISTS document_review_stamps_file ON document_review_stamps (file_id, round);

-- B9 tables ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS incident_investigations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_entity_id uuid NOT NULL,
  site_id uuid REFERENCES sites (id) ON DELETE RESTRICT,
  region_id integer REFERENCES regions (id),
  method text NOT NULL DEFAULT 'five_whys' CHECK (method IN ('five_whys', 'fishbone', 'fault_tree', 'timeline')),
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'investigating', 'capa_pending', 'ready_to_close', 'closed')),
  lead_id uuid REFERENCES users (id),
  root_cause_category text,
  root_cause text,
  contributing_factors jsonb NOT NULL DEFAULT '[]'::jsonb,
  timeline jsonb NOT NULL DEFAULT '[]'::jsonb,
  due_date date,
  closed_at timestamptz,
  closed_by uuid REFERENCES users (id),
  closure_verified_by uuid REFERENCES users (id),
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (incident_entity_id)
);
CREATE TABLE IF NOT EXISTS incident_capa_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  investigation_id uuid NOT NULL REFERENCES incident_investigations (id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('corrective', 'preventive')),
  action_en text NOT NULL,
  action_ar text,
  owner_id uuid REFERENCES users (id),
  due_date date,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'done', 'verified', 'cancelled')),
  effectiveness_check text,
  verified_by uuid REFERENCES users (id),
  verified_at timestamptz,
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS incident_capa_investigation ON incident_capa_actions (investigation_id, status);

-- RLS: definer-only, no direct app grant (reserved auth/RLS gate) ----------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['approval_quorum_policies', 'approval_quorum_votes', 'vendor_sla_rules',
    'vendor_sla_deductions', 'vendor_scorecards', 'document_version_reviews', 'document_review_stamps',
    'incident_investigations', 'incident_capa_actions'] LOOP
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_definer', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL TO pmis_definer USING (true) WITH CHECK (true)', t || '_definer', t);
    EXECUTE format('ALTER TABLE %I OWNER TO pmis_definer', t);
  END LOOP;
END $$;

-- Helpers ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION advanced_ops_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT value FROM public.settings WHERE key = 'advanced_ops'), '{}'::jsonb);
$$;
CREATE OR REPLACE FUNCTION advanced_ops_enabled(p_area text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((public.advanced_ops_cfg() -> p_area ->> 'enabled')::boolean, false);
$$;
CREATE OR REPLACE FUNCTION advanced_ops_require(p_area text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.advanced_ops_enabled(p_area) THEN
    RAISE EXCEPTION 'advanced_ops area % is off', p_area USING ERRCODE = 'check_violation'; END IF;
END $$;
CREATE OR REPLACE FUNCTION advanced_ops_touch() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN NEW.updated_at := clock_timestamp(); RETURN NEW; END $$;
-- Append-only guard, shaped like doc_files_guard (0146): not SECURITY
-- DEFINER, so current_user is the deleter; only the running data reset
-- (pmis_reset_owner inside data_reset_core, marker held) may delete a vote.
-- Every UPDATE, and every other DELETE, is refused.
CREATE OR REPLACE FUNCTION approval_quorum_votes_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_user = 'pmis_reset_owner' AND public.data_reset_deleting() THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'approval quorum votes are append-only' USING ERRCODE = 'check_violation';
END $$;
DROP TRIGGER IF EXISTS approval_quorum_votes_immutable ON approval_quorum_votes;
CREATE TRIGGER approval_quorum_votes_immutable BEFORE UPDATE OR DELETE ON approval_quorum_votes
  FOR EACH ROW EXECUTE FUNCTION approval_quorum_votes_immutable();
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['approval_quorum_policies', 'vendor_sla_rules', 'vendor_sla_deductions',
    'incident_investigations', 'incident_capa_actions'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_touch', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION advanced_ops_touch()',
      t || '_touch', t);
  END LOOP;
END $$;
-- CAPA progress moves its investigation to ready_to_close when every live
-- action is verified (the closure door still makes the final decision).
CREATE OR REPLACE FUNCTION incident_capa_progress() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.status = 'verified' AND NOT EXISTS (
       SELECT 1 FROM public.incident_capa_actions c
        WHERE c.investigation_id = NEW.investigation_id AND c.status NOT IN ('verified', 'cancelled')) THEN
    UPDATE public.incident_investigations SET status = 'ready_to_close'
     WHERE id = NEW.investigation_id AND status IN ('open', 'investigating', 'capa_pending');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS incident_capa_progress ON incident_capa_actions;
CREATE TRIGGER incident_capa_progress AFTER UPDATE OF status ON incident_capa_actions
  FOR EACH ROW EXECUTE FUNCTION incident_capa_progress();

-- Settings door -------------------------------------------------------------
CREATE OR REPLACE FUNCTION advanced_ops_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'advanced_ops';
  RETURN jsonb_build_object('config', coalesce(s.value, '{}'::jsonb),
    'updated_at', s.updated_at, 'updated_by', s.updated_by,
    'version', public.settings_etag('advanced_ops'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit')
                 AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;
CREATE OR REPLACE FUNCTION admin_set_advanced_ops(p_config jsonb, p_reason text, p_version integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; area text;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN
    RAISE EXCEPTION 'config must be an object' USING ERRCODE = 'check_violation'; END IF;
  FOREACH area IN ARRAY ARRAY['approval_quorum', 'vendor_sla', 'document_review', 'incident_investigation'] LOOP
    IF jsonb_typeof(p_config -> area) IS DISTINCT FROM 'object'
       OR jsonb_typeof(p_config -> area -> 'enabled') IS DISTINCT FROM 'boolean' THEN
      RAISE EXCEPTION 'config.% must be an object with boolean enabled', area USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  PERFORM 1 FROM public.settings WHERE key = 'advanced_ops' FOR UPDATE;
  cur := public.advanced_ops_settings_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN
    PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = p_config, updated_by = public.app_actor(),
    updated_at = clock_timestamp() WHERE key = 'advanced_ops';
  res := public.advanced_ops_settings_json();
  PERFORM public.log_audit_write('advanced_ops_update', 'setting', 'advanced_ops',
    jsonb_build_object('config', cur -> 'config'), jsonb_build_object('config', res -> 'config'),
    btrim(p_reason));
  RETURN res;
END $$;
DROP TRIGGER IF EXISTS b_settings_advanced_ops ON settings;
DROP TRIGGER IF EXISTS b_settings_advanced_ops_update ON settings;
DROP TRIGGER IF EXISTS b_settings_advanced_ops_delete ON settings;
CREATE TRIGGER b_settings_advanced_ops BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'advanced_ops') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_advanced_ops_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'advanced_ops' OR NEW.key = 'advanced_ops') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_advanced_ops_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'advanced_ops') EXECUTE FUNCTION settings_guarded_keys();

-- B6 doors ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION approval_quorum_policy_save(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.approval_quorum_policies%ROWTYPE; v_id uuid := nullif(p_body ->> 'id', '')::uuid;
BEGIN
  PERFORM public.advanced_ops_require('approval_quorum');
  IF NOT (public.app_actor_is_system_admin() OR public.app_actor_is_admin('settings', 'edit')) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF coalesce(array_length(ARRAY(SELECT jsonb_array_elements_text(coalesce(p_body -> 'eligible_user_ids', '[]'::jsonb))), 1), 0) = 0 THEN
    RAISE EXCEPTION 'eligible_user_ids must name the voters' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.approval_quorum_policies AS p
    (id, area, register_key, branch_key, parallel_group, name_en, name_ar, quorum_n, quorum_m, reject_n,
     value_field, value_min, value_max, currency, eligible_user_ids, is_active, created_by)
  VALUES (coalesce(v_id, gen_random_uuid()), p_body ->> 'area', nullif(p_body ->> 'register_key', ''),
    coalesce(nullif(p_body ->> 'branch_key', ''), 'main'), nullif(p_body ->> 'parallel_group', ''),
    p_body ->> 'name_en', p_body ->> 'name_ar', (p_body ->> 'quorum_n')::int, (p_body ->> 'quorum_m')::int,
    coalesce((p_body ->> 'reject_n')::int, 1), nullif(p_body ->> 'value_field', ''),
    (p_body ->> 'value_min')::numeric, (p_body ->> 'value_max')::numeric, nullif(p_body ->> 'currency', ''),
    ARRAY(SELECT (jsonb_array_elements_text(p_body -> 'eligible_user_ids'))::uuid),
    coalesce((p_body ->> 'is_active')::boolean, true), public.app_actor())
  ON CONFLICT (id) DO UPDATE SET area = EXCLUDED.area, register_key = EXCLUDED.register_key,
    branch_key = EXCLUDED.branch_key, parallel_group = EXCLUDED.parallel_group, name_en = EXCLUDED.name_en,
    name_ar = EXCLUDED.name_ar, quorum_n = EXCLUDED.quorum_n, quorum_m = EXCLUDED.quorum_m,
    reject_n = EXCLUDED.reject_n, value_field = EXCLUDED.value_field, value_min = EXCLUDED.value_min,
    value_max = EXCLUDED.value_max, currency = EXCLUDED.currency,
    eligible_user_ids = EXCLUDED.eligible_user_ids, is_active = EXCLUDED.is_active
  RETURNING p.* INTO r;
  PERFORM public.log_audit_write('approval_quorum_policy_save', 'approval_quorum_policy', r.id::text,
    NULL, to_jsonb(r), nullif(p_body ->> 'reason', ''));
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION approval_quorum_evaluate(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_value numeric := (p_body ->> 'value_amount')::numeric;
  v_round int := coalesce((p_body ->> 'round')::int, 1); branches jsonb; state text;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT coalesce(jsonb_agg(b ORDER BY b ->> 'branch_key'), '[]'::jsonb) INTO branches FROM (
    SELECT jsonb_build_object('policy_id', p.id, 'branch_key', p.branch_key,
      'parallel_group', p.parallel_group, 'name_en', p.name_en, 'name_ar', p.name_ar,
      'quorum_n', p.quorum_n, 'quorum_m', p.quorum_m, 'reject_n', p.reject_n,
      'approvals', count(v.id) FILTER (WHERE v.decision = 'approve'),
      'rejects', count(v.id) FILTER (WHERE v.decision = 'reject'),
      'abstains', count(v.id) FILTER (WHERE v.decision = 'abstain'),
      'state', CASE WHEN count(v.id) FILTER (WHERE v.decision = 'reject') >= p.reject_n THEN 'rejected'
                    WHEN count(v.id) FILTER (WHERE v.decision = 'approve') >= p.quorum_n THEN 'approved'
                    ELSE 'pending' END) AS b
    FROM public.approval_quorum_policies p
    LEFT JOIN public.approval_quorum_votes v ON v.policy_id = p.id
      AND v.subject_type = p_body ->> 'subject_type' AND v.subject_id = p_body ->> 'subject_id'
      AND v.round = v_round
    WHERE p.is_active AND p.area = p_body ->> 'area'
      AND (p.register_key IS NULL OR p.register_key = nullif(p_body ->> 'register_key', ''))
      AND (p.value_min IS NULL OR (v_value IS NOT NULL AND v_value >= p.value_min))
      AND (p.value_max IS NULL OR (v_value IS NOT NULL AND v_value <= p.value_max))
    GROUP BY p.id) s;
  state := CASE WHEN jsonb_array_length(branches) = 0 THEN 'no_policy'
    WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(branches) e WHERE e ->> 'state' = 'rejected') THEN 'rejected'
    WHEN NOT EXISTS (SELECT 1 FROM jsonb_array_elements(branches) e WHERE e ->> 'state' <> 'approved') THEN 'approved'
    ELSE 'pending' END;
  RETURN jsonb_build_object('state', state, 'round', v_round, 'branches', branches,
    'enabled', public.advanced_ops_enabled('approval_quorum'));
END $$;

CREATE OR REPLACE FUNCTION approval_quorum_vote(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE p public.approval_quorum_policies%ROWTYPE; v public.approval_quorum_votes%ROWTYPE;
BEGIN
  PERFORM public.advanced_ops_require('approval_quorum');
  SELECT * INTO p FROM public.approval_quorum_policies
   WHERE id = (p_body ->> 'policy_id')::uuid AND is_active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'quorum policy not found' USING ERRCODE = 'no_data_found'; END IF;
  IF NOT (public.app_actor() = ANY (p.eligible_user_ids) OR public.app_actor_is_system_admin()) THEN
    RAISE EXCEPTION 'action_forbidden: not an eligible voter' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF coalesce((public.advanced_ops_cfg() -> 'approval_quorum' ->> 'require_reason')::boolean, true)
     AND char_length(btrim(coalesce(p_body ->> 'note', ''))) < 3 THEN
    RAISE EXCEPTION 'a vote note is required' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.approval_quorum_votes
    (policy_id, subject_type, subject_id, round, voter_id, decision, value_amount, note)
  VALUES (p.id, p_body ->> 'subject_type', p_body ->> 'subject_id',
    coalesce((p_body ->> 'round')::int, 1), public.app_actor(), p_body ->> 'decision',
    (p_body ->> 'value_amount')::numeric, nullif(p_body ->> 'note', ''))
  RETURNING * INTO v;
  PERFORM public.log_audit_write('approval_quorum_vote', 'approval_quorum_vote', v.id::text,
    NULL, to_jsonb(v), v.note);
  RETURN jsonb_build_object('vote', to_jsonb(v), 'evaluation', public.approval_quorum_evaluate(
    jsonb_build_object('area', p.area, 'register_key', p.register_key,
      'subject_type', v.subject_type, 'subject_id', v.subject_id, 'round', v.round,
      'value_amount', v.value_amount)));
END $$;

-- B7 doors ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION vendor_sla_rule_save(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.vendor_sla_rules%ROWTYPE; v_id uuid := nullif(p_body ->> 'id', '')::uuid;
BEGIN
  PERFORM public.advanced_ops_require('vendor_sla');
  IF NOT (public.app_actor_is_system_admin() OR public.app_actor_is_admin('contractors', 'edit')
          OR public.app_actor_is_admin('settings', 'edit')) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  INSERT INTO public.vendor_sla_rules AS x
    (id, party_id, metric, name_en, name_ar, target_value, penalty_per_unit, cap_amount, currency,
     period_type, is_active, created_by)
  VALUES (coalesce(v_id, gen_random_uuid()), nullif(p_body ->> 'party_id', '')::uuid, p_body ->> 'metric',
    p_body ->> 'name_en', p_body ->> 'name_ar', coalesce((p_body ->> 'target_value')::numeric, 0),
    coalesce((p_body ->> 'penalty_per_unit')::numeric, 0), (p_body ->> 'cap_amount')::numeric,
    coalesce(nullif(p_body ->> 'currency', ''), 'LYD'),
    coalesce(nullif(p_body ->> 'period_type', ''), 'monthly'),
    coalesce((p_body ->> 'is_active')::boolean, true), public.app_actor())
  ON CONFLICT (id) DO UPDATE SET party_id = EXCLUDED.party_id, metric = EXCLUDED.metric,
    name_en = EXCLUDED.name_en, name_ar = EXCLUDED.name_ar, target_value = EXCLUDED.target_value,
    penalty_per_unit = EXCLUDED.penalty_per_unit, cap_amount = EXCLUDED.cap_amount,
    currency = EXCLUDED.currency, period_type = EXCLUDED.period_type, is_active = EXCLUDED.is_active
  RETURNING x.* INTO r;
  PERFORM public.log_audit_write('vendor_sla_rule_save', 'vendor_sla_rule', r.id::text,
    NULL, to_jsonb(r), nullif(p_body ->> 'reason', ''));
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION vendor_sla_assess(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE party uuid := (p_body ->> 'party_id')::uuid;
  p_start date := (p_body ->> 'period_start')::date; p_end date := (p_body ->> 'period_end')::date;
  rule record; measured numeric; breach numeric; amount numeric; out_rows jsonb := '[]'::jsonb; d record;
BEGIN
  PERFORM public.advanced_ops_require('vendor_sla');
  IF NOT (public.app_actor_is_system_admin() OR public.app_actor_is_admin('contractors', 'edit')
          OR public.app_actor_is_admin('settings', 'edit')) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.external_parties WHERE id = party) THEN
    RAISE EXCEPTION 'contractor/vendor not found' USING ERRCODE = 'no_data_found'; END IF;
  FOR rule IN SELECT * FROM public.vendor_sla_rules
               WHERE is_active AND (party_id IS NULL OR party_id = party)
                 AND (nullif(p_body ->> 'rule_id', '') IS NULL OR id = (p_body ->> 'rule_id')::uuid)
               ORDER BY metric LOOP
    IF rule.metric = 'late_tasks' THEN
      SELECT count(*) INTO measured FROM public.task_instances t
       WHERE t.external_party_id = party
         AND coalesce(t.due_date, t.sla_target_date) BETWEEN p_start AND p_end
         AND coalesce(t.sla_end_date, CURRENT_DATE) > coalesce(t.due_date, t.sla_target_date);
    ELSE
      measured := (p_body -> 'measured' ->> rule.metric)::numeric;
      IF measured IS NULL THEN CONTINUE; END IF;
    END IF;
    breach := greatest(0, measured - rule.target_value);
    amount := least(coalesce(rule.cap_amount, breach * rule.penalty_per_unit),
                    breach * rule.penalty_per_unit);
    INSERT INTO public.vendor_sla_deductions AS x
      (party_id, rule_id, period_start, period_end, measured_value, breach_units, amount, currency,
       status, source_ref, created_by)
    VALUES (party, rule.id, p_start, p_end, measured, breach, round(amount, 2), rule.currency,
      CASE WHEN coalesce((public.advanced_ops_cfg() -> 'vendor_sla' ->> 'auto_deductions')::boolean, false)
           THEN 'approved' ELSE 'proposed' END,
      nullif(p_body ->> 'source_ref', ''), public.app_actor())
    ON CONFLICT (party_id, rule_id, period_start, period_end) DO UPDATE
      SET measured_value = EXCLUDED.measured_value, breach_units = EXCLUDED.breach_units,
          amount = EXCLUDED.amount, currency = EXCLUDED.currency, source_ref = EXCLUDED.source_ref
      WHERE x.status IN ('proposed', 'approved')
    RETURNING x.* INTO d;
    IF d.id IS NOT NULL THEN out_rows := out_rows || to_jsonb(d); END IF;
  END LOOP;
  PERFORM public.log_audit_write('vendor_sla_assess', 'external_party', party::text,
    NULL, jsonb_build_object('period_start', p_start, 'period_end', p_end, 'deductions', out_rows),
    nullif(p_body ->> 'reason', ''));
  RETURN jsonb_build_object('party_id', party, 'period_start', p_start, 'period_end', p_end,
    'deductions', out_rows);
END $$;

CREATE OR REPLACE FUNCTION vendor_scorecard_generate(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE party uuid := (p_body ->> 'party_id')::uuid;
  p_start date := (p_body ->> 'period_start')::date; p_end date := (p_body ->> 'period_end')::date;
  ded numeric; breaches numeric; tasks_n int; late_n int; score numeric; r record;
BEGIN
  PERFORM public.advanced_ops_require('vendor_sla');
  IF NOT (public.app_actor_is_system_admin() OR public.app_actor_is_admin('contractors', 'edit')
          OR public.app_actor_is_admin('settings', 'edit')) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT coalesce(sum(amount), 0), coalesce(sum(breach_units), 0) INTO ded, breaches
    FROM public.vendor_sla_deductions
   WHERE party_id = party AND period_start = p_start AND period_end = p_end AND status <> 'waived';
  SELECT count(*), count(*) FILTER (WHERE coalesce(sla_end_date, CURRENT_DATE)
      > coalesce(due_date, sla_target_date)) INTO tasks_n, late_n
    FROM public.task_instances
   WHERE external_party_id = party AND coalesce(due_date, sla_target_date) BETWEEN p_start AND p_end;
  score := greatest(0, least(100, 100 - least(60, breaches * 2)
    - CASE WHEN tasks_n > 0 THEN round(40.0 * late_n / tasks_n) ELSE 0 END));
  INSERT INTO public.vendor_scorecards AS x
    (party_id, period_start, period_end, period_type, score, grade, deductions_total, currency,
     metrics, generated_by)
  VALUES (party, p_start, p_end,
    coalesce(nullif(p_body ->> 'period_type', ''),
      public.advanced_ops_cfg() -> 'vendor_sla' ->> 'scorecard_period', 'monthly'),
    score, CASE WHEN score >= 90 THEN 'A' WHEN score >= 75 THEN 'B' WHEN score >= 60 THEN 'C' ELSE 'D' END,
    ded, coalesce(nullif(p_body ->> 'currency', ''), 'LYD'),
    jsonb_build_object('tasks', tasks_n, 'late_tasks', late_n, 'breach_units', breaches,
      'deductions_total', ded), public.app_actor())
  ON CONFLICT (party_id, period_start, period_end) DO UPDATE
    SET score = EXCLUDED.score, grade = EXCLUDED.grade, deductions_total = EXCLUDED.deductions_total,
        metrics = EXCLUDED.metrics, generated_by = EXCLUDED.generated_by, generated_at = clock_timestamp()
  RETURNING x.* INTO r;
  PERFORM public.log_audit_write('vendor_scorecard_generate', 'vendor_scorecard', r.id::text,
    NULL, to_jsonb(r), nullif(p_body ->> 'reason', ''));
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION vendor_scorecards_json(p_party uuid DEFAULT NULL, p_period date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.period_start DESC)
    FROM public.vendor_scorecards s
   WHERE (p_party IS NULL OR s.party_id = p_party)
     AND (p_period IS NULL OR s.period_start = p_period)), '[]'::jsonb),
    'deductions', coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.period_start DESC)
    FROM public.vendor_sla_deductions d
   WHERE (p_party IS NULL OR d.party_id = p_party)
     AND (p_period IS NULL OR d.period_start = p_period)), '[]'::jsonb));
END $$;

-- B8 doors ------------------------------------------------------------------
-- Document visibility, the same rule as the Documents screen
-- (documents.service list/registerScopeSql) and comment_visible (0346):
-- the caller needs sites.documents view in the slot's region (a global slot
-- needs the view right in at least one region), and a register-record slot
-- also needs its register module's view right in that region. Anything the
-- caller cannot read raises not_found, so its existence is not revealed.
CREATE OR REPLACE FUNCTION document_review_file_visible(p_file uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE slot record; regs integer[]; mod text;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT sl.region_id, sl.is_global, sl.register_key INTO slot
    FROM public.document_files f JOIN public.document_slots sl ON sl.id = f.slot_id
   WHERE f.id = p_file;
  IF NOT FOUND THEN RAISE EXCEPTION 'document file not found' USING ERRCODE = 'no_data_found'; END IF;
  regs := public.wf_actor_regions('sites.documents', 'view');
  IF regs IS NOT NULL AND (cardinality(regs) = 0
      OR NOT (slot.is_global OR slot.region_id = ANY (regs))) THEN
    RAISE EXCEPTION 'document file not found' USING ERRCODE = 'no_data_found'; END IF;
  IF slot.register_key IS NOT NULL THEN
    mod := public.reg_module(slot.register_key);
    regs := CASE WHEN mod IS NULL THEN ARRAY[]::integer[]
                 ELSE public.wf_actor_regions(mod, 'view') END;
    IF regs IS NOT NULL AND (cardinality(regs) = 0
        OR NOT (slot.is_global OR slot.region_id = ANY (regs))) THEN
      RAISE EXCEPTION 'document file not found' USING ERRCODE = 'no_data_found'; END IF;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION document_review_compare(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a record; b record; ta text; tb text; added jsonb; removed jsonb; r record;
BEGIN
  PERFORM public.advanced_ops_require('document_review');
  SELECT * INTO a FROM public.document_files WHERE id = (p_body ->> 'file_id')::uuid;
  SELECT * INTO b FROM public.document_files WHERE id = (p_body ->> 'compare_file_id')::uuid;
  IF a.id IS NULL OR b.id IS NULL THEN
    RAISE EXCEPTION 'document file not found' USING ERRCODE = 'no_data_found'; END IF;
  PERFORM public.document_review_file_visible(a.id);
  PERFORM public.document_review_file_visible(b.id);
  SELECT text_norm INTO ta FROM public.document_texts WHERE file_id = a.id AND status = 'done';
  SELECT text_norm INTO tb FROM public.document_texts WHERE file_id = b.id AND status = 'done';
  WITH wa AS (SELECT DISTINCT w FROM regexp_split_to_table(coalesce(ta, ''), '\s+') w WHERE w <> ''),
       wb AS (SELECT DISTINCT w FROM regexp_split_to_table(coalesce(tb, ''), '\s+') w WHERE w <> '')
  SELECT (SELECT coalesce(jsonb_agg(jsonb_build_object('type', 'added', 'text', w) ORDER BY w), '[]'::jsonb)
            FROM (SELECT w FROM wb EXCEPT SELECT w FROM wa LIMIT 500) s),
         (SELECT coalesce(jsonb_agg(jsonb_build_object('type', 'removed', 'text', w) ORDER BY w), '[]'::jsonb)
            FROM (SELECT w FROM wa EXCEPT SELECT w FROM wb LIMIT 500) s)
    INTO added, removed;
  INSERT INTO public.document_version_reviews
    (file_id, compare_file_id, same_slot, metadata_diff, redlines, added_words, removed_words,
     text_available, created_by)
  VALUES (a.id, b.id, a.slot_id = b.slot_id,
    jsonb_build_object(
      'version', jsonb_build_object('from', a.version, 'to', b.version),
      'original_name', jsonb_build_object('from', a.original_name, 'to', b.original_name),
      'size_bytes', jsonb_build_object('from', a.size_bytes, 'to', b.size_bytes),
      'sha256_changed', a.sha256 IS DISTINCT FROM b.sha256,
      'mime_type', jsonb_build_object('from', a.mime_type, 'to', b.mime_type)),
    added || removed, jsonb_array_length(added), jsonb_array_length(removed),
    ta IS NOT NULL AND tb IS NOT NULL, public.app_actor())
  RETURNING * INTO r;
  PERFORM public.log_audit_write('document_review_compare', 'document_file', a.id::text,
    NULL, to_jsonb(r), nullif(p_body ->> 'reason', ''));
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION document_review_stamp(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f record; r record; min_rev int;
BEGIN
  PERFORM public.advanced_ops_require('document_review');
  SELECT * INTO f FROM public.document_files WHERE id = (p_body ->> 'file_id')::uuid;
  IF f.id IS NULL THEN RAISE EXCEPTION 'document file not found' USING ERRCODE = 'no_data_found'; END IF;
  PERFORM public.document_review_file_visible(f.id);
  IF p_body ->> 'stamp_type' = 'approved' AND f.uploaded_by = public.app_actor()
     AND NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'the uploader cannot approve-stamp their own file' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.document_review_stamps AS x
    (file_id, review_id, reviewer_id, stamp_type, note, position, round)
  VALUES (f.id, nullif(p_body ->> 'review_id', '')::uuid, public.app_actor(), p_body ->> 'stamp_type',
    nullif(p_body ->> 'note', ''), coalesce(p_body -> 'position', '{}'::jsonb),
    coalesce((p_body ->> 'round')::int, 1))
  ON CONFLICT (file_id, reviewer_id, stamp_type, round) DO UPDATE
    SET note = EXCLUDED.note, position = EXCLUDED.position, review_id = EXCLUDED.review_id
  RETURNING x.* INTO r;
  min_rev := coalesce((public.advanced_ops_cfg() -> 'document_review' ->> 'min_reviewers')::int, 2);
  PERFORM public.log_audit_write('document_review_stamp', 'document_file', f.id::text,
    NULL, to_jsonb(r), r.note);
  RETURN jsonb_build_object('stamp', to_jsonb(r), 'summary', public.document_review_stamps_json(f.id),
    'min_reviewers', min_rev);
END $$;

CREATE OR REPLACE FUNCTION document_review_stamps_json(p_file uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE min_rev int := coalesce((public.advanced_ops_cfg() -> 'document_review' ->> 'min_reviewers')::int, 2);
  approved int; rejected int;
BEGIN
  PERFORM public.document_review_file_visible(p_file);
  SELECT count(DISTINCT reviewer_id) FILTER (WHERE stamp_type = 'approved'),
         count(DISTINCT reviewer_id) FILTER (WHERE stamp_type = 'rejected')
    INTO approved, rejected FROM public.document_review_stamps WHERE file_id = p_file;
  RETURN jsonb_build_object('file_id', p_file, 'min_reviewers', min_rev,
    'approved_reviewers', coalesce(approved, 0), 'rejected_reviewers', coalesce(rejected, 0),
    'state', CASE WHEN coalesce(rejected, 0) > 0 THEN 'rejected'
                  WHEN coalesce(approved, 0) >= min_rev THEN 'approved' ELSE 'pending' END,
    'items', coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.created_at)
      FROM public.document_review_stamps s WHERE s.file_id = p_file), '[]'::jsonb));
END $$;

-- B9 doors ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION incident_investigation_save(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rec record; r record;
BEGIN
  PERFORM public.advanced_ops_require('incident_investigation');
  IF NOT (public.app_actor_is_system_admin() OR public.app_actor_is_admin('incidents', 'edit')
          OR public.app_actor_is_admin('settings', 'edit')) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO rec FROM public.register_records
   WHERE entity_id = (p_body ->> 'incident_entity_id')::uuid AND register_key = 'incidents'
   ORDER BY version_no DESC LIMIT 1;
  IF rec.id IS NULL THEN RAISE EXCEPTION 'incident record not found' USING ERRCODE = 'no_data_found'; END IF;
  INSERT INTO public.incident_investigations AS x
    (incident_entity_id, site_id, region_id, method, status, lead_id, root_cause_category, root_cause,
     contributing_factors, timeline, due_date, created_by)
  VALUES (rec.entity_id, rec.site_id, rec.region_id,
    coalesce(nullif(p_body ->> 'method', ''), 'five_whys'),
    coalesce(nullif(p_body ->> 'status', ''), 'investigating'),
    nullif(p_body ->> 'lead_id', '')::uuid, nullif(p_body ->> 'root_cause_category', ''),
    nullif(p_body ->> 'root_cause', ''), coalesce(p_body -> 'contributing_factors', '[]'::jsonb),
    coalesce(p_body -> 'timeline', '[]'::jsonb), (p_body ->> 'due_date')::date, public.app_actor())
  ON CONFLICT (incident_entity_id) DO UPDATE SET method = EXCLUDED.method,
    status = CASE WHEN x.status = 'closed' THEN x.status ELSE EXCLUDED.status END,
    lead_id = EXCLUDED.lead_id, root_cause_category = EXCLUDED.root_cause_category,
    root_cause = EXCLUDED.root_cause, contributing_factors = EXCLUDED.contributing_factors,
    timeline = EXCLUDED.timeline, due_date = EXCLUDED.due_date
  RETURNING x.* INTO r;
  PERFORM public.log_audit_write('incident_investigation_save', 'incident_investigation', r.id::text,
    NULL, to_jsonb(r), nullif(p_body ->> 'reason', ''));
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION incident_capa_save(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE inv record; r record; v_id uuid := nullif(p_body ->> 'id', '')::uuid;
BEGIN
  PERFORM public.advanced_ops_require('incident_investigation');
  IF NOT (public.app_actor_is_system_admin() OR public.app_actor_is_admin('incidents', 'edit')
          OR public.app_actor_is_admin('settings', 'edit')) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO inv FROM public.incident_investigations
   WHERE id = (p_body ->> 'investigation_id')::uuid;
  IF inv.id IS NULL THEN RAISE EXCEPTION 'investigation not found' USING ERRCODE = 'no_data_found'; END IF;
  IF inv.status = 'closed' THEN
    RAISE EXCEPTION 'investigation is closed' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.incident_capa_actions AS x
    (id, investigation_id, kind, action_en, action_ar, owner_id, due_date, status,
     effectiveness_check, verified_by, verified_at, created_by)
  VALUES (coalesce(v_id, gen_random_uuid()), inv.id, p_body ->> 'kind', p_body ->> 'action_en',
    nullif(p_body ->> 'action_ar', ''), nullif(p_body ->> 'owner_id', '')::uuid,
    (p_body ->> 'due_date')::date, coalesce(nullif(p_body ->> 'status', ''), 'open'),
    nullif(p_body ->> 'effectiveness_check', ''),
    CASE WHEN p_body ->> 'status' = 'verified' THEN public.app_actor() END,
    CASE WHEN p_body ->> 'status' = 'verified' THEN clock_timestamp() END, public.app_actor())
  ON CONFLICT (id) DO UPDATE SET kind = EXCLUDED.kind, action_en = EXCLUDED.action_en,
    action_ar = EXCLUDED.action_ar, owner_id = EXCLUDED.owner_id, due_date = EXCLUDED.due_date,
    status = EXCLUDED.status, effectiveness_check = EXCLUDED.effectiveness_check,
    verified_by = EXCLUDED.verified_by, verified_at = EXCLUDED.verified_at
  RETURNING x.* INTO r;
  UPDATE public.incident_investigations SET status = 'capa_pending'
   WHERE id = inv.id AND status IN ('open', 'investigating');
  PERFORM public.log_audit_write('incident_capa_save', 'incident_capa_action', r.id::text,
    NULL, to_jsonb(r), nullif(p_body ->> 'reason', ''));
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION incident_investigation_close(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE inv record; open_n int; unverified int; total_n int; require_ver boolean;
BEGIN
  PERFORM public.advanced_ops_require('incident_investigation');
  IF NOT (public.app_actor_is_system_admin() OR public.app_actor_is_admin('incidents', 'edit')
          OR public.app_actor_is_admin('settings', 'edit')) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO inv FROM public.incident_investigations
   WHERE id = (p_body ->> 'investigation_id')::uuid FOR UPDATE;
  IF inv.id IS NULL THEN RAISE EXCEPTION 'investigation not found' USING ERRCODE = 'no_data_found'; END IF;
  IF inv.status = 'closed' THEN
    RAISE EXCEPTION 'investigation is already closed' USING ERRCODE = 'check_violation'; END IF;
  IF char_length(btrim(coalesce(inv.root_cause, ''))) < 3 THEN
    RAISE EXCEPTION 'root cause is required before closure' USING ERRCODE = 'check_violation'; END IF;
  SELECT count(*) FILTER (WHERE status IN ('open', 'in_progress')),
         count(*) FILTER (WHERE status = 'done'), count(*) FILTER (WHERE status <> 'cancelled')
    INTO open_n, unverified, total_n FROM public.incident_capa_actions WHERE investigation_id = inv.id;
  require_ver := coalesce((public.advanced_ops_cfg() -> 'incident_investigation'
    ->> 'require_capa_verification')::boolean, true);
  IF open_n > 0 OR (require_ver AND (unverified > 0 OR total_n = 0)) THEN
    RAISE EXCEPTION 'CAPA actions are not finished and verified' USING ERRCODE = 'check_violation'; END IF;
  IF inv.lead_id IS NOT NULL AND inv.lead_id = public.app_actor()
     AND NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'the investigation lead cannot verify their own closure'
      USING ERRCODE = 'check_violation'; END IF;
  UPDATE public.incident_investigations SET status = 'closed', closed_at = clock_timestamp(),
    closed_by = public.app_actor(), closure_verified_by = public.app_actor()
   WHERE id = inv.id RETURNING * INTO inv;
  PERFORM public.log_audit_write('incident_investigation_close', 'incident_investigation', inv.id::text,
    NULL, to_jsonb(inv), nullif(p_body ->> 'reason', ''));
  RETURN to_jsonb(inv);
END $$;

CREATE OR REPLACE FUNCTION incident_safety_indicators_json(p_from date DEFAULT NULL, p_to date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'from', p_from, 'to', p_to,
    'incidents', (SELECT count(*) FROM public.register_records r
      WHERE r.register_key = 'incidents' AND r.is_current
        AND (p_from IS NULL OR (r.data ->> 'incident_date')::date >= p_from)
        AND (p_to IS NULL OR (r.data ->> 'incident_date')::date <= p_to)),
    'by_severity', coalesce((SELECT jsonb_object_agg(sev, n)
      FROM (SELECT coalesce(data ->> 'severity', 'unknown') AS sev, count(*) n
              FROM public.register_records
             WHERE register_key = 'incidents' AND is_current GROUP BY 1) r), '{}'::jsonb),
    'investigations_open', (SELECT count(*) FROM public.incident_investigations WHERE status <> 'closed'),
    'investigations_overdue', (SELECT count(*) FROM public.incident_investigations
      WHERE status <> 'closed' AND due_date < CURRENT_DATE),
    'investigations_closed', (SELECT count(*) FROM public.incident_investigations WHERE status = 'closed'),
    'capa_open', (SELECT count(*) FROM public.incident_capa_actions WHERE status IN ('open', 'in_progress')),
    'capa_overdue', (SELECT count(*) FROM public.incident_capa_actions
      WHERE status IN ('open', 'in_progress') AND due_date < CURRENT_DATE),
    'capa_verified', (SELECT count(*) FROM public.incident_capa_actions WHERE status = 'verified'),
    'avg_days_to_close', (SELECT round(avg(extract(epoch FROM (closed_at - created_at)) / 86400)::numeric, 1)
      FROM public.incident_investigations WHERE closed_at IS NOT NULL),
    'repeat_root_causes', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'category', root_cause_category, 'count', n) ORDER BY n DESC)
      FROM (SELECT root_cause_category, count(*) n FROM public.incident_investigations
             WHERE root_cause_category IS NOT NULL GROUP BY 1 HAVING count(*) > 1) s), '[]'::jsonb));
END $$;

-- Data reset coverage (0152): decisions for the nine tables above (see the
-- header). data_reset_plan() is an accumulating function: patch the stored
-- text in place and idempotently, never redefine it from an old base.
DO $$
DECLARE def text;
  marker text := '(''document_site_overrides'', ''delete'', ''documents'', ''ARRAY[''''documents'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''approval_quorum_policies''' IN def) = 0 THEN
    IF position('''sla_rules''' IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_plan: the keep list anchor sla_rules was not found'; END IF;
    def := replace(def, '''sla_rules''',
      '''sla_rules'', ''approval_quorum_policies'', ''vendor_sla_rules''');
  END IF;
  IF position('''approval_quorum_votes''' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_plan: the document_site_overrides row was not found'; END IF;
    def := replace(def, marker, marker
      || ' (''approval_quorum_votes'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),'
      || ' (''vendor_sla_deductions'', ''delete'', ''kpi'', ''ARRAY[''''kpi'''']''),'
      || ' (''vendor_scorecards'', ''delete'', ''kpi'', ''ARRAY[''''kpi'''']''),'
      || ' (''document_version_reviews'', ''delete'', ''documents'', ''ARRAY[''''documents'''']''),'
      || ' (''document_review_stamps'', ''delete'', ''documents'', ''ARRAY[''''documents'''']''),'
      || ' (''incident_capa_actions'', ''delete'', ''incidents'', ''ARRAY[''''incidents'''']''),'
      || ' (''incident_investigations'', ''delete'', ''incidents'', ''ARRAY[''''incidents'''']''),');
  END IF;
  EXECUTE def;
END $$;

-- The delete order of data_reset_core lists every table once, children
-- before parents: stamps and reviews point at document_files, so they go
-- before it; votes, deductions, scorecards, CAPA actions and investigations
-- only point at kept tables (policies, rules, parties, users) or at each
-- other (CAPA before its investigation), so they go with the baselines,
-- before sites and the register records. Patched in place, idempotent;
-- data_reset_core has two overloads and only the one with the table list
-- carries the anchors.
DO $$
DECLARE r record; def text; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''document_review_stamps''' IN def) > 0 THEN
      found := true;
    ELSIF position('''document_files'', ''document_record_snapshots'',' IN def) > 0
      AND position('''baseline_entries'', ''baseline_versions'',' IN def) > 0 THEN
      def := replace(def, '''document_files'', ''document_record_snapshots'',',
        '''document_review_stamps'', ''document_version_reviews'', ''document_files'', ''document_record_snapshots'',');
      def := replace(def, '''baseline_entries'', ''baseline_versions'',',
        '''approval_quorum_votes'', ''vendor_sla_deductions'', ''vendor_scorecards'', ''incident_capa_actions'', ''incident_investigations'', ''baseline_entries'', ''baseline_versions'',');
      EXECUTE def;
      found := true;
    END IF;
  END LOOP;
  IF NOT found THEN
    RAISE EXCEPTION 'data_reset_core: the delete-order anchors were not found'; END IF;
END $$;

-- Grants (reserved auth/RLS gate: flag in the PR, do not merge here) --------
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['advanced_ops_cfg()', 'advanced_ops_enabled(text)', 'advanced_ops_require(text)',
    'advanced_ops_touch()', 'approval_quorum_votes_immutable()', 'incident_capa_progress()',
    'advanced_ops_settings_json()', 'admin_set_advanced_ops(jsonb,text,integer)',
    'approval_quorum_policy_save(jsonb)', 'approval_quorum_evaluate(jsonb)', 'approval_quorum_vote(jsonb)',
    'vendor_sla_rule_save(jsonb)', 'vendor_sla_assess(jsonb)', 'vendor_scorecard_generate(jsonb)',
    'vendor_scorecards_json(uuid,date)', 'document_review_file_visible(uuid)',
    'document_review_compare(jsonb)', 'document_review_stamp(jsonb)',
    'document_review_stamps_json(uuid)', 'incident_investigation_save(jsonb)', 'incident_capa_save(jsonb)',
    'incident_investigation_close(jsonb)', 'incident_safety_indicators_json(date,date)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION advanced_ops_settings_json(), admin_set_advanced_ops(jsonb, text, integer),
      approval_quorum_policy_save(jsonb), approval_quorum_evaluate(jsonb), approval_quorum_vote(jsonb),
      vendor_sla_rule_save(jsonb), vendor_sla_assess(jsonb), vendor_scorecard_generate(jsonb),
      vendor_scorecards_json(uuid, date), document_review_compare(jsonb), document_review_stamp(jsonb),
      document_review_stamps_json(uuid), incident_investigation_save(jsonb), incident_capa_save(jsonb),
      incident_investigation_close(jsonb), incident_safety_indicators_json(date, date) TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    -- KEEP tables: SELECT + UPDATE (the SHARE lock); DELETE tables: SELECT + DELETE.
    GRANT SELECT, UPDATE ON approval_quorum_policies, vendor_sla_rules TO pmis_reset_owner;
    GRANT SELECT, DELETE ON approval_quorum_votes, vendor_sla_deductions, vendor_scorecards,
      document_version_reviews, document_review_stamps, incident_investigations,
      incident_capa_actions TO pmis_reset_owner;
  END IF;
END $$;
