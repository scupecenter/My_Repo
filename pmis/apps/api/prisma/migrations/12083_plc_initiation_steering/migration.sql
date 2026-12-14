-- 12083_plc_initiation_steering: INIT-01 one initiation card/package,
-- INIT-08 Steering Committee as an actual project formation, and the #3916
-- governance part of INIT-07 (decisions 317-320). One system, no parallel
-- methodology and no compliance claim: existing projects/project_members,
-- real Users/roles/permission grid, plc22 settings/events/outbox/audit.
-- Sponsor primary = Executive functionally; PMO Controlling by default,
-- Directive only by explicit Admin settings activation and never a bypass.
-- AI/Ask rows are Drafts only: no approval/send/activation/evidence change.

CREATE TABLE IF NOT EXISTS public.plc22_initiation_packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid REFERENCES public.projects(id) ON DELETE RESTRICT,
  code text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN
    ('draft','returned','in_review','approved_inactive','active','suspended','closed','benefits','cancelled')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  deficiencies jsonb NOT NULL DEFAULT '[]'::jsonb,
  fingerprint text,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  idempotency_key text,
  created_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  submitted_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  submitted_at timestamptz,
  approved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  approved_at timestamptz,
  activated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  activated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS plc22_initiation_idem_idx
  ON public.plc22_initiation_packages (created_by, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS plc22_initiation_status_idx
  ON public.plc22_initiation_packages (status, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.plc22_initiation_assignments (
  package_id uuid NOT NULL REFERENCES public.plc22_initiation_packages(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  role_code text NOT NULL,
  scope_kind text NOT NULL DEFAULT 'project' CHECK (scope_kind IN
    ('system','organization','portfolio','project','stage','work_package','record')),
  scope_id text NOT NULL DEFAULT '',
  actions jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_primary boolean NOT NULL DEFAULT false,
  deputy_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  valid_from timestamptz,
  valid_to timestamptz,
  authority jsonb NOT NULL DEFAULT '{}'::jsonb,
  conflict_declared boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','ended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (package_id, user_id, role_code, scope_kind, scope_id),
  CHECK (deputy_user_id IS NULL OR deputy_user_id <> user_id),
  CHECK (valid_to IS NULL OR valid_from IS NULL OR valid_to >= valid_from)
);
CREATE UNIQUE INDEX IF NOT EXISTS plc22_initiation_one_primary_sponsor_idx
  ON public.plc22_initiation_assignments (package_id)
  WHERE role_code = 'executive_sponsor' AND is_primary AND status = 'active';

CREATE TABLE IF NOT EXISTS public.plc22_steering_committees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id uuid NOT NULL UNIQUE REFERENCES public.plc22_initiation_packages(id) ON DELETE CASCADE,
  project_id uuid REFERENCES public.projects(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'forming' CHECK (status IN ('forming','formed','active','dissolved','archived')),
  chair_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  quorum_percent integer NOT NULL DEFAULT 50 CHECK (quorum_percent BETWEEN 1 AND 100),
  majority_rule text NOT NULL DEFAULT 'simple_majority_of_eligible_votes',
  meeting_cadence text NOT NULL DEFAULT 'monthly_and_exception',
  authority jsonb NOT NULL DEFAULT '{}'::jsonb,
  formed_at timestamptz,
  dissolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.plc22_steering_members (
  committee_id uuid NOT NULL REFERENCES public.plc22_steering_committees(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  interest text NOT NULL CHECK (interest IN
    ('executive','senior_user','senior_supplier','finance','risk','quality','operations','contractor','member')),
  deputy_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  voting boolean NOT NULL DEFAULT true,
  veto boolean NOT NULL DEFAULT false,
  conflict_declared boolean NOT NULL DEFAULT false,
  valid_from timestamptz,
  valid_to timestamptz,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','ended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (committee_id, user_id, interest),
  CHECK (deputy_user_id IS NULL OR deputy_user_id <> user_id),
  CHECK (valid_to IS NULL OR valid_from IS NULL OR valid_to >= valid_from)
);
CREATE UNIQUE INDEX IF NOT EXISTS plc22_steering_one_executive_idx
  ON public.plc22_steering_members (committee_id)
  WHERE interest = 'executive' AND status = 'active';

CREATE TABLE IF NOT EXISTS public.plc22_initiation_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id uuid NOT NULL REFERENCES public.plc22_initiation_packages(id) ON DELETE CASCADE,
  committee_id uuid REFERENCES public.plc22_steering_committees(id) ON DELETE SET NULL,
  kind text NOT NULL,
  decision text NOT NULL,
  reason text NOT NULL,
  votes jsonb NOT NULL DEFAULT '[]'::jsonb,
  quorum jsonb NOT NULL DEFAULT '{}'::jsonb,
  links jsonb NOT NULL DEFAULT '[]'::jsonb,
  follow_ups jsonb NOT NULL DEFAULT '[]'::jsonb,
  decided_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  decided_at timestamptz NOT NULL DEFAULT now(),
  idempotency_key text,
  UNIQUE (package_id, idempotency_key)
);
CREATE TABLE IF NOT EXISTS public.plc22_initiation_ai_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id uuid NOT NULL REFERENCES public.plc22_initiation_packages(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN
    ('draft','reviewed','applied_to_draft','rejected','undone')),
  changes jsonb NOT NULL DEFAULT '[]'::jsonb,
  diff jsonb NOT NULL DEFAULT '[]'::jsonb,
  base_version integer NOT NULL,
  undo_payload jsonb,
  reviewed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  applied_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  applied_at timestamptz,
  idempotency_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (package_id, actor_id, idempotency_key)
);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['plc22_initiation_packages','plc22_initiation_assignments',
    'plc22_steering_committees','plc22_steering_members','plc22_initiation_decisions',
    'plc22_initiation_ai_drafts'] LOOP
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
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM pmis_app', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
    EXECUTE format('ALTER TABLE public.%I OWNER TO pmis_definer', t);
  END LOOP;
END $$;

-- data reset classification (0152), tolerant idempotent patch
DO $$ DECLARE def text; BEGIN
  BEGIN def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  EXCEPTION WHEN OTHERS THEN RETURN; END;
  IF position('''plc22_initiation_packages''' IN def) = 0 AND position('''alert_rule_fires''' IN def) > 0 THEN
    def := replace(def, '''alert_rule_fires''', '''alert_rule_fires'', ''plc22_initiation_packages'', ''plc22_initiation_assignments'', ''plc22_steering_committees'', ''plc22_steering_members'', ''plc22_initiation_decisions'', ''plc22_initiation_ai_drafts''');
  END IF;
  EXECUTE def;
END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_actor(p_action text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'initiation: signed-in actor required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = actor AND u.status::text = 'active' AND u.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'initiation: active user required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_action = 'view' AND NOT (public.app_has_permission(actor, 'deliverables', 'view'::"PermissionAction")
      OR public.app_has_permission(actor, 'dashboard', 'view'::"PermissionAction")
      OR public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")) THEN
    RAISE EXCEPTION 'initiation: view on deliverables or dashboard required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_action = 'edit' AND NOT (public.app_has_permission(actor, 'deliverables', 'edit'::"PermissionAction")
      OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")) THEN
    RAISE EXCEPTION 'initiation: edit on deliverables required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_action = 'approve' AND NOT (public.app_has_permission(actor, 'approvals', 'approve'::"PermissionAction")
      OR public.app_has_permission(actor, 'deliverables', 'approve'::"PermissionAction")
      OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")) THEN
    RAISE EXCEPTION 'initiation: approve permission required' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN actor;
END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_visible(p_package uuid, p_actor uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT (public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
    OR public.app_has_permission(p_actor, 'deliverables', 'view_audit'::"PermissionAction")
    OR EXISTS (SELECT 1 FROM public.plc22_initiation_packages p
               WHERE p.id = p_package AND (p.created_by = p_actor OR p.submitted_by = p_actor))
    OR EXISTS (SELECT 1 FROM public.plc22_initiation_assignments a
               WHERE a.package_id = p_package AND a.user_id = p_actor AND a.status = 'active'
                 AND (a.valid_from IS NULL OR a.valid_from <= now())
                 AND (a.valid_to IS NULL OR a.valid_to > now()))
    OR EXISTS (SELECT 1 FROM public.plc22_steering_committees c
               JOIN public.plc22_steering_members m ON m.committee_id = c.id
               WHERE c.package_id = p_package AND m.user_id = p_actor AND m.status = 'active')
    OR EXISTS (SELECT 1 FROM public.plc22_initiation_packages p
               JOIN public.project_members pm ON pm.project_id = p.project_id
               WHERE p.id = p_package AND pm.user_id = p_actor)
  ) AND (
    public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
    OR NOT EXISTS (SELECT 1 FROM public.plc22_initiation_packages p WHERE p.id = p_package
                   AND nullif(p.payload #>> '{identity,regionId}', '') IS NOT NULL)
    OR public.wf_actor_regions('deliverables', 'view'::"PermissionAction") IS NULL
    OR EXISTS (SELECT 1 FROM public.plc22_initiation_packages p WHERE p.id = p_package
               AND (p.payload #>> '{identity,regionId}')::int =
                   ANY (public.wf_actor_regions('deliverables', 'view'::"PermissionAction")))
  )
$$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_json(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE p public.plc22_initiation_packages;
BEGIN
  SELECT * INTO p FROM public.plc22_initiation_packages WHERE id = p_id;
  IF p IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'id', p.id, 'project_id', p.project_id, 'code', p.code, 'status', p.status,
    'payload', p.payload, 'deficiencies', p.deficiencies, 'fingerprint', p.fingerprint,
    'version', p.version, 'created_by', p.created_by, 'submitted_by', p.submitted_by,
    'submitted_at', p.submitted_at, 'approved_by', p.approved_by, 'approved_at', p.approved_at,
    'activated_by', p.activated_by, 'activated_at', p.activated_at,
    'created_at', p.created_at, 'updated_at', p.updated_at,
    'assignments', coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.role_code, a.user_id)
      FROM public.plc22_initiation_assignments a WHERE a.package_id = p.id), '[]'::jsonb),
    'steering_committee', (SELECT to_jsonb(c) || jsonb_build_object('members',
        coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.interest, m.user_id)
          FROM public.plc22_steering_members m WHERE m.committee_id = c.id), '[]'::jsonb))
      FROM public.plc22_steering_committees c WHERE c.package_id = p.id),
    'decisions', coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.decided_at DESC)
      FROM public.plc22_initiation_decisions d WHERE d.package_id = p.id), '[]'::jsonb),
    'ai_drafts', coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.created_at DESC)
      FROM public.plc22_initiation_ai_drafts d WHERE d.package_id = p.id), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_notify(p_package uuid, p_title text, p_body text)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n int := 0; r record;
BEGIN
  FOR r IN
    SELECT DISTINCT user_id FROM (
      SELECT user_id FROM public.plc22_initiation_assignments
       WHERE package_id = p_package AND status = 'active'
      UNION SELECT m.user_id FROM public.plc22_steering_committees c
        JOIN public.plc22_steering_members m ON m.committee_id = c.id
       WHERE c.package_id = p_package AND m.status = 'active'
      UNION SELECT created_by FROM public.plc22_initiation_packages WHERE id = p_package
    ) s JOIN public.users u ON u.id = s.user_id AND u.status::text = 'active' AND u.deleted_at IS NULL
  LOOP
    INSERT INTO public.plc22_outbox (record_id, item_code, kind, recipient_id, title, body, link)
    VALUES (NULL, 'INIT-01', 'project_initiation', r.user_id, p_title, p_body,
            '/pmo/plc-creation?package=' || p_package::text);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_users(p_q text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('view');
BEGIN
  RETURN coalesce((SELECT jsonb_agg(x ORDER BY x.display_name) FROM (
    SELECT u.id, u.display_name, u.employee_id,
      coalesce((SELECT jsonb_agg(DISTINCT r.code) FROM public.user_role_assignments a
        JOIN public.roles r ON r.id = a.role_id
        WHERE a.user_id = u.id AND a.valid_from <= now()
          AND (a.valid_to IS NULL OR a.valid_to > now())), '[]'::jsonb) AS system_roles
    FROM public.users u
    WHERE u.status::text = 'active' AND u.deleted_at IS NULL
      AND (p_q IS NULL OR btrim(p_q) = '' OR u.display_name ILIKE '%' || btrim(p_q) || '%'
           OR u.email ILIKE '%' || btrim(p_q) || '%')
    ORDER BY u.display_name LIMIT 200) x), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_save(
  p_id uuid, p_payload jsonb, p_deficiencies jsonb, p_fingerprint text, p_idempotency text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('edit');
  p public.plc22_initiation_packages; a jsonb; m jsonb; committee_id uuid;
  code_ text := nullif(btrim(coalesce(p_payload #>> '{identity,code}', '')), '');
BEGIN
  IF code_ IS NULL THEN RAISE EXCEPTION 'initiation: project code required' USING ERRCODE = 'raise_exception'; END IF;
  -- Every assigned/member/deputy id must be an actual active User.
  IF EXISTS (
    SELECT 1 FROM (
      SELECT (x ->> 'userId') AS uid FROM jsonb_array_elements(coalesce(p_payload -> 'assignments', '[]'::jsonb)) x
      UNION SELECT (x ->> 'deputyUserId') FROM jsonb_array_elements(coalesce(p_payload -> 'assignments', '[]'::jsonb)) x
      UNION SELECT (x ->> 'userId') FROM jsonb_array_elements(coalesce(p_payload #> '{steering,members}', '[]'::jsonb)) x
      UNION SELECT (x ->> 'deputyUserId') FROM jsonb_array_elements(coalesce(p_payload #> '{steering,members}', '[]'::jsonb)) x
      UNION SELECT (p_payload #>> '{steering,chairUserId}')
    ) s WHERE uid IS NOT NULL AND uid <> ''
      AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id::text = s.uid
                      AND u.status::text = 'active' AND u.deleted_at IS NULL)
  ) THEN RAISE EXCEPTION 'initiation: assigned user is not an active user' USING ERRCODE = 'raise_exception'; END IF;

  IF p_id IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.plc22_initiation_packages x WHERE x.code = code_
               AND NOT (x.created_by = actor AND x.idempotency_key = nullif(p_idempotency, ''))) THEN
      RAISE EXCEPTION 'initiation: project code already has an initiation package' USING ERRCODE = 'raise_exception'; END IF;
    INSERT INTO public.plc22_initiation_packages
      (code, payload, deficiencies, fingerprint, idempotency_key, created_by)
    VALUES (code_, coalesce(p_payload, '{}'::jsonb), coalesce(p_deficiencies, '[]'::jsonb),
            p_fingerprint, nullif(p_idempotency, ''), actor)
    ON CONFLICT (created_by, idempotency_key) WHERE idempotency_key IS NOT NULL
    DO UPDATE SET updated_at = public.plc22_initiation_packages.updated_at
    RETURNING * INTO p;
    IF p.code <> code_ THEN
      RAISE EXCEPTION 'initiation: idempotency key already used for another package' USING ERRCODE = 'raise_exception';
    END IF;
  ELSE
    SELECT * INTO p FROM public.plc22_initiation_packages WHERE id = p_id FOR UPDATE;
    IF p IS NULL THEN RAISE EXCEPTION 'initiation: package not found' USING ERRCODE = 'raise_exception'; END IF;
    IF NOT public.plc22_initiation_visible(p.id, actor) THEN
      RAISE EXCEPTION 'initiation: package outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
    IF p.status NOT IN ('draft','returned') THEN
      RAISE EXCEPTION 'initiation: submitted package is frozen; return it before editing' USING ERRCODE = 'raise_exception'; END IF;
    UPDATE public.plc22_initiation_packages
       SET code = code_, payload = coalesce(p_payload, '{}'::jsonb),
           deficiencies = coalesce(p_deficiencies, '[]'::jsonb), fingerprint = p_fingerprint,
           version = version + 1, updated_at = now()
     WHERE id = p.id RETURNING * INTO p;
  END IF;

  DELETE FROM public.plc22_initiation_assignments WHERE package_id = p.id;
  FOR a IN SELECT * FROM jsonb_array_elements(coalesce(p_payload -> 'assignments', '[]'::jsonb)) LOOP
    IF coalesce(a ->> 'userId', '') = '' OR coalesce(a ->> 'roleCode', '') = '' THEN CONTINUE; END IF;
    INSERT INTO public.plc22_initiation_assignments
      (package_id, user_id, role_code, scope_kind, scope_id, actions, is_primary,
       deputy_user_id, valid_from, valid_to, authority, conflict_declared)
    VALUES (p.id, (a ->> 'userId')::uuid, a ->> 'roleCode',
      coalesce(nullif(a ->> 'scopeKind', ''), 'project'), coalesce(a ->> 'scopeId', ''),
      coalesce(a -> 'actions', '[]'::jsonb), coalesce((a ->> 'isPrimary')::boolean, false),
      nullif(a ->> 'deputyUserId', '')::uuid,
      nullif(a ->> 'validFrom', '')::timestamptz, nullif(a ->> 'validTo', '')::timestamptz,
      coalesce(a -> 'authority', '{}'::jsonb), coalesce((a ->> 'conflictDeclared')::boolean, false))
    ON CONFLICT (package_id, user_id, role_code, scope_kind, scope_id) DO UPDATE
      SET actions = EXCLUDED.actions, is_primary = EXCLUDED.is_primary,
          deputy_user_id = EXCLUDED.deputy_user_id, valid_from = EXCLUDED.valid_from,
          valid_to = EXCLUDED.valid_to, authority = EXCLUDED.authority,
          conflict_declared = EXCLUDED.conflict_declared, status = 'active', updated_at = now();
  END LOOP;

  INSERT INTO public.plc22_steering_committees
    (package_id, project_id, chair_user_id, quorum_percent, majority_rule, meeting_cadence, authority)
  VALUES (p.id, p.project_id, nullif(p_payload #>> '{steering,chairUserId}', '')::uuid,
    greatest(1, least(100, coalesce((p_payload #>> '{steering,quorumPercent}')::int, 50))),
    coalesce(nullif(p_payload #>> '{steering,majorityRule}', ''), 'simple_majority_of_eligible_votes'),
    coalesce(nullif(p_payload #>> '{steering,meetingCadence}', ''), 'monthly_and_exception'),
    coalesce(p_payload #> '{steering,authorityLimits}', '{}'::jsonb))
  ON CONFLICT (package_id) DO UPDATE
    SET chair_user_id = EXCLUDED.chair_user_id, quorum_percent = EXCLUDED.quorum_percent,
        majority_rule = EXCLUDED.majority_rule, meeting_cadence = EXCLUDED.meeting_cadence,
        authority = EXCLUDED.authority, updated_at = now()
  RETURNING id INTO committee_id;
  DELETE FROM public.plc22_steering_members WHERE committee_id = committee_id;
  FOR m IN SELECT * FROM jsonb_array_elements(coalesce(p_payload #> '{steering,members}', '[]'::jsonb)) LOOP
    IF coalesce(m ->> 'userId', '') = '' OR coalesce(m ->> 'interest', '') = '' THEN CONTINUE; END IF;
    INSERT INTO public.plc22_steering_members
      (committee_id, user_id, interest, deputy_user_id, voting, veto, conflict_declared, valid_from, valid_to)
    VALUES (committee_id, (m ->> 'userId')::uuid, m ->> 'interest',
      nullif(m ->> 'deputyUserId', '')::uuid,
      coalesce((m ->> 'voting')::boolean, true), coalesce((m ->> 'veto')::boolean, false),
      coalesce((m ->> 'conflictDeclared')::boolean, false),
      nullif(m ->> 'validFrom', '')::timestamptz, nullif(m ->> 'validTo', '')::timestamptz)
    ON CONFLICT (committee_id, user_id, interest) DO UPDATE
      SET deputy_user_id = EXCLUDED.deputy_user_id, voting = EXCLUDED.voting, veto = EXCLUDED.veto,
          conflict_declared = EXCLUDED.conflict_declared, valid_from = EXCLUDED.valid_from,
          valid_to = EXCLUDED.valid_to, status = 'active', updated_at = now();
  END LOOP;

  INSERT INTO public.plc22_events (record_id, item_code, event, actor_id, payload)
  VALUES (NULL, 'INIT-01', 'initiation_saved', actor,
          jsonb_build_object('package_id', p.id, 'code', p.code, 'status', p.status, 'version', p.version));
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, module_key, via)
  VALUES ('plc22_initiation_save', 'project_initiation_package', p.id::text, actor,
          public.plc22_initiation_json(p.id), 'deliverables', 'api');
  PERFORM public.plc22_initiation_notify(p.id, 'Project initiation package updated',
    'Package ' || p.code || ' is ' || p.status || ' with ' ||
    jsonb_array_length(coalesce(p.deficiencies, '[]'::jsonb))::text || ' deficiencies.');
  RETURN public.plc22_initiation_json(p.id);
END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_list(p_status text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('view');
BEGIN
  RETURN coalesce((SELECT jsonb_agg(public.plc22_initiation_json(x.id) ORDER BY x.updated_at DESC)
    FROM (SELECT p.id, p.updated_at FROM public.plc22_initiation_packages p
          WHERE (p_status IS NULL OR p.status = p_status)
            AND public.plc22_initiation_visible(p.id, actor)
          ORDER BY p.updated_at DESC LIMIT 200) x), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('view');
BEGIN
  IF NOT public.plc22_initiation_visible(p_id, actor) THEN
    RAISE EXCEPTION 'initiation: package outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN public.plc22_initiation_json(p_id);
END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_submit(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('edit'); p public.plc22_initiation_packages;
BEGIN
  SELECT * INTO p FROM public.plc22_initiation_packages WHERE id = p_id FOR UPDATE;
  IF p IS NULL OR NOT public.plc22_initiation_visible(p.id, actor) THEN
    RAISE EXCEPTION 'initiation: package outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p.status NOT IN ('draft','returned') THEN
    RAISE EXCEPTION 'initiation: only a draft or returned package can be submitted' USING ERRCODE = 'raise_exception'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(p.deficiencies, '[]'::jsonb)) d
             WHERE coalesce(d ->> 'severity', 'mandatory') = 'mandatory') THEN
    RAISE EXCEPTION 'initiation: mandatory deficiencies block submission' USING ERRCODE = 'raise_exception'; END IF;
  UPDATE public.plc22_initiation_packages
     SET status = 'in_review', submitted_by = actor, submitted_at = now(),
         version = version + 1, updated_at = now()
   WHERE id = p.id RETURNING * INTO p;
  INSERT INTO public.plc22_events (record_id, item_code, event, actor_id, payload)
  VALUES (NULL, 'INIT-01', 'initiation_submitted_frozen', actor,
          jsonb_build_object('package_id', p.id, 'fingerprint', p.fingerprint, 'version', p.version));
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, module_key, via)
  VALUES ('plc22_initiation_submit', 'project_initiation_package', p.id::text, actor,
          public.plc22_initiation_json(p.id), 'deliverables', 'api');
  PERFORM public.plc22_initiation_notify(p.id, 'Project initiation package submitted',
    'Package ' || p.code || ' is frozen for Sponsor/Steering Committee decision. Silence is not approval.');
  RETURN public.plc22_initiation_json(p.id);
END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_decide(
  p_id uuid, p_decision text, p_reason text, p_votes jsonb, p_quorum jsonb,
  p_links jsonb, p_follow_ups jsonb, p_idempotency text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('approve');
  p public.plc22_initiation_packages; committee public.plc22_steering_committees;
  is_sponsor boolean; is_chair boolean; new_project uuid; portfolio uuid;
BEGIN
  IF p_decision NOT IN ('approved','returned','rejected') THEN
    RAISE EXCEPTION 'initiation: bad decision' USING ERRCODE = 'raise_exception'; END IF;
  IF length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'initiation: decision reason required' USING ERRCODE = 'raise_exception'; END IF;
  SELECT * INTO p FROM public.plc22_initiation_packages WHERE id = p_id FOR UPDATE;
  IF p IS NULL OR NOT public.plc22_initiation_visible(p.id, actor) THEN
    RAISE EXCEPTION 'initiation: package outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF EXISTS (SELECT 1 FROM public.plc22_initiation_decisions d
             WHERE d.package_id = p.id AND d.idempotency_key = nullif(p_idempotency, '')) THEN
    RETURN public.plc22_initiation_json(p.id);
  END IF;
  IF p.status <> 'in_review' THEN
    RAISE EXCEPTION 'initiation: only an in-review frozen package can be decided' USING ERRCODE = 'raise_exception'; END IF;
  IF p_decision = 'approved' AND actor = p.created_by THEN
    RAISE EXCEPTION 'initiation: creator cannot approve their own package' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT EXISTS (SELECT 1 FROM public.plc22_initiation_assignments a
    WHERE a.package_id = p.id AND a.user_id = actor AND a.role_code = 'executive_sponsor'
      AND a.is_primary AND a.status = 'active'
      AND (a.valid_from IS NULL OR a.valid_from <= now())
      AND (a.valid_to IS NULL OR a.valid_to > now())) INTO is_sponsor;
  SELECT * INTO committee FROM public.plc22_steering_committees WHERE package_id = p.id;
  is_chair := committee.chair_user_id = actor;
  -- Admin/PMO permission alone never approves: Sponsor or a quorate Board decides.
  IF NOT is_sponsor AND NOT (is_chair AND coalesce(p_quorum ->> 'decision', '') = p_decision
      AND coalesce((p_quorum ->> 'quorum_met')::boolean, false)) THEN
    RAISE EXCEPTION 'initiation: primary Sponsor or quorate Steering Committee decision required'
      USING ERRCODE = 'insufficient_privilege'; END IF;

  INSERT INTO public.plc22_initiation_decisions
    (package_id, committee_id, kind, decision, reason, votes, quorum, links, follow_ups, decided_by, idempotency_key)
  VALUES (p.id, committee.id, 'initiation_package', p_decision, p_reason,
          coalesce(p_votes, '[]'::jsonb), coalesce(p_quorum, '{}'::jsonb),
          coalesce(p_links, '[]'::jsonb), coalesce(p_follow_ups, '[]'::jsonb), actor, nullif(p_idempotency, ''));

  IF p_decision = 'approved' THEN
    IF p.project_id IS NULL THEN
      IF EXISTS (SELECT 1 FROM public.projects WHERE code = p.code) THEN
        RAISE EXCEPTION 'initiation: project code already exists outside this package' USING ERRCODE = 'raise_exception'; END IF;
      INSERT INTO public.projects (code, name_en, name_ar, status, project_type, region_id, created_by)
      VALUES (p.code,
        coalesce(nullif(p.payload #>> '{identity,nameEn}', ''), p.code),
        nullif(p.payload #>> '{identity,nameAr}', ''), 'draft',
        coalesce(nullif(p.payload #>> '{identity,type}', ''), 'delivery'),
        nullif(p.payload #>> '{identity,regionId}', '')::int, actor)
      RETURNING id INTO new_project;
      portfolio := nullif(p.payload #>> '{identity,portfolioId}', '')::uuid;
      IF portfolio IS NOT NULL AND EXISTS (SELECT 1 FROM public.pmo_portfolios WHERE id = portfolio) THEN
        INSERT INTO public.pmo_portfolio_projects (portfolio_id, project_id, created_by)
        VALUES (portfolio, new_project, actor) ON CONFLICT DO NOTHING;
      END IF;
    ELSE
      new_project := p.project_id;
    END IF;
    INSERT INTO public.project_members (project_id, user_id, created_by)
    SELECT DISTINCT new_project, user_id, actor FROM (
      SELECT user_id FROM public.plc22_initiation_assignments WHERE package_id = p.id AND status = 'active'
      UNION SELECT m.user_id FROM public.plc22_steering_members m WHERE m.committee_id = committee.id AND m.status = 'active'
    ) s ON CONFLICT (project_id, user_id) DO NOTHING;
    UPDATE public.plc22_steering_committees
       SET project_id = new_project, status = 'formed', formed_at = coalesce(formed_at, now()), updated_at = now()
     WHERE id = committee.id;
    UPDATE public.plc22_initiation_packages
       SET status = 'approved_inactive', project_id = new_project,
           approved_by = actor, approved_at = now(), version = version + 1, updated_at = now()
     WHERE id = p.id RETURNING * INTO p;
  ELSE
    UPDATE public.plc22_initiation_packages
       SET status = CASE WHEN p_decision = 'returned' THEN 'returned' ELSE 'cancelled' END,
           version = version + 1, updated_at = now()
     WHERE id = p.id RETURNING * INTO p;
  END IF;
  INSERT INTO public.plc22_events (record_id, item_code, event, actor_id, payload)
  VALUES (NULL, 'INIT-08', 'initiation_decided:' || p_decision, actor,
          jsonb_build_object('package_id', p.id, 'project_id', p.project_id, 'reason', p_reason));
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, reason, module_key, via)
  VALUES ('plc22_initiation_decide', 'project_initiation_package', p.id::text, actor,
          public.plc22_initiation_json(p.id), p_reason, 'deliverables', 'api');
  PERFORM public.plc22_initiation_notify(p.id, 'Project initiation decision: ' || p_decision,
    'Package ' || p.code || ': ' || p_reason || ' Approval is separate from activation.');
  RETURN public.plc22_initiation_json(p.id);
END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_activate(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('approve'); p public.plc22_initiation_packages;
  allowed boolean;
BEGIN
  SELECT * INTO p FROM public.plc22_initiation_packages WHERE id = p_id FOR UPDATE;
  IF p IS NULL OR NOT public.plc22_initiation_visible(p.id, actor) THEN
    RAISE EXCEPTION 'initiation: package outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p.status <> 'approved_inactive' OR p.project_id IS NULL THEN
    RAISE EXCEPTION 'initiation: approval does not activate; approved-inactive package required' USING ERRCODE = 'raise_exception'; END IF;
  SELECT public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")
    OR EXISTS (SELECT 1 FROM public.plc22_initiation_assignments a
      WHERE a.package_id = p.id AND a.user_id = actor AND a.status = 'active'
        AND a.role_code IN ('executive_sponsor','pmo')) INTO allowed;
  IF NOT allowed THEN
    RAISE EXCEPTION 'initiation: Sponsor, PMO or Admin activates after approval' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.projects SET status = 'active', is_active = true, updated_at = now() WHERE id = p.project_id;
  UPDATE public.plc22_steering_committees SET status = 'active', updated_at = now()
   WHERE package_id = p.id AND status = 'formed';
  UPDATE public.plc22_initiation_packages
     SET status = 'active', activated_by = actor, activated_at = now(),
         version = version + 1, updated_at = now()
   WHERE id = p.id RETURNING * INTO p;
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, reason, module_key, via)
  VALUES ('plc22_initiation_activate', 'project_initiation_package', p.id::text, actor,
          public.plc22_initiation_json(p.id), p_reason, 'deliverables', 'api');
  PERFORM public.plc22_initiation_notify(p.id, 'Project activated',
    'Package ' || p.code || ' is active. ' || coalesce(p_reason, ''));
  RETURN public.plc22_initiation_json(p.id);
END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_steering_decide(
  p_id uuid, p_kind text, p_decision text, p_reason text, p_votes jsonb, p_quorum jsonb,
  p_links jsonb, p_follow_ups jsonb, p_idempotency text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('approve');
  p public.plc22_initiation_packages; committee public.plc22_steering_committees;
BEGIN
  SELECT * INTO p FROM public.plc22_initiation_packages WHERE id = p_id FOR UPDATE;
  SELECT * INTO committee FROM public.plc22_steering_committees WHERE package_id = p_id;
  IF p IS NULL OR committee IS NULL OR NOT public.plc22_initiation_visible(p.id, actor) THEN
    RAISE EXCEPTION 'initiation: committee outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF committee.status NOT IN ('formed','active') THEN
    RAISE EXCEPTION 'initiation: Steering Committee is not formed' USING ERRCODE = 'raise_exception'; END IF;
  IF committee.chair_user_id <> actor AND NOT EXISTS (
      SELECT 1 FROM public.plc22_initiation_assignments a WHERE a.package_id = p.id
        AND a.user_id = actor AND a.role_code = 'executive_sponsor' AND a.is_primary AND a.status = 'active') THEN
    RAISE EXCEPTION 'initiation: chair or primary Sponsor records the Board decision' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF coalesce(p_quorum ->> 'decision', '') <> p_decision
     OR NOT coalesce((p_quorum ->> 'quorum_met')::boolean, false) THEN
    RAISE EXCEPTION 'initiation: quorate Board decision required; silence is not approval' USING ERRCODE = 'raise_exception'; END IF;
  INSERT INTO public.plc22_initiation_decisions
    (package_id, committee_id, kind, decision, reason, votes, quorum, links, follow_ups, decided_by, idempotency_key)
  VALUES (p.id, committee.id, coalesce(nullif(p_kind, ''), 'steering'), p_decision, p_reason,
          coalesce(p_votes, '[]'::jsonb), coalesce(p_quorum, '{}'::jsonb),
          coalesce(p_links, '[]'::jsonb), coalesce(p_follow_ups, '[]'::jsonb), actor, nullif(p_idempotency, ''))
  ON CONFLICT (package_id, idempotency_key) DO NOTHING;
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, reason, module_key, via)
  VALUES ('plc22_steering_decide', 'steering_committee', committee.id::text, actor,
          public.plc22_initiation_json(p.id), p_reason, 'deliverables', 'api');
  PERFORM public.plc22_initiation_notify(p.id, 'Steering Committee decision: ' || p_decision,
    coalesce(p_kind, 'steering') || ': ' || p_reason);
  RETURN public.plc22_initiation_json(p.id);
END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_ai_draft_save(
  p_id uuid, p_changes jsonb, p_diff jsonb, p_base_version int, p_idempotency text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('edit'); p public.plc22_initiation_packages; d public.plc22_initiation_ai_drafts;
BEGIN
  SELECT * INTO p FROM public.plc22_initiation_packages WHERE id = p_id FOR UPDATE;
  IF p IS NULL OR NOT public.plc22_initiation_visible(p.id, actor) THEN
    RAISE EXCEPTION 'initiation: package outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p.status NOT IN ('draft','returned') THEN
    RAISE EXCEPTION 'initiation: AI Draft applies only to a draft package' USING ERRCODE = 'raise_exception'; END IF;
  IF p.version <> p_base_version THEN
    RAISE EXCEPTION 'initiation: AI Draft base version conflict' USING ERRCODE = 'raise_exception'; END IF;
  INSERT INTO public.plc22_initiation_ai_drafts
    (package_id, actor_id, changes, diff, base_version, idempotency_key)
  VALUES (p.id, actor, coalesce(p_changes, '[]'::jsonb), coalesce(p_diff, '[]'::jsonb),
          p_base_version, nullif(p_idempotency, ''))
  ON CONFLICT (package_id, actor_id, idempotency_key) DO UPDATE SET updated_at = now()
  RETURNING * INTO d;
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, module_key, via)
  VALUES ('plc22_initiation_ai_draft', 'project_initiation_package', p.id::text, actor,
          to_jsonb(d), 'deliverables', 'api');
  RETURN to_jsonb(d) || jsonb_build_object('draft_only', true, 'can_approve', false,
    'can_send', false, 'can_activate', false, 'can_change_evidence', false);
END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_ai_draft_apply(
  p_draft uuid, p_payload jsonb, p_deficiencies jsonb, p_fingerprint text, p_action text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('edit');
  d public.plc22_initiation_ai_drafts; p public.plc22_initiation_packages;
BEGIN
  SELECT * INTO d FROM public.plc22_initiation_ai_drafts WHERE id = p_draft FOR UPDATE;
  IF d IS NULL THEN RAISE EXCEPTION 'initiation: AI Draft not found' USING ERRCODE = 'raise_exception'; END IF;
  SELECT * INTO p FROM public.plc22_initiation_packages WHERE id = d.package_id FOR UPDATE;
  IF NOT public.plc22_initiation_visible(p.id, actor) THEN
    RAISE EXCEPTION 'initiation: package outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_action = 'reject' THEN
    UPDATE public.plc22_initiation_ai_drafts SET status = 'rejected', reviewed_by = actor,
      reviewed_at = now(), updated_at = now() WHERE id = d.id;
    RETURN public.plc22_initiation_json(p.id);
  END IF;
  IF p_action = 'undo' THEN
    IF d.status <> 'applied_to_draft' OR d.undo_payload IS NULL OR p.status NOT IN ('draft','returned') THEN
      RAISE EXCEPTION 'initiation: AI Draft cannot be undone now' USING ERRCODE = 'raise_exception'; END IF;
    PERFORM public.plc22_initiation_save(p.id, d.undo_payload -> 'payload',
      d.undo_payload -> 'deficiencies', d.undo_payload ->> 'fingerprint', NULL);
    UPDATE public.plc22_initiation_ai_drafts SET status = 'undone', reviewed_by = actor,
      reviewed_at = now(), updated_at = now() WHERE id = d.id;
    RETURN public.plc22_initiation_json(p.id);
  END IF;
  IF p_action <> 'apply' THEN RAISE EXCEPTION 'initiation: bad AI Draft action' USING ERRCODE = 'raise_exception'; END IF;
  IF actor = d.actor_id AND NOT public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction") THEN
    RAISE EXCEPTION 'initiation: AI Draft maker cannot review-approve their own draft' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF d.status <> 'draft' OR p.status NOT IN ('draft','returned') OR p.version <> d.base_version THEN
    RAISE EXCEPTION 'initiation: AI Draft is stale or package is frozen' USING ERRCODE = 'raise_exception'; END IF;
  -- Review/approve here approves only applying a Draft to a draft package.
  UPDATE public.plc22_initiation_ai_drafts
     SET status = 'applied_to_draft',
         undo_payload = jsonb_build_object('payload', p.payload,
           'deficiencies', p.deficiencies, 'fingerprint', p.fingerprint),
         reviewed_by = actor,
         reviewed_at = now(), applied_by = actor, applied_at = now(), updated_at = now()
   WHERE id = d.id;
  PERFORM public.plc22_initiation_save(p.id, p_payload, p_deficiencies, p_fingerprint, NULL);
  RETURN public.plc22_initiation_json(p.id);
END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_dashboard() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('view');
BEGIN
  RETURN jsonb_build_object(
    'packages', coalesce((SELECT jsonb_agg(public.plc22_initiation_json(p.id) ORDER BY p.updated_at DESC)
      FROM public.plc22_initiation_packages p
      WHERE public.plc22_initiation_visible(p.id, actor)), '[]'::jsonb),
    'counts', coalesce((SELECT jsonb_object_agg(status, n) FROM (
      SELECT p.status, count(*)::int AS n FROM public.plc22_initiation_packages p
      WHERE public.plc22_initiation_visible(p.id, actor) GROUP BY p.status) s), '{}'::jsonb),
    'steering_formed', (SELECT count(*)::int FROM public.plc22_steering_committees c
      WHERE c.status IN ('formed','active') AND public.plc22_initiation_visible(c.package_id, actor)),
    'decisions_due', (SELECT count(*)::int FROM public.plc22_initiation_packages p
      WHERE p.status = 'in_review' AND public.plc22_initiation_visible(p.id, actor)));
END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_dissolve(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('approve'); p public.plc22_initiation_packages;
BEGIN
  SELECT * INTO p FROM public.plc22_initiation_packages WHERE id = p_id FOR UPDATE;
  IF p IS NULL OR NOT public.plc22_initiation_visible(p.id, actor) THEN
    RAISE EXCEPTION 'initiation: package outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p.status NOT IN ('closed','benefits','cancelled') THEN
    RAISE EXCEPTION 'initiation: committee dissolves at closure; history is retained' USING ERRCODE = 'raise_exception'; END IF;
  UPDATE public.plc22_steering_committees
     SET status = 'dissolved', dissolved_at = now(), updated_at = now() WHERE package_id = p.id;
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, reason, module_key, via)
  VALUES ('plc22_steering_dissolve', 'project_initiation_package', p.id::text, actor,
          public.plc22_initiation_json(p.id), p_reason, 'deliverables', 'api');
  PERFORM public.plc22_initiation_notify(p.id, 'Steering Committee dissolved',
    'Package ' || p.code || ' committee dissolved at closure; history retained.');
  RETURN public.plc22_initiation_json(p.id);
END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r record; escalated int := 0;
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'initiation: actor or signed job required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('sham.plc22_initiation')) THEN
    RETURN jsonb_build_object('escalated', 0, 'locked', true); END IF;
  FOR r IN SELECT * FROM public.plc22_initiation_packages
           WHERE status = 'in_review' AND submitted_at < now() - interval '10 days'
             AND NOT EXISTS (SELECT 1 FROM public.plc22_events e
               WHERE e.item_code = 'INIT-01' AND e.event = 'initiation_review_escalated'
                 AND e.payload ->> 'package_id' = plc22_initiation_packages.id::text
                 AND e.created_at > now() - interval '24 hours')
           ORDER BY submitted_at LIMIT 200 FOR UPDATE SKIP LOCKED LOOP
    INSERT INTO public.plc22_events (record_id, item_code, event, payload)
    VALUES (NULL, 'INIT-01', 'initiation_review_escalated',
            jsonb_build_object('package_id', r.id, 'submitted_at', r.submitted_at));
    PERFORM public.plc22_initiation_notify(r.id, 'Initiation decision overdue',
      'Package ' || r.code || ' awaits Sponsor/Steering Committee decision. Silence is not approval.');
    escalated := escalated + 1;
  END LOOP;
  RETURN jsonb_build_object('escalated', escalated, 'outbox', public.plc22_outbox_dispatch(100));
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.plc22_initiation_actor(text)','public.plc22_initiation_visible(uuid,uuid)',
    'public.plc22_initiation_json(uuid)','public.plc22_initiation_notify(uuid,text,text)',
    'public.plc22_initiation_users(text)',
    'public.plc22_initiation_save(uuid,jsonb,jsonb,text,text)',
    'public.plc22_initiation_list(text)','public.plc22_initiation_get(uuid)',
    'public.plc22_initiation_submit(uuid)',
    'public.plc22_initiation_decide(uuid,text,text,jsonb,jsonb,jsonb,jsonb,text)',
    'public.plc22_initiation_activate(uuid,text)',
    'public.plc22_initiation_steering_decide(uuid,text,text,text,jsonb,jsonb,jsonb,jsonb,text)',
    'public.plc22_initiation_ai_draft_save(uuid,jsonb,jsonb,integer,text)',
    'public.plc22_initiation_ai_draft_apply(uuid,jsonb,jsonb,text,text)',
    'public.plc22_initiation_dashboard()','public.plc22_initiation_dissolve(uuid,text)',
    'public.plc22_initiation_tick()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
