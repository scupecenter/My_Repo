-- 12082_plc_creation22_persisted: persisted completion for PLC-041..PLC-062 (one project record/screen, draft isolation, intake/submit/approve/activate, project states, eight-level settings, fields/evidence/deficiencies/masking).
-- plc22 persisted core: hierarchical stored settings, scoped records, event log,
-- notification outbox with DLQ, background trigger tick. Idempotent: the same
-- core is carried by each ai-design48 carrier under its own migration number;
-- merging a second carrier re-runs CREATE IF NOT EXISTS / OR REPLACE only.
-- Scope is always server-derived: app_actor(), role assignments, wf_actor_regions.
-- Nothing in a request body can widen scope or permissions: every door checks
-- app_has_permission / app_actor_is_admin against the real permission grid.

CREATE TABLE IF NOT EXISTS public.plc22_settings (
  scope text NOT NULL CHECK (scope IN ('global','tenant','project','role','user')),
  scope_id text NOT NULL DEFAULT '',
  key text NOT NULL,
  value jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  reason text,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope, scope_id, key)
);
CREATE TABLE IF NOT EXISTS public.plc22_settings_history (
  id bigserial PRIMARY KEY,
  scope text NOT NULL, scope_id text NOT NULL DEFAULT '', key text NOT NULL,
  value jsonb NOT NULL, version integer NOT NULL, reason text,
  changed_by uuid, changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.plc22_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_code text NOT NULL,
  kind text NOT NULL,
  owner_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  project_code text,
  region_id integer,
  status text NOT NULL DEFAULT 'open',
  title text NOT NULL DEFAULT '',
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  links jsonb NOT NULL DEFAULT '[]'::jsonb,
  version integer NOT NULL DEFAULT 1,
  idempotency_key text,
  due_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS plc22_records_idem_idx ON public.plc22_records (owner_id, item_code, kind, idempotency_key) WHERE idempotency_key IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS plc22_records_owner_idx ON public.plc22_records (owner_id, item_code, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS plc22_records_due_idx ON public.plc22_records (due_at) WHERE deleted_at IS NULL AND status IN ('open','pending','quarantined','active','awaiting-approval');
CREATE TABLE IF NOT EXISTS public.plc22_events (
  id bigserial PRIMARY KEY,
  record_id uuid REFERENCES public.plc22_records(id) ON DELETE CASCADE,
  item_code text NOT NULL, event text NOT NULL,
  actor_id uuid, payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.plc22_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  record_id uuid REFERENCES public.plc22_records(id) ON DELETE CASCADE,
  item_code text NOT NULL, kind text NOT NULL DEFAULT 'plc22_notice',
  recipient_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  title text NOT NULL, body text, link text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','dead')),
  attempts integer NOT NULL DEFAULT 0, last_error text,
  created_at timestamptz NOT NULL DEFAULT now(), sent_at timestamptz
);
CREATE INDEX IF NOT EXISTS plc22_outbox_pending_idx ON public.plc22_outbox (created_at) WHERE status = 'pending';

DO $$ DECLARE t text; app_roles text; BEGIN
  FOREACH t IN ARRAY ARRAY['plc22_settings','plc22_settings_history','plc22_records','plc22_events','plc22_outbox'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_definer_read', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO pmis_definer, pmis_reset_owner USING (true)', t || '_definer_read', t);
      EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO pmis_reset_owner', t);
    ELSE
      EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO pmis_definer USING (true)', t || '_definer_read', t);
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS rls_seed_write ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON public.%I FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding())', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    -- Revoke from both app roles in one statement: app_grants.sql grants sham_app
    -- directly, so naming only pmis_app would leave sham_app's grant in place.
    SELECT string_agg(rolname, ', ') INTO app_roles
      FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app');
    IF app_roles IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM %s', t, app_roles);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
    EXECUTE format('ALTER TABLE public.%I OWNER TO pmis_definer', t);
  END LOOP;
END $$;

-- data reset classification (0152), tolerant idempotent patch
DO $$ DECLARE def text; BEGIN
  BEGIN def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  EXCEPTION WHEN OTHERS THEN RETURN; END;
  IF position('''plc22_settings''' IN def) = 0 AND position('''link_triggers''' IN def) > 0 THEN
    def := replace(def, '''link_triggers''', '''link_triggers'', ''plc22_settings'', ''plc22_settings_history''');
  END IF;
  IF position('''plc22_records''' IN def) = 0 AND position('''alert_rule_fires''' IN def) > 0 THEN
    def := replace(def, '''alert_rule_fires''', '''alert_rule_fires'', ''plc22_records'', ''plc22_events'', ''plc22_outbox''');
  END IF;
  EXECUTE def;
END $$;

CREATE OR REPLACE FUNCTION public.plc22_item_module(p_item text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT CASE
  WHEN p_item = 'PLC-041' THEN 'deliverables'
  WHEN p_item = 'PLC-042' THEN 'deliverables'
  WHEN p_item = 'PLC-043' THEN 'deliverables'
  WHEN p_item = 'PLC-044' THEN 'deliverables'
  WHEN p_item = 'PLC-045' THEN 'approvals'
  WHEN p_item = 'PLC-046' THEN 'approvals'
  WHEN p_item = 'PLC-047' THEN 'approvals'
  WHEN p_item = 'PLC-048' THEN 'deliverables'
  WHEN p_item = 'PLC-049' THEN 'deliverables'
  WHEN p_item = 'PLC-050' THEN 'admin.settings'
  WHEN p_item = 'PLC-051' THEN 'admin.settings'
  WHEN p_item = 'PLC-052' THEN 'admin.settings'
  WHEN p_item = 'PLC-053' THEN 'admin.settings'
  WHEN p_item = 'PLC-054' THEN 'admin.settings'
  WHEN p_item = 'PLC-055' THEN 'admin.settings'
  WHEN p_item = 'PLC-056' THEN 'admin.settings'
  WHEN p_item = 'PLC-057' THEN 'admin.settings'
  WHEN p_item = 'PLC-058' THEN 'admin.settings'
  WHEN p_item = 'PLC-059' THEN 'deliverables'
  WHEN p_item = 'PLC-060' THEN 'library'
  WHEN p_item = 'PLC-061' THEN 'deliverables'
  WHEN p_item = 'PLC-062' THEN 'audit'
  ELSE 'deliverables' END $$;

CREATE OR REPLACE FUNCTION public.plc22_require(p_item text, p_action text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); module_ text := public.plc22_item_module(p_item);
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'plc22: signed-in actor required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF module_ = 'admin.settings' THEN
    IF NOT public.app_actor_is_admin('admin.settings', p_action::"PermissionAction") THEN
      RAISE EXCEPTION 'plc22: % on admin.settings required', p_action USING ERRCODE = 'insufficient_privilege'; END IF;
  ELSIF NOT (public.app_has_permission(actor, module_, p_action::"PermissionAction")
             OR public.app_has_permission(actor, 'deliverables', p_action::"PermissionAction")) THEN
    RAISE EXCEPTION 'plc22: % on % (or deliverables) required', p_action, module_ USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN actor;
END $$;

CREATE OR REPLACE FUNCTION public.plc22_scope() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'plc22: signed-in actor required' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'user_id', actor,
    'roles', coalesce((SELECT jsonb_agg(DISTINCT r.code) FROM public.user_role_assignments a
      JOIN public.roles r ON r.id = a.role_id
      WHERE a.user_id = actor AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())), '[]'::jsonb),
    'regions', public.wf_actor_regions('deliverables', 'view'::"PermissionAction"),
    'is_admin', public.app_actor_is_system_admin());
END $$;

CREATE OR REPLACE FUNCTION public.plc22_settings_resolve(p_key text, p_project text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); layers jsonb := '[]'::jsonb; r record; roles text[];
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'plc22: signed-in actor required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_has_permission(actor, 'deliverables', 'view'::"PermissionAction")
          OR public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")) THEN
    RAISE EXCEPTION 'plc22: view on deliverables required' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT coalesce(array_agg(DISTINCT ro.code), '{}') INTO roles FROM public.user_role_assignments a
    JOIN public.roles ro ON ro.id = a.role_id
    WHERE a.user_id = actor AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now());
  FOR r IN SELECT * FROM public.plc22_settings s WHERE s.key = p_key AND (
      s.scope IN ('global','tenant')
      OR (s.scope = 'project' AND p_project IS NOT NULL AND s.scope_id = p_project)
      OR (s.scope = 'role' AND s.scope_id = ANY (roles))
      OR (s.scope = 'user' AND s.scope_id = actor::text))
    ORDER BY CASE s.scope WHEN 'global' THEN 1 WHEN 'tenant' THEN 2 WHEN 'project' THEN 3 WHEN 'role' THEN 4 ELSE 5 END
  LOOP layers := layers || jsonb_build_object('scope', r.scope, 'scope_id', r.scope_id,
      -- Governance policy is not a role or user preference: a legacy role
      -- or user layer never carries initiation policy into the stack.
      'value', CASE WHEN r.scope IN ('role','user') AND p_key = 'plc22.creation'
                    THEN r.value - 'initiation' ELSE r.value END,
      'version', r.version, 'updated_at', r.updated_at); END LOOP;
  RETURN jsonb_build_object('key', p_key, 'project', p_project, 'layers', layers,
    'found', jsonb_array_length(layers) > 0,
    'value', CASE WHEN jsonb_array_length(layers) > 0 THEN layers -> -1 -> 'value' ELSE NULL END,
    'scope', CASE WHEN jsonb_array_length(layers) > 0 THEN layers -> -1 ->> 'scope' ELSE NULL END);
END $$;

CREATE OR REPLACE FUNCTION public.plc22_settings_save(p_scope text, p_scope_id text, p_key text, p_value jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); sid text := coalesce(p_scope_id, ''); old record; v int;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'plc22: signed-in actor required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_scope NOT IN ('global','tenant','project','role','user') THEN RAISE EXCEPTION 'plc22: bad scope' USING ERRCODE = 'raise_exception'; END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) < 3 THEN RAISE EXCEPTION 'plc22: reason required' USING ERRCODE = 'raise_exception'; END IF;
  IF p_scope = 'user' THEN
    sid := actor::text; -- server-derived, body scope_id is ignored for the user layer
    IF NOT public.app_has_permission(actor, 'deliverables', 'view'::"PermissionAction") THEN
      RAISE EXCEPTION 'plc22: view on deliverables required' USING ERRCODE = 'insufficient_privilege'; END IF;
  ELSIF NOT public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction") THEN
    RAISE EXCEPTION 'plc22: edit on admin.settings required for shared layers' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_scope IN ('global','tenant') THEN sid := ''; END IF;
  -- Initiation/Steering governance policy is stored policy set under
  -- admin.settings.edit on global/tenant/project only; the role and user
  -- layers can never carry or relax it (one rule in every reader).
  IF p_key = 'plc22.creation' AND p_value ? 'initiation' THEN
    IF p_scope IN ('role','user') THEN
      RAISE EXCEPTION 'plc22: initiation governance policy cannot be saved in the role or user settings layer'
        USING ERRCODE = 'insufficient_privilege'; END IF;
    IF coalesce(p_value #>> '{initiation,pmoMode}', '') NOT IN ('',
        'supportive','controlling','directive','strategic') THEN
      RAISE EXCEPTION 'plc22: initiation pmoMode is not a known mode' USING ERRCODE = 'raise_exception'; END IF;
    IF coalesce(p_value #>> '{initiation,quorumPercent}', '') <> ''
       AND ((p_value #>> '{initiation,quorumPercent}')::numeric < 1
         OR (p_value #>> '{initiation,quorumPercent}')::numeric > 100) THEN
      RAISE EXCEPTION 'plc22: initiation quorumPercent must be 1..100' USING ERRCODE = 'raise_exception'; END IF;
    IF coalesce(p_value #>> '{initiation,majorityRule}', '') NOT IN ('',
        'simple_majority_of_eligible_votes','simple_majority_of_quorum_base',
        'two_thirds_of_eligible_votes','two_thirds_of_quorum_base',
        'unanimous_of_eligible_votes') THEN
      RAISE EXCEPTION 'plc22: initiation majorityRule is not a known rule' USING ERRCODE = 'raise_exception'; END IF;
    IF coalesce(p_value #>> '{initiation,meetingCadence}', '') NOT IN ('',
        'weekly','monthly','quarterly','monthly_and_exception','exception_only') THEN
      RAISE EXCEPTION 'plc22: initiation meetingCadence is not a known cadence' USING ERRCODE = 'raise_exception'; END IF;
    IF jsonb_typeof(p_value #> '{initiation,vetoInterests}') = 'array'
       AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_value #> '{initiation,vetoInterests}') x
                   WHERE x NOT IN ('executive','senior_user','senior_supplier','finance',
                                   'risk','quality','operations','contractor','member')) THEN
      RAISE EXCEPTION 'plc22: initiation vetoInterests must be committee interests' USING ERRCODE = 'raise_exception'; END IF;
    -- A partial initiation document is accepted and deep-completed on
    -- read/merge (plc22_initiation_policy_complete); what is present must
    -- still be well-typed, so a malformed nested value can never relax a
    -- higher constraint by omission. Mirrors validateInitiationPolicy.
    IF p_value #> '{initiation,tolerances}' IS NOT NULL AND (
         jsonb_typeof(p_value #> '{initiation,tolerances}') <> 'object'
         OR EXISTS (SELECT 1 FROM jsonb_each(
              CASE WHEN jsonb_typeof(p_value #> '{initiation,tolerances}') = 'object'
                   THEN p_value #> '{initiation,tolerances}' ELSE '{}'::jsonb END) lvl
            WHERE lvl.key IN ('project','stage','workPackage') AND (
              jsonb_typeof(lvl.value) <> 'object'
              OR EXISTS (SELECT 1 FROM jsonb_each(
                   CASE WHEN jsonb_typeof(lvl.value) = 'object'
                        THEN lvl.value ELSE '{}'::jsonb END) m
                 WHERE (m.key IN ('costPct','scheduleDays','benefitShortfallPct')
                        AND (jsonb_typeof(m.value) <> 'number'
                             OR (m.value)::numeric < 0 OR (m.value)::numeric > 36500))
                    OR (m.key = 'riskExposure'
                        AND coalesce(m.value #>> '{}', '') NOT IN
                            ('low','medium','high','critical')))))) THEN
      RAISE EXCEPTION 'plc22: initiation tolerances must name non-negative metrics and a risk rank'
        USING ERRCODE = 'raise_exception'; END IF;
    IF p_value #> '{initiation,ai}' IS NOT NULL AND (
         jsonb_typeof(p_value #> '{initiation,ai}') <> 'object'
         OR EXISTS (SELECT 1 FROM jsonb_each(
              CASE WHEN jsonb_typeof(p_value #> '{initiation,ai}') = 'object'
                   THEN p_value #> '{initiation,ai}' ELSE '{}'::jsonb END) a
            WHERE (a.key IN ('enabled','requireSources','requireConfidence',
                             'partialDiff','undoBeforeApproval')
                   AND jsonb_typeof(a.value) <> 'boolean')
               OR (a.key IN ('surfaces','forbidden')
                   AND (jsonb_typeof(a.value) <> 'array'
                        OR EXISTS (SELECT 1 FROM jsonb_array_elements(a.value) x
                                   WHERE jsonb_typeof(x) <> 'string'))))) THEN
      RAISE EXCEPTION 'plc22: initiation ai safeguards must be booleans and surfaces/forbidden string arrays'
        USING ERRCODE = 'raise_exception'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_each(p_value -> 'initiation') e
        WHERE e.key IN ('steeringRequiredFor','businessCaseRequiredFor',
                        'assuranceRequiredFor','operationsRequiredFor') AND (
          jsonb_typeof(e.value) <> 'object'
          OR EXISTS (SELECT 1 FROM jsonb_each(
               CASE WHEN jsonb_typeof(e.value) = 'object'
                    THEN e.value ELSE '{}'::jsonb END) dim
             WHERE dim.key IN ('sizes','risks','types')
               AND (jsonb_typeof(dim.value) <> 'array'
                    OR EXISTS (SELECT 1 FROM jsonb_array_elements(dim.value) x
                               WHERE jsonb_typeof(x) <> 'string'))))) THEN
      RAISE EXCEPTION 'plc22: initiation required-for sets must be string arrays'
        USING ERRCODE = 'raise_exception'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_each(p_value -> 'initiation') e
        WHERE e.key IN ('charterRequired','sponsorDeputyRequired',
                        'seniorUserRequiredWhenSteering','seniorSupplierRequiredWhenSteering',
                        'qualityRequired','financeRequired','acceptanceRequired',
                        'contractorRequiredWhenExternal','conflictRecusal','deputyMayVote',
                        'delegationLimitsRequired','secretaryRequiredWhenSteering',
                        'directiveAdminActivated','enabled')
          AND jsonb_typeof(e.value) <> 'boolean') THEN
      RAISE EXCEPTION 'plc22: initiation governance flags must be booleans'
        USING ERRCODE = 'raise_exception'; END IF;
  END IF;
  SELECT * INTO old FROM public.plc22_settings WHERE scope = p_scope AND scope_id = sid AND key = p_key FOR UPDATE;
  v := coalesce(old.version, 0) + 1;
  INSERT INTO public.plc22_settings (scope, scope_id, key, value, version, reason, updated_by, updated_at)
  VALUES (p_scope, sid, p_key, p_value, v, p_reason, actor, now())
  ON CONFLICT (scope, scope_id, key) DO UPDATE SET value = EXCLUDED.value, version = EXCLUDED.version,
    reason = EXCLUDED.reason, updated_by = EXCLUDED.updated_by, updated_at = now();
  INSERT INTO public.plc22_settings_history (scope, scope_id, key, value, version, reason, changed_by)
  VALUES (p_scope, sid, p_key, p_value, v, p_reason, actor);
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, before, after, reason, module_key, via)
  VALUES ('plc22_settings_save', 'plc22_setting', p_scope || ':' || sid || ':' || p_key, actor,
          CASE WHEN old IS NULL THEN NULL ELSE old.value END, p_value, p_reason, 'deliverables', 'api');
  RETURN jsonb_build_object('scope', p_scope, 'scope_id', sid, 'key', p_key, 'value', p_value, 'version', v);
END $$;

CREATE OR REPLACE FUNCTION public.plc22_settings_rollback(p_scope text, p_scope_id text, p_key text, p_to_version int, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE h record;
BEGIN
  SELECT * INTO h FROM public.plc22_settings_history
   WHERE scope = p_scope AND scope_id = coalesce(p_scope_id,'') AND key = p_key AND version = p_to_version
   ORDER BY id DESC LIMIT 1;
  IF h IS NULL THEN RAISE EXCEPTION 'plc22: no such settings version' USING ERRCODE = 'raise_exception'; END IF;
  RETURN public.plc22_settings_save(p_scope, p_scope_id, p_key, h.value, p_reason);
END $$;

CREATE OR REPLACE FUNCTION public.plc22_record_json(r public.plc22_records) RETURNS jsonb
LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('id', r.id, 'item_code', r.item_code, 'kind', r.kind,
  'owner_id', r.owner_id, 'project_code', r.project_code, 'region_id', r.region_id, 'status', r.status,
  'title', r.title, 'payload', r.payload, 'links', r.links, 'version', r.version, 'due_at', r.due_at,
  'created_at', r.created_at, 'updated_at', r.updated_at) $$;

CREATE OR REPLACE FUNCTION public.plc22_record_save(p_item text, p_kind text, p_id uuid, p_title text,
  p_payload jsonb, p_links jsonb, p_project text, p_region int, p_status text, p_idem text, p_due timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid; r public.plc22_records; regions int[];
BEGIN
  actor := public.plc22_require(p_item, 'edit');
  IF p_links IS NOT NULL AND jsonb_typeof(p_links) <> 'array' THEN RAISE EXCEPTION 'plc22: links must be an array' USING ERRCODE = 'raise_exception'; END IF;
  regions := public.wf_actor_regions(public.plc22_item_module(p_item), 'edit'::"PermissionAction");
  IF p_region IS NOT NULL AND regions IS NOT NULL AND NOT (p_region = ANY (regions)) THEN
    RAISE EXCEPTION 'plc22: region outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.plc22_records (item_code, kind, owner_id, project_code, region_id, status, title, payload, links, idempotency_key, due_at)
    VALUES (p_item, p_kind, actor, nullif(btrim(coalesce(p_project,'')),''), p_region,
            coalesce(nullif(p_status,''),'open'), coalesce(p_title,''), coalesce(p_payload,'{}'::jsonb),
            coalesce(p_links,'[]'::jsonb), nullif(p_idem,''), p_due)
    ON CONFLICT (owner_id, item_code, kind, idempotency_key) WHERE idempotency_key IS NOT NULL AND deleted_at IS NULL
    DO UPDATE SET updated_at = public.plc22_records.updated_at
    RETURNING * INTO r;
  ELSE
    SELECT * INTO r FROM public.plc22_records WHERE id = p_id AND deleted_at IS NULL FOR UPDATE;
    IF r IS NULL THEN RAISE EXCEPTION 'plc22: record not found' USING ERRCODE = 'raise_exception'; END IF;
    IF r.owner_id <> actor AND NOT public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction") THEN
      RAISE EXCEPTION 'plc22: only the owner or an admin may change this record' USING ERRCODE = 'insufficient_privilege'; END IF;
    UPDATE public.plc22_records SET title = coalesce(p_title, title), payload = coalesce(p_payload, payload),
      links = coalesce(p_links, links), project_code = coalesce(nullif(btrim(coalesce(p_project,'')),''), project_code),
      region_id = coalesce(p_region, region_id), status = coalesce(nullif(p_status,''), status),
      due_at = coalesce(p_due, due_at), version = version + 1, updated_at = now()
    WHERE id = p_id RETURNING * INTO r;
  END IF;
  INSERT INTO public.plc22_events (record_id, item_code, event, actor_id, payload)
  VALUES (r.id, r.item_code, CASE WHEN p_id IS NULL THEN 'created' ELSE 'updated' END, actor,
          jsonb_build_object('kind', r.kind, 'status', r.status, 'version', r.version));
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, module_key, via)
  VALUES ('plc22_record_save', 'plc22_record', r.id::text, actor, public.plc22_record_json(r), 'deliverables', 'api');
  RETURN public.plc22_record_json(r);
END $$;

CREATE OR REPLACE FUNCTION public.plc22_record_list(p_item text, p_kind text, p_status text, p_limit int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid; regions int[]; see_all boolean;
BEGIN
  actor := public.plc22_require(p_item, 'view');
  regions := public.wf_actor_regions(public.plc22_item_module(p_item), 'view'::"PermissionAction");
  see_all := public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
             OR public.app_has_permission(actor, 'deliverables', 'view_audit'::"PermissionAction");
  RETURN coalesce((SELECT jsonb_agg(public.plc22_record_json(x) ORDER BY x.updated_at DESC) FROM (
    SELECT * FROM public.plc22_records r WHERE r.deleted_at IS NULL AND r.item_code = p_item
      AND (p_kind IS NULL OR r.kind = p_kind) AND (p_status IS NULL OR r.status = p_status)
      AND (see_all OR r.owner_id = actor)
      AND (regions IS NULL OR r.region_id IS NULL OR r.region_id = ANY (regions))
    ORDER BY r.updated_at DESC LIMIT greatest(1, least(coalesce(p_limit, 50), 200))) x), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.plc22_record_transition(p_id uuid, p_to text, p_reason text, p_patch jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.plc22_records; actor uuid;
BEGIN
  SELECT * INTO r FROM public.plc22_records WHERE id = p_id AND deleted_at IS NULL FOR UPDATE;
  IF r IS NULL THEN RAISE EXCEPTION 'plc22: record not found' USING ERRCODE = 'raise_exception'; END IF;
  actor := public.plc22_require(r.item_code,
    CASE WHEN p_to IN ('approved','released','rejected','corrected','done','closed') THEN 'approve' ELSE 'edit' END);
  IF r.owner_id <> actor AND NOT public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")
     AND NOT public.app_has_permission(actor, 'deliverables', 'approve'::"PermissionAction") THEN
    RAISE EXCEPTION 'plc22: not your record' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_to NOT IN ('open','pending','quarantined','active','awaiting-approval','approved','released','rejected','corrected','done','closed','stopped','dead','synced','conflict-review') THEN
    RAISE EXCEPTION 'plc22: bad status' USING ERRCODE = 'raise_exception'; END IF;
  UPDATE public.plc22_records SET status = p_to, payload = payload || coalesce(p_patch, '{}'::jsonb),
    version = version + 1, updated_at = now() WHERE id = p_id RETURNING * INTO r;
  INSERT INTO public.plc22_events (record_id, item_code, event, actor_id, payload)
  VALUES (r.id, r.item_code, 'transition:' || p_to, actor, jsonb_build_object('reason', p_reason, 'patch', coalesce(p_patch,'{}'::jsonb)));
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, reason, module_key, via)
  VALUES ('plc22_record_transition', 'plc22_record', r.id::text, actor, public.plc22_record_json(r), p_reason, 'deliverables', 'api');
  IF r.owner_id <> actor THEN
    INSERT INTO public.plc22_outbox (record_id, item_code, recipient_id, title, body, link)
    VALUES (r.id, r.item_code, r.owner_id, 'AI item ' || r.item_code || ' is now ' || p_to, p_reason, '/pmo/plc-creation');
  END IF;
  RETURN public.plc22_record_json(r);
END $$;

CREATE OR REPLACE FUNCTION public.plc22_notify(p_record uuid, p_recipient uuid, p_title text, p_body text, p_link text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.plc22_records; o public.plc22_outbox;
BEGIN
  SELECT * INTO r FROM public.plc22_records WHERE id = p_record AND deleted_at IS NULL;
  IF r IS NULL THEN RAISE EXCEPTION 'plc22: record not found' USING ERRCODE = 'raise_exception'; END IF;
  PERFORM public.plc22_require(r.item_code, 'edit');
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_recipient) THEN
    RAISE EXCEPTION 'plc22: recipient not found' USING ERRCODE = 'raise_exception'; END IF;
  INSERT INTO public.plc22_outbox (record_id, item_code, recipient_id, title, body, link)
  VALUES (r.id, r.item_code, p_recipient, p_title, p_body, p_link) RETURNING * INTO o;
  RETURN jsonb_build_object('id', o.id, 'status', o.status, 'recipient_id', o.recipient_id);
END $$;

CREATE OR REPLACE FUNCTION public.plc22_outbox_dispatch(p_limit int DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE o record; sent int := 0; dead int := 0;
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'plc22: actor or signed job required' USING ERRCODE = 'insufficient_privilege'; END IF;
  FOR o IN SELECT * FROM public.plc22_outbox WHERE status = 'pending' ORDER BY created_at
           LIMIT greatest(1, least(coalesce(p_limit, 50), 200)) FOR UPDATE SKIP LOCKED LOOP
    BEGIN
      -- One notification channel (ARCHPLAN-06/AUTO-01): the central notify_emit door, never a
      -- raw INSERT. The outbox row claim above (SKIP LOCKED + status in this transaction) is
      -- the dedupe: one notification per recipient + root outbox event + channel + template kind.
      PERFORM public.notify_emit(ARRAY[o.recipient_id], o.kind, o.title, o.body, o.link, NULL, NULL, 'deliverables', 'none', NULL);
      UPDATE public.plc22_outbox SET status = 'sent', sent_at = now(), attempts = attempts + 1 WHERE id = o.id;
      sent := sent + 1;
    EXCEPTION WHEN OTHERS THEN
      UPDATE public.plc22_outbox SET attempts = attempts + 1, last_error = SQLERRM,
        status = CASE WHEN attempts + 1 >= 5 THEN 'dead' ELSE 'pending' END WHERE id = o.id;
      IF o.attempts + 1 >= 5 THEN dead := dead + 1; END IF;
    END;
  END LOOP;
  RETURN jsonb_build_object('sent', sent, 'dead', dead);
END $$;

CREATE OR REPLACE FUNCTION public.plc22_trigger_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.plc22_records; escalated int := 0; dispatched jsonb;
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'plc22: actor or signed job required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('sham.plc22_triggers')) THEN
    RETURN jsonb_build_object('escalated', 0, 'locked', true); END IF;
  FOR r IN SELECT * FROM public.plc22_records
           WHERE deleted_at IS NULL AND due_at IS NOT NULL AND due_at < now()
             AND status IN ('open','pending','quarantined','active','awaiting-approval')
             AND NOT EXISTS (SELECT 1 FROM public.plc22_events e WHERE e.record_id = plc22_records.id
                             AND e.event = 'escalated' AND e.created_at > now() - interval '12 hours')
           ORDER BY due_at LIMIT 200 FOR UPDATE SKIP LOCKED LOOP
    INSERT INTO public.plc22_events (record_id, item_code, event, payload)
    VALUES (r.id, r.item_code, 'escalated', jsonb_build_object('due_at', r.due_at, 'status', r.status));
    INSERT INTO public.plc22_outbox (record_id, item_code, recipient_id, title, body, link)
    VALUES (r.id, r.item_code, r.owner_id, 'Overdue PLC item ' || r.item_code, r.title, '/pmo/plc-creation');
    INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason, module_key, via, job_name)
    VALUES ('plc22_escalated', 'plc22_record', r.id::text, public.plc22_record_json(r), 'due date passed', 'deliverables', 'job', 'plc22_triggers');
    escalated := escalated + 1;
  END LOOP;
  dispatched := public.plc22_outbox_dispatch(100);
  RETURN jsonb_build_object('escalated', escalated, 'outbox', dispatched);
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.plc22_item_module(text)','public.plc22_require(text,text)','public.plc22_scope()',
    'public.plc22_settings_resolve(text,text)','public.plc22_settings_save(text,text,text,jsonb,text)',
    'public.plc22_settings_rollback(text,text,text,integer,text)',
    'public.plc22_record_save(text,text,uuid,text,jsonb,jsonb,text,integer,text,text,timestamptz)',
    'public.plc22_record_list(text,text,text,integer)','public.plc22_record_transition(uuid,text,text,jsonb)',
    'public.plc22_notify(uuid,uuid,text,text,text)','public.plc22_outbox_dispatch(integer)','public.plc22_trigger_tick()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.plc22_record_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.plc22_records; actor uuid; regions int[];
BEGIN
  SELECT * INTO r FROM public.plc22_records WHERE id = p_id AND deleted_at IS NULL;
  IF r IS NULL THEN RAISE EXCEPTION 'plc22: record not found' USING ERRCODE = 'raise_exception'; END IF;
  actor := public.plc22_require(r.item_code, 'view');
  regions := public.wf_actor_regions(public.plc22_item_module(r.item_code), 'view'::"PermissionAction");
  IF r.owner_id <> actor AND NOT public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
     AND NOT public.app_has_permission(actor, 'deliverables', 'view_audit'::"PermissionAction") THEN
    RAISE EXCEPTION 'plc22: not your record' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF regions IS NOT NULL AND r.region_id IS NOT NULL AND NOT (r.region_id = ANY (regions)) THEN
    RAISE EXCEPTION 'plc22: region outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN public.plc22_record_json(r);
END $$;
DO $$ BEGIN
  EXECUTE 'ALTER FUNCTION public.plc22_record_get(uuid) OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.plc22_record_get(uuid) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.plc22_record_get(uuid) TO pmis_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.plc22_record_get(uuid) TO pmis_app';
  END IF;
END $$;

INSERT INTO public.plc22_settings (scope, scope_id, key, value, version, reason)
VALUES ('global', '', 'plc22.creation', '{"retentionDays":3650,"shareLinkMaxHours":72,"offlineDraftMaxHours":168,"metricsExcludeDrafts":true,"webhookExternalWrite":false,"mobileOfflineDraftOnly":true}'::jsonb, 1, 'plc creation22 global seed')
ON CONFLICT (scope, scope_id, key) DO NOTHING;
INSERT INTO public.plc22_settings_history (scope, scope_id, key, value, version, reason)
SELECT scope, scope_id, key, value, version, reason FROM public.plc22_settings
WHERE scope='global' AND scope_id='' AND key='plc22.creation'
  AND NOT EXISTS (SELECT 1 FROM public.plc22_settings_history h WHERE h.key='plc22.creation' AND h.version=1);

-- Seed the global layer for this surface (stored, editable, audited thereafter).
INSERT INTO public.plc22_settings (scope, scope_id, key, value, version, reason)
VALUES ('global', '', 'plc22.creation',
  '{"autoApproveDefault": false, "intakeGateMandatory": true, "draftExcludedFromExecution": true, "lockedHigherCannotRelax": true, "dangerousCapabilitiesDefaultOn": false, "sensitiveMaskByDefault": true}'::jsonb,
  1, 'plc22 creation global seed')
ON CONFLICT (scope, scope_id, key) DO NOTHING;
