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
  secretary_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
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
  delegation jsonb NOT NULL DEFAULT '{}'::jsonb,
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

CREATE TABLE IF NOT EXISTS public.plc22_steering_meetings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  committee_id uuid NOT NULL REFERENCES public.plc22_steering_committees(id) ON DELETE CASCADE,
  package_id uuid NOT NULL REFERENCES public.plc22_initiation_packages(id) ON DELETE CASCADE,
  title text NOT NULL,
  scheduled_at timestamptz NOT NULL,
  agenda jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','held','cancelled')),
  minutes text,
  minutes_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  minutes_at timestamptz,
  pack jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  idempotency_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (package_id, idempotency_key)
);
CREATE TABLE IF NOT EXISTS public.plc22_steering_attendance (
  meeting_id uuid NOT NULL REFERENCES public.plc22_steering_meetings(id) ON DELETE CASCADE,
  seat_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  present boolean NOT NULL DEFAULT false,
  conflict_declared boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (meeting_id, seat_user_id)
);
-- Live votes: each row is cast by its authenticated voter (or the named
-- deputy inside a limited delegation). Nobody records votes for others.
CREATE TABLE IF NOT EXISTS public.plc22_steering_votes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  committee_id uuid NOT NULL REFERENCES public.plc22_steering_committees(id) ON DELETE CASCADE,
  package_id uuid NOT NULL REFERENCES public.plc22_initiation_packages(id) ON DELETE CASCADE,
  kind text NOT NULL,
  subject_ref text NOT NULL,
  voter_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  on_behalf_of uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  vote text NOT NULL CHECK (vote IN ('approve','reject','abstain','veto','recused')),
  reason text,
  meeting_id uuid REFERENCES public.plc22_steering_meetings(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (committee_id, kind, subject_ref, on_behalf_of)
);
CREATE TABLE IF NOT EXISTS public.plc22_initiation_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id uuid NOT NULL REFERENCES public.plc22_initiation_packages(id) ON DELETE CASCADE,
  committee_id uuid REFERENCES public.plc22_steering_committees(id) ON DELETE SET NULL,
  kind text NOT NULL,
  subject_ref text,
  meeting_id uuid REFERENCES public.plc22_steering_meetings(id) ON DELETE SET NULL,
  gate_decision_id uuid REFERENCES public.pmo_stage_gate_decisions(id) ON DELETE RESTRICT,
  quorum_policy_id uuid REFERENCES public.approval_quorum_policies(id) ON DELETE RESTRICT,
  pack jsonb NOT NULL DEFAULT '{}'::jsonb,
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
    'plc22_steering_committees','plc22_steering_members',
    'plc22_steering_meetings','plc22_steering_attendance','plc22_steering_votes',
    'plc22_initiation_decisions','plc22_initiation_ai_drafts'] LOOP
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
    def := replace(def, '''alert_rule_fires''', '''alert_rule_fires'', ''plc22_initiation_packages'', ''plc22_initiation_assignments'', ''plc22_steering_committees'', ''plc22_steering_members'', ''plc22_steering_meetings'', ''plc22_steering_attendance'', ''plc22_steering_votes'', ''plc22_initiation_decisions'', ''plc22_initiation_ai_drafts''');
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
    'meetings', coalesce((SELECT jsonb_agg(to_jsonb(mt) || jsonb_build_object('attendance',
        coalesce((SELECT jsonb_agg(to_jsonb(at) ORDER BY at.seat_user_id)
          FROM public.plc22_steering_attendance at WHERE at.meeting_id = mt.id), '[]'::jsonb),
        'minutes_is_decision', false) ORDER BY mt.scheduled_at DESC)
      FROM public.plc22_steering_meetings mt WHERE mt.package_id = p.id), '[]'::jsonb),
    'votes', coalesce((SELECT jsonb_agg(to_jsonb(v) ORDER BY v.created_at DESC)
      FROM public.plc22_steering_votes v WHERE v.package_id = p.id), '[]'::jsonb),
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
      UNION SELECT (p_payload #>> '{steering,secretaryUserId}')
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
    (package_id, project_id, chair_user_id, secretary_user_id, quorum_percent, majority_rule, meeting_cadence, authority)
  VALUES (p.id, p.project_id, nullif(p_payload #>> '{steering,chairUserId}', '')::uuid,
    nullif(p_payload #>> '{steering,secretaryUserId}', '')::uuid,
    greatest(1, least(100, coalesce((p_payload #>> '{steering,quorumPercent}')::int, 50))),
    coalesce(nullif(p_payload #>> '{steering,majorityRule}', ''), 'simple_majority_of_eligible_votes'),
    coalesce(nullif(p_payload #>> '{steering,meetingCadence}', ''), 'monthly_and_exception'),
    coalesce(p_payload #> '{steering,authorityLimits}', '{}'::jsonb))
  ON CONFLICT (package_id) DO UPDATE
    SET chair_user_id = EXCLUDED.chair_user_id, secretary_user_id = EXCLUDED.secretary_user_id,
        quorum_percent = EXCLUDED.quorum_percent,
        majority_rule = EXCLUDED.majority_rule, meeting_cadence = EXCLUDED.meeting_cadence,
        authority = EXCLUDED.authority, updated_at = now()
  RETURNING id INTO committee_id;
  DELETE FROM public.plc22_steering_members WHERE committee_id = committee_id;
  FOR m IN SELECT * FROM jsonb_array_elements(coalesce(p_payload #> '{steering,members}', '[]'::jsonb)) LOOP
    IF coalesce(m ->> 'userId', '') = '' OR coalesce(m ->> 'interest', '') = '' THEN CONTINUE; END IF;
    INSERT INTO public.plc22_steering_members
      (committee_id, user_id, interest, deputy_user_id, voting, veto, delegation, conflict_declared, valid_from, valid_to)
    VALUES (committee_id, (m ->> 'userId')::uuid, m ->> 'interest',
      nullif(m ->> 'deputyUserId', '')::uuid,
      coalesce((m ->> 'voting')::boolean, true), coalesce((m ->> 'veto')::boolean, false),
      coalesce(m -> 'delegation', '{}'::jsonb),
      coalesce((m ->> 'conflictDeclared')::boolean, false),
      nullif(m ->> 'validFrom', '')::timestamptz, nullif(m ->> 'validTo', '')::timestamptz)
    ON CONFLICT (committee_id, user_id, interest) DO UPDATE
      SET deputy_user_id = EXCLUDED.deputy_user_id, voting = EXCLUDED.voting, veto = EXCLUDED.veto,
          delegation = EXCLUDED.delegation,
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


-- Live quorum over live vote rows and live members. Conflicted/recused seats
-- leave the base; abstain counts toward presence, never toward approval;
-- silence is never approval. This reads the committee's own cast votes; the
-- gate/quorum engines are read live in the decision door below.
CREATE OR REPLACE FUNCTION public.plc22_steering_quorum(
  p_committee uuid, p_kind text, p_subject_ref text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE c public.plc22_steering_committees; base int; needed int;
  approve int; reject int; abstain int; vetoed boolean; counted int; votes jsonb;
BEGIN
  SELECT * INTO c FROM public.plc22_steering_committees WHERE id = p_committee;
  IF c IS NULL THEN RETURN jsonb_build_object('decision','no_committee','quorum_met',false); END IF;
  SELECT count(*) INTO base FROM public.plc22_steering_members m
   WHERE m.committee_id = c.id AND m.status = 'active' AND m.voting
     AND NOT m.conflict_declared
     AND (m.valid_from IS NULL OR m.valid_from <= now())
     AND (m.valid_to IS NULL OR m.valid_to > now())
     AND NOT EXISTS (SELECT 1 FROM public.plc22_steering_votes v
       WHERE v.committee_id = c.id AND v.kind = p_kind AND v.subject_ref = p_subject_ref
         AND v.on_behalf_of = m.user_id AND v.vote = 'recused');
  needed := greatest(1, ceil(base * c.quorum_percent / 100.0)::int);
  SELECT count(*) FILTER (WHERE v.vote = 'approve'),
         count(*) FILTER (WHERE v.vote = 'reject'),
         count(*) FILTER (WHERE v.vote = 'abstain'),
         count(*) FILTER (WHERE v.vote IN ('approve','reject','abstain','veto')),
         coalesce(bool_or(v.vote = 'veto' AND m.veto), false),
         coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.created_at), '[]'::jsonb)
    INTO approve, reject, abstain, counted, vetoed, votes
    FROM public.plc22_steering_votes v
    JOIN public.plc22_steering_members m
      ON m.committee_id = v.committee_id AND m.user_id = v.on_behalf_of
     AND m.status = 'active' AND m.voting AND NOT m.conflict_declared
     AND (m.valid_from IS NULL OR m.valid_from <= now())
     AND (m.valid_to IS NULL OR m.valid_to > now())
   WHERE v.committee_id = c.id AND v.kind = p_kind AND v.subject_ref = p_subject_ref
     AND v.vote <> 'recused';
  RETURN jsonb_build_object(
    'decision', CASE WHEN counted < needed THEN 'no_quorum'
                     WHEN vetoed THEN 'vetoed'
                     WHEN approve > reject THEN 'approved'
                     WHEN reject > approve THEN 'rejected'
                     ELSE 'tied_no_decision' END,
    'quorum_met', counted >= needed, 'quorum_needed', needed, 'quorum_base', base,
    'quorum_percent', c.quorum_percent, 'approve', approve, 'reject', reject,
    'abstain', abstain, 'vetoed', vetoed, 'counted', counted, 'votes', votes,
    'live_votes', true, 'silence_is_approval', false);
END $$;

-- One live vote by its own authenticated voter. A deputy votes only as the
-- named deputy inside a limited delegation (kinds and/or expiry). The chair,
-- PMO, Admin and AI cast nobody else's vote.
CREATE OR REPLACE FUNCTION public.plc22_steering_vote(
  p_package uuid, p_kind text, p_subject_ref text, p_on_behalf uuid,
  p_vote text, p_reason text, p_meeting uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('view');
  p public.plc22_initiation_packages; c public.plc22_steering_committees;
  m public.plc22_steering_members; seat uuid := coalesce(p_on_behalf, actor);
BEGIN
  IF p_kind NOT IN ('initiation_package','business_case','charter','stage_gate',
                    'exception','closure','benefits','steering') THEN
    RAISE EXCEPTION 'initiation: bad steering decision kind' USING ERRCODE = 'raise_exception'; END IF;
  IF nullif(btrim(coalesce(p_subject_ref, '')), '') IS NULL THEN
    RAISE EXCEPTION 'initiation: decision subject reference required' USING ERRCODE = 'raise_exception'; END IF;
  IF p_vote NOT IN ('approve','reject','abstain','veto','recused') THEN
    RAISE EXCEPTION 'initiation: bad vote' USING ERRCODE = 'raise_exception'; END IF;
  SELECT * INTO p FROM public.plc22_initiation_packages WHERE id = p_package;
  SELECT * INTO c FROM public.plc22_steering_committees WHERE package_id = p_package;
  IF p IS NULL OR c IS NULL OR NOT public.plc22_initiation_visible(p.id, actor) THEN
    RAISE EXCEPTION 'initiation: committee outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_kind = 'initiation_package' THEN
    IF c.status NOT IN ('forming','formed','active') THEN
      RAISE EXCEPTION 'initiation: Steering Committee is not formed' USING ERRCODE = 'raise_exception'; END IF;
  ELSIF c.status NOT IN ('formed','active') THEN
    RAISE EXCEPTION 'initiation: Steering Committee is not formed' USING ERRCODE = 'raise_exception'; END IF;
  SELECT * INTO m FROM public.plc22_steering_members
   WHERE committee_id = c.id AND user_id = seat AND status = 'active' AND voting
     AND (valid_from IS NULL OR valid_from <= now())
     AND (valid_to IS NULL OR valid_to > now());
  IF m IS NULL THEN
    RAISE EXCEPTION 'initiation: seat is not a live voting committee member' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF actor <> seat THEN
    IF m.deputy_user_id IS DISTINCT FROM actor THEN
      RAISE EXCEPTION 'initiation: only the member or their named deputy casts this vote'
        USING ERRCODE = 'insufficient_privilege'; END IF;
    IF coalesce(m.delegation, '{}'::jsonb) = '{}'::jsonb THEN
      RAISE EXCEPTION 'initiation: deputy delegation must be limited (kinds and/or expiry)'
        USING ERRCODE = 'insufficient_privilege'; END IF;
    IF jsonb_typeof(m.delegation -> 'kinds') = 'array'
       AND jsonb_array_length(m.delegation -> 'kinds') > 0
       AND NOT (m.delegation -> 'kinds' @> to_jsonb(p_kind)) THEN
      RAISE EXCEPTION 'initiation: delegation does not cover this decision kind'
        USING ERRCODE = 'insufficient_privilege'; END IF;
    IF nullif(m.delegation ->> 'validTo', '') IS NOT NULL
       AND (m.delegation ->> 'validTo')::timestamptz <= now() THEN
      RAISE EXCEPTION 'initiation: delegation has expired' USING ERRCODE = 'insufficient_privilege'; END IF;
  END IF;
  IF m.conflict_declared AND p_vote <> 'recused' THEN
    RAISE EXCEPTION 'initiation: conflicted member is recused from this decision'
      USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_vote = 'veto' AND NOT m.veto THEN
    RAISE EXCEPTION 'initiation: this seat holds no veto' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_meeting IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.plc22_steering_meetings mt
      WHERE mt.id = p_meeting AND mt.committee_id = c.id) THEN
    RAISE EXCEPTION 'initiation: meeting does not belong to this committee' USING ERRCODE = 'raise_exception'; END IF;
  INSERT INTO public.plc22_steering_votes
    (committee_id, package_id, kind, subject_ref, voter_id, on_behalf_of, vote, reason, meeting_id)
  VALUES (c.id, p.id, p_kind, btrim(p_subject_ref), actor, seat, p_vote,
          nullif(btrim(coalesce(p_reason, '')), ''), p_meeting)
  ON CONFLICT (committee_id, kind, subject_ref, on_behalf_of) DO NOTHING;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'initiation: this seat has already voted on this subject' USING ERRCODE = 'raise_exception'; END IF;
  INSERT INTO public.plc22_events (record_id, item_code, event, actor_id, payload)
  VALUES (NULL, 'INIT-08', 'steering_vote_cast', actor,
          jsonb_build_object('package_id', p.id, 'kind', p_kind, 'subject_ref', p_subject_ref,
                             'seat', seat, 'vote', p_vote));
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, reason, module_key, via)
  VALUES ('plc22_steering_vote', 'steering_committee', c.id::text, actor,
          jsonb_build_object('kind', p_kind, 'subject_ref', p_subject_ref, 'seat', seat, 'vote', p_vote),
          p_reason, 'deliverables', 'api');
  RETURN public.plc22_steering_quorum(c.id, p_kind, btrim(p_subject_ref));
END $$;

-- Meetings: agenda, attendance and minutes. Minutes are a record, never a
-- decision; saving minutes inserts no decision and approves nothing.
CREATE OR REPLACE FUNCTION public.plc22_steering_meeting_save(p_package uuid, p_meeting jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('edit');
  p public.plc22_initiation_packages; c public.plc22_steering_committees;
  mt public.plc22_steering_meetings; a jsonb; allowed boolean;
BEGIN
  SELECT * INTO p FROM public.plc22_initiation_packages WHERE id = p_package;
  SELECT * INTO c FROM public.plc22_steering_committees WHERE package_id = p_package;
  IF p IS NULL OR c IS NULL OR NOT public.plc22_initiation_visible(p.id, actor) THEN
    RAISE EXCEPTION 'initiation: committee outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT c.chair_user_id = actor OR c.secretary_user_id = actor
    OR EXISTS (SELECT 1 FROM public.plc22_initiation_assignments x
      WHERE x.package_id = p.id AND x.user_id = actor AND x.status = 'active'
        AND x.role_code IN ('executive_sponsor','steering_secretary','pmo')) INTO allowed;
  IF NOT allowed THEN
    RAISE EXCEPTION 'initiation: chair, secretary, Sponsor or PMO manages committee meetings'
      USING ERRCODE = 'insufficient_privilege'; END IF;
  IF nullif(btrim(coalesce(p_meeting ->> 'title', '')), '') IS NULL
     OR nullif(p_meeting ->> 'scheduledAt', '') IS NULL THEN
    RAISE EXCEPTION 'initiation: meeting title and scheduled time required' USING ERRCODE = 'raise_exception'; END IF;
  IF coalesce(p_meeting ->> 'status', 'scheduled') NOT IN ('scheduled','held','cancelled') THEN
    RAISE EXCEPTION 'initiation: bad meeting status' USING ERRCODE = 'raise_exception'; END IF;
  IF coalesce(p_meeting ->> 'status', 'scheduled') = 'scheduled'
     AND jsonb_array_length(coalesce(p_meeting -> 'agenda', '[]'::jsonb)) = 0 THEN
    RAISE EXCEPTION 'initiation: meeting agenda required' USING ERRCODE = 'raise_exception'; END IF;
  IF coalesce(p_meeting ->> 'status', 'scheduled') = 'held'
     AND jsonb_array_length(coalesce(p_meeting -> 'attendance', '[]'::jsonb)) = 0 THEN
    RAISE EXCEPTION 'initiation: held meeting needs attendance' USING ERRCODE = 'raise_exception'; END IF;
  IF nullif(p_meeting ->> 'id', '') IS NOT NULL THEN
    SELECT * INTO mt FROM public.plc22_steering_meetings
     WHERE id = (p_meeting ->> 'id')::uuid AND committee_id = c.id FOR UPDATE;
    IF mt IS NULL THEN RAISE EXCEPTION 'initiation: meeting not found' USING ERRCODE = 'raise_exception'; END IF;
    UPDATE public.plc22_steering_meetings SET
      title = btrim(p_meeting ->> 'title'),
      scheduled_at = (p_meeting ->> 'scheduledAt')::timestamptz,
      agenda = coalesce(p_meeting -> 'agenda', agenda),
      status = coalesce(nullif(p_meeting ->> 'status', ''), status),
      minutes = coalesce(nullif(p_meeting ->> 'minutes', ''), minutes),
      minutes_by = CASE WHEN nullif(p_meeting ->> 'minutes', '') IS NOT NULL THEN actor ELSE minutes_by END,
      minutes_at = CASE WHEN nullif(p_meeting ->> 'minutes', '') IS NOT NULL THEN now() ELSE minutes_at END,
      pack = coalesce(p_meeting -> 'pack', pack), updated_at = now()
     WHERE id = mt.id RETURNING * INTO mt;
  ELSE
    INSERT INTO public.plc22_steering_meetings
      (committee_id, package_id, title, scheduled_at, agenda, status, minutes,
       minutes_by, minutes_at, pack, created_by, idempotency_key)
    VALUES (c.id, p.id, btrim(p_meeting ->> 'title'), (p_meeting ->> 'scheduledAt')::timestamptz,
      coalesce(p_meeting -> 'agenda', '[]'::jsonb),
      coalesce(nullif(p_meeting ->> 'status', ''), 'scheduled'),
      nullif(p_meeting ->> 'minutes', ''),
      CASE WHEN nullif(p_meeting ->> 'minutes', '') IS NOT NULL THEN actor END,
      CASE WHEN nullif(p_meeting ->> 'minutes', '') IS NOT NULL THEN now() END,
      coalesce(p_meeting -> 'pack', '{}'::jsonb), actor,
      nullif(p_meeting ->> 'idempotencyKey', ''))
    ON CONFLICT (package_id, idempotency_key) DO UPDATE SET updated_at = now()
    RETURNING * INTO mt;
  END IF;
  IF jsonb_typeof(p_meeting -> 'attendance') = 'array' THEN
    DELETE FROM public.plc22_steering_attendance WHERE meeting_id = mt.id;
    FOR a IN SELECT * FROM jsonb_array_elements(p_meeting -> 'attendance') LOOP
      IF coalesce(a ->> 'seatUserId', '') = '' THEN CONTINUE; END IF;
      INSERT INTO public.plc22_steering_attendance
        (meeting_id, seat_user_id, user_id, present, conflict_declared)
      VALUES (mt.id, (a ->> 'seatUserId')::uuid,
        coalesce(nullif(a ->> 'userId', '')::uuid, (a ->> 'seatUserId')::uuid),
        coalesce((a ->> 'present')::boolean, false),
        coalesce((a ->> 'conflictDeclared')::boolean, false))
      ON CONFLICT (meeting_id, seat_user_id) DO UPDATE
        SET user_id = EXCLUDED.user_id, present = EXCLUDED.present,
            conflict_declared = EXCLUDED.conflict_declared;
    END LOOP;
  END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, module_key, via)
  VALUES ('plc22_steering_meeting_save', 'steering_committee', c.id::text, actor,
          to_jsonb(mt) || jsonb_build_object('minutes_is_decision', false), 'deliverables', 'api');
  PERFORM public.plc22_initiation_notify(p.id, 'Steering Committee meeting ' || mt.status,
    mt.title || ' at ' || mt.scheduled_at::text || '. Minutes are a record, not a decision.');
  RETURN to_jsonb(mt) || jsonb_build_object('minutes_is_decision', false, 'attendance',
    coalesce((SELECT jsonb_agg(to_jsonb(at) ORDER BY at.seat_user_id)
      FROM public.plc22_steering_attendance at WHERE at.meeting_id = mt.id), '[]'::jsonb));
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
  p_id uuid, p_decision text, p_reason text,
  p_links jsonb, p_follow_ups jsonb, p_idempotency text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('approve');
  p public.plc22_initiation_packages; committee public.plc22_steering_committees;
  is_sponsor boolean; is_chair boolean; new_project uuid; portfolio uuid; quorum jsonb;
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
  -- Live votes only, cast by each voter on the frozen fingerprint subject.
  quorum := CASE WHEN committee.id IS NULL THEN '{}'::jsonb
    ELSE public.plc22_steering_quorum(committee.id, 'initiation_package', coalesce(p.fingerprint, p.id::text)) END;
  -- Admin/PMO permission alone never approves: Sponsor or a quorate Board decides.
  IF NOT is_sponsor AND NOT (is_chair AND p_decision IN ('approved','rejected')
      AND coalesce(quorum ->> 'decision', '') = p_decision
      AND coalesce((quorum ->> 'quorum_met')::boolean, false)) THEN
    RAISE EXCEPTION 'initiation: primary Sponsor or quorate Steering Committee decision required'
      USING ERRCODE = 'insufficient_privilege'; END IF;

  INSERT INTO public.plc22_initiation_decisions
    (package_id, committee_id, kind, subject_ref, decision, reason, votes, quorum, links, follow_ups, decided_by, idempotency_key)
  VALUES (p.id, committee.id, 'initiation_package', coalesce(p.fingerprint, p.id::text), p_decision, p_reason,
          coalesce(quorum -> 'votes', '[]'::jsonb), coalesce(quorum, '{}'::jsonb),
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
  SELECT EXISTS (SELECT 1 FROM public.plc22_initiation_assignments a
      WHERE a.package_id = p.id AND a.user_id = actor AND a.status = 'active'
        AND a.role_code IN ('executive_sponsor','pmo')) INTO allowed;
  IF NOT allowed THEN
    RAISE EXCEPTION 'initiation: Sponsor or PMO activates after approval; Admin has no activation bypass' USING ERRCODE = 'insufficient_privilege'; END IF;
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
  p_id uuid, p_kind text, p_subject_ref text, p_decision text, p_reason text,
  p_links jsonb, p_follow_ups jsonb, p_pack jsonb, p_idempotency text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('approve');
  p public.plc22_initiation_packages; committee public.plc22_steering_committees;
  quorum jsonb; mt public.plc22_steering_meetings; gate public.pmo_stage_gate_decisions;
  pol public.approval_quorum_policies; qeval jsonb; present_seats int; link_kinds text[];
BEGIN
  IF p_kind NOT IN ('business_case','charter','stage_gate','exception','closure','benefits','steering') THEN
    RAISE EXCEPTION 'initiation: bad steering decision kind' USING ERRCODE = 'raise_exception'; END IF;
  IF p_decision NOT IN ('approved','rejected','vetoed') THEN
    RAISE EXCEPTION 'initiation: bad steering decision' USING ERRCODE = 'raise_exception'; END IF;
  IF nullif(btrim(coalesce(p_subject_ref, '')), '') IS NULL
     OR length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'initiation: decision subject and reason required' USING ERRCODE = 'raise_exception'; END IF;
  SELECT * INTO p FROM public.plc22_initiation_packages WHERE id = p_id FOR UPDATE;
  SELECT * INTO committee FROM public.plc22_steering_committees WHERE package_id = p_id;
  IF p IS NULL OR committee IS NULL OR NOT public.plc22_initiation_visible(p.id, actor) THEN
    RAISE EXCEPTION 'initiation: committee outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF EXISTS (SELECT 1 FROM public.plc22_initiation_decisions d
             WHERE d.package_id = p.id AND d.idempotency_key = nullif(p_idempotency, '')) THEN
    RETURN public.plc22_initiation_json(p.id);
  END IF;
  IF committee.status NOT IN ('formed','active') THEN
    RAISE EXCEPTION 'initiation: Steering Committee is not formed' USING ERRCODE = 'raise_exception'; END IF;
  IF committee.chair_user_id <> actor AND NOT EXISTS (
      SELECT 1 FROM public.plc22_initiation_assignments a WHERE a.package_id = p.id
        AND a.user_id = actor AND a.role_code = 'executive_sponsor' AND a.is_primary AND a.status = 'active') THEN
    RAISE EXCEPTION 'initiation: chair or primary Sponsor records the Board decision' USING ERRCODE = 'insufficient_privilege'; END IF;
  -- Decision pack: frozen version/fingerprint plus evidence, Business Case
  -- and Charter links, reason and follow-ups. Minutes alone decide nothing.
  IF coalesce(p_pack ->> 'fingerprint', '') <> coalesce(p.fingerprint, '')
     OR coalesce((p_pack ->> 'version')::int, -1) <> p.version THEN
    RAISE EXCEPTION 'initiation: decision pack must pin the current package version and fingerprint'
      USING ERRCODE = 'raise_exception'; END IF;
  SELECT coalesce(array_agg(DISTINCT l ->> 'kind'), ARRAY[]::text[]) INTO link_kinds
    FROM jsonb_array_elements(coalesce(p_links, '[]'::jsonb)) l
   WHERE nullif(btrim(coalesce(l ->> 'ref', '')), '') IS NOT NULL;
  IF NOT (link_kinds @> ARRAY['evidence','business_case','charter']) THEN
    RAISE EXCEPTION 'initiation: decision pack needs evidence, business_case and charter links'
      USING ERRCODE = 'raise_exception'; END IF;
  -- Live votes, cast by each voter; the recorder cannot fabricate them.
  quorum := public.plc22_steering_quorum(committee.id, p_kind, btrim(p_subject_ref));
  IF coalesce(quorum ->> 'decision', '') <> p_decision
     OR NOT coalesce((quorum ->> 'quorum_met')::boolean, false) THEN
    RAISE EXCEPTION 'initiation: quorate Board decision required; silence is not approval' USING ERRCODE = 'raise_exception'; END IF;
  IF nullif(p_pack ->> 'meetingId', '') IS NOT NULL THEN
    SELECT * INTO mt FROM public.plc22_steering_meetings
     WHERE id = (p_pack ->> 'meetingId')::uuid AND committee_id = committee.id;
    IF mt IS NULL OR mt.status <> 'held' THEN
      RAISE EXCEPTION 'initiation: decision meeting must be a held committee meeting' USING ERRCODE = 'raise_exception'; END IF;
    SELECT count(*) INTO present_seats FROM public.plc22_steering_attendance at
      JOIN public.plc22_steering_members m ON m.committee_id = committee.id
       AND m.user_id = at.seat_user_id AND m.voting AND m.status = 'active'
     WHERE at.meeting_id = mt.id AND at.present AND NOT at.conflict_declared;
    IF present_seats < (quorum ->> 'quorum_needed')::int THEN
      RAISE EXCEPTION 'initiation: meeting attendance does not reach quorum' USING ERRCODE = 'raise_exception'; END IF;
  END IF;
  -- Stage-gate decisions are read live from the gate engine for this project.
  IF p_kind = 'stage_gate' THEN
    IF nullif(p_pack ->> 'gateDecisionId', '') IS NULL THEN
      RAISE EXCEPTION 'initiation: stage_gate decision must reference the live gate decision'
        USING ERRCODE = 'raise_exception'; END IF;
    SELECT * INTO gate FROM public.pmo_stage_gate_decisions
     WHERE id = (p_pack ->> 'gateDecisionId')::uuid;
    IF gate IS NULL OR gate.subject_kind <> 'project' OR gate.subject_id IS DISTINCT FROM p.project_id THEN
      RAISE EXCEPTION 'initiation: gate decision does not belong to this project' USING ERRCODE = 'raise_exception'; END IF;
    IF (gate.decision = 'go' AND p_decision <> 'approved')
       OR (gate.decision IN ('kill','hold','recycle') AND p_decision <> 'rejected') THEN
      RAISE EXCEPTION 'initiation: steering decision must match the live gate decision' USING ERRCODE = 'raise_exception'; END IF;
    p_pack := p_pack || jsonb_build_object('gate', public.pmo_stage_gate_decision_json(gate));
  END IF;
  -- A named quorum policy is evaluated live on the quorum engine; its voters
  -- vote there themselves and the counted committee seats must be eligible.
  IF nullif(p_pack ->> 'quorumPolicyId', '') IS NOT NULL THEN
    SELECT * INTO pol FROM public.approval_quorum_policies
     WHERE id = (p_pack ->> 'quorumPolicyId')::uuid AND is_active;
    IF pol IS NULL THEN
      RAISE EXCEPTION 'initiation: quorum policy not found or inactive' USING ERRCODE = 'raise_exception'; END IF;
    qeval := public.approval_quorum_evaluate(jsonb_build_object(
      'area', pol.area, 'register_key', pol.register_key,
      'subject_type', 'steering_committee',
      'subject_id', committee.id::text || ':' || p_kind || ':' || btrim(p_subject_ref),
      'round', coalesce((p_pack ->> 'quorumRound')::int, 1)));
    IF coalesce(qeval ->> 'state', '') <> p_decision THEN
      RAISE EXCEPTION 'initiation: live quorum policy evaluation does not match this decision'
        USING ERRCODE = 'raise_exception'; END IF;
    IF EXISTS (SELECT 1 FROM public.plc22_steering_votes v
        WHERE v.committee_id = committee.id AND v.kind = p_kind
          AND v.subject_ref = btrim(p_subject_ref) AND v.vote <> 'recused'
          AND NOT (v.on_behalf_of = ANY (pol.eligible_user_ids))) THEN
      RAISE EXCEPTION 'initiation: counted seat is not eligible under the quorum policy'
        USING ERRCODE = 'raise_exception'; END IF;
    p_pack := p_pack || jsonb_build_object('quorum_evaluation', qeval);
  END IF;
  -- Tolerance breach escalates before commitment; a passed deadline or a
  -- commitment already made is never retro-approved here.
  IF p_kind = 'exception' THEN
    IF coalesce(p_pack #>> '{tolerance,level}', '') NOT IN ('project','stage','work_package')
       OR nullif(p_pack #>> '{tolerance,forecast}', '') IS NULL
       OR nullif(p_pack #>> '{tolerance,limit}', '') IS NULL
       OR (p_pack #>> '{tolerance,forecast}')::numeric <= (p_pack #>> '{tolerance,limit}')::numeric
       OR nullif(p_pack #>> '{tolerance,commitmentAt}', '') IS NULL
       OR (p_pack #>> '{tolerance,commitmentAt}')::timestamptz <= now() THEN
      RAISE EXCEPTION 'initiation: exception needs a forecast tolerance breach escalated before commitment'
        USING ERRCODE = 'raise_exception'; END IF;
  END IF;
  INSERT INTO public.plc22_initiation_decisions
    (package_id, committee_id, kind, subject_ref, meeting_id, gate_decision_id,
     quorum_policy_id, pack, decision, reason, votes, quorum, links, follow_ups, decided_by, idempotency_key)
  VALUES (p.id, committee.id, p_kind, btrim(p_subject_ref), mt.id, gate.id, pol.id,
          coalesce(p_pack, '{}'::jsonb), p_decision, p_reason,
          coalesce(quorum -> 'votes', '[]'::jsonb), quorum,
          coalesce(p_links, '[]'::jsonb), coalesce(p_follow_ups, '[]'::jsonb), actor, nullif(p_idempotency, ''));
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
    'meetings_due', (SELECT count(*)::int FROM public.plc22_steering_meetings mt
      WHERE mt.status = 'scheduled' AND mt.scheduled_at <= now() + interval '7 days'
        AND public.plc22_initiation_visible(mt.package_id, actor)),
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
DECLARE r record; escalated int := 0; meeting_alerts int := 0;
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
  FOR r IN SELECT mt.*, p.code AS pkg_code FROM public.plc22_steering_meetings mt
           JOIN public.plc22_initiation_packages p ON p.id = mt.package_id
           WHERE ((mt.status = 'scheduled' AND mt.scheduled_at BETWEEN now() AND now() + interval '3 days')
               OR (mt.status = 'held' AND mt.minutes IS NULL AND mt.scheduled_at < now() - interval '2 days'))
             AND NOT EXISTS (SELECT 1 FROM public.plc22_events e
               WHERE e.item_code = 'INIT-08' AND e.event = 'steering_meeting_alert'
                 AND e.payload ->> 'meeting_id' = mt.id::text
                 AND e.created_at > now() - interval '24 hours')
           ORDER BY mt.scheduled_at LIMIT 200 LOOP
    INSERT INTO public.plc22_events (record_id, item_code, event, payload)
    VALUES (NULL, 'INIT-08', 'steering_meeting_alert',
            jsonb_build_object('meeting_id', r.id, 'package_id', r.package_id, 'status', r.status));
    PERFORM public.plc22_initiation_notify(r.package_id,
      CASE WHEN r.status = 'held' THEN 'Steering Committee minutes overdue'
           ELSE 'Steering Committee meeting due' END,
      r.title || ' (' || r.pkg_code || ') at ' || r.scheduled_at::text ||
      '. Minutes are a record, not a decision; silence is not approval.');
    meeting_alerts := meeting_alerts + 1;
  END LOOP;
  RETURN jsonb_build_object('escalated', escalated, 'meeting_alerts', meeting_alerts,
    'outbox', public.plc22_outbox_dispatch(100));
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.plc22_initiation_actor(text)','public.plc22_initiation_visible(uuid,uuid)',
    'public.plc22_initiation_json(uuid)','public.plc22_initiation_notify(uuid,text,text)',
    'public.plc22_initiation_users(text)',
    'public.plc22_initiation_save(uuid,jsonb,jsonb,text,text)',
    'public.plc22_initiation_list(text)','public.plc22_initiation_get(uuid)',
    'public.plc22_initiation_submit(uuid)',
    'public.plc22_steering_quorum(uuid,text,text)',
    'public.plc22_steering_vote(uuid,text,text,uuid,text,text,uuid)',
    'public.plc22_steering_meeting_save(uuid,jsonb)',
    'public.plc22_initiation_decide(uuid,text,text,jsonb,jsonb,text)',
    'public.plc22_initiation_activate(uuid,text)',
    'public.plc22_initiation_steering_decide(uuid,text,text,text,text,jsonb,jsonb,jsonb,text)',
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
