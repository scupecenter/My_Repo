-- 12708: contractors/vendors gateway, carrier 1 (identity, isolation, route lock, lifecycle).
--
-- WHY. A contractor team leader and a supplier viewer are people outside the staff who must
-- work only on the tasks/orders of their own company. Until now external_parties never log in
-- (schema comment) and the only outside account was the view-only guest (0872). This carrier
-- adds the external identity on top of what exists, with no second register and no second
-- permission engine:
--   1. The company is the existing contractors register record: external_parties.id IS the
--      contractors register entity_id (0061 p4b_contractors_on_approved), so an external
--      identity links user -> party_id of that register. No new company table.
--   2. Two roles on the existing assignment engine: CONTRACTOR_TEAM_LEADER capped at the
--      data_entry profile and permission level entry (level 1), can_hold_matrix_levels=false,
--      never the internal team_lead capability; SUPPLIER_VIEWER read-only (supplier_view
--      profile, view action only, level view), can_hold_matrix_levels=false. Guard triggers
--      keep both roles external-only and keep an external user to exactly that one assignment,
--      no groups, no delegations, no all-regions/all-modules/all-projects, a mandatory end
--      date, and MFA required+enforced that cannot be switched off or exempted.
--   3. external_assignments is the ONLY isolation source: an external user reaches a task or
--      a PO/WO order only through a live row here (party must match the task/order party).
--      The assignment opens only after work actually started (task actual_start set and the
--      task in an open state) and locks automatically when the PO/WO is closed, suspended or
--      cancelled (the procurement register record's order_status; the typed
--      procurement_records projection is retired by 3991, so the order is read from
--      register_records, register_key 'procurement', and procurement_record_id below
--      is that record's entity_id), when the task leaves the open states, or
--      when the company is deactivated. A PO/WO order alone never opens access while the order
--      is merely live: an order-only assignment stays pending until a task of the same company
--      on the order site has actually started, and an open assignment returns to pending if
--      that started-work condition ceases. Region/module scope never widens this.
--   4. Invitations reuse the existing invitation engine (0091, require_two_factor=true) with
--      a short signed link: the API wraps the one-time token in an HMAC signature bound to the
--      external invitation row and its expiry (setting invite_ttl_hours, 1..72). Accepting
--      creates the account through inv_accept and the identity row in the same transaction
--      (trigger on user_invitations). Sessions are the existing user_sessions; suspending or
--      revoking an identity revokes every session at once.
--   5. The setting security.external_gateway is OFF by default; nothing external works until
--      a System Admin turns it on in Settings > Security > Guest access (external section).
--      The API route guard (auth/external-routes.ts) is default-deny for external sessions:
--      only the gateway routes and own-account routes pass; AI/Ask, Connect, search, export,
--      download and every internal screen stay closed. RLS is forced on the new tables and
--      every write goes through the audited definer doors below.
-- Mirror: db/sql/12708_contractors_vendors_gateway.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
GRANT SELECT ON users, roles, permission_profiles, external_parties, external_teams,
  task_instances, register_records, contractor_rules TO pmis_definer;
-- external_gateway_invite_record locks the invitation row (SELECT ... FOR UPDATE) and
-- external_gateway_invite_revoke updates it: SELECT alone raises permission denied (42501).
GRANT SELECT, UPDATE ON user_invitations TO pmis_definer;
GRANT SELECT, UPDATE ON user_sessions, user_totp TO pmis_definer;
GRANT SELECT ON user_role_assignments TO pmis_definer;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Setting (off by default)
-- ---------------------------------------------------------------------------------------------------------------------
INSERT INTO settings (key, value, description, updated_at)
VALUES ('security.external_gateway',
        '{"enabled": false, "invite_ttl_hours": 48, "default_assignment_days": 90, "max_assignment_days": 365}'::jsonb,
        'Contractors/vendors gateway (12708): off by default. External identities bound to a contractors-register company; MFA always required. Changed only through external_gateway_set_setting.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_external_gateway ON settings;
DROP TRIGGER IF EXISTS b_settings_external_gateway_update ON settings;
DROP TRIGGER IF EXISTS b_settings_external_gateway_delete ON settings;
CREATE TRIGGER b_settings_external_gateway BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'security.external_gateway') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_external_gateway_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'security.external_gateway' OR NEW.key = 'security.external_gateway') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_external_gateway_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'security.external_gateway') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION external_gateway_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; en boolean := false; ttl int := 48; dd int := 90; mx int := 365;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'security.external_gateway';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  IF jsonb_typeof(v -> 'enabled') = 'boolean' THEN en := (v ->> 'enabled')::boolean; END IF;
  IF jsonb_typeof(v -> 'invite_ttl_hours') = 'number' AND (v ->> 'invite_ttl_hours') ~ '^[0-9]+$'
     AND (v ->> 'invite_ttl_hours')::int BETWEEN 1 AND 72 THEN ttl := (v ->> 'invite_ttl_hours')::int; END IF;
  IF jsonb_typeof(v -> 'max_assignment_days') = 'number' AND (v ->> 'max_assignment_days') ~ '^[0-9]+$'
     AND (v ->> 'max_assignment_days')::int BETWEEN 1 AND 730 THEN mx := (v ->> 'max_assignment_days')::int; END IF;
  IF jsonb_typeof(v -> 'default_assignment_days') = 'number' AND (v ->> 'default_assignment_days') ~ '^[0-9]+$'
     AND (v ->> 'default_assignment_days')::int BETWEEN 1 AND mx THEN dd := (v ->> 'default_assignment_days')::int; END IF;
  IF dd > mx THEN dd := mx; END IF;
  RETURN jsonb_build_object('enabled', en, 'invite_ttl_hours', ttl,
    'default_assignment_days', dd, 'max_assignment_days', mx, 'require_mfa', true);
END $$;

-- The only modules an external assignment may name (the profile and the route guard narrow further).
CREATE OR REPLACE FUNCTION external_gateway_modules(p_role text) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN p_role = 'SUPPLIER_VIEWER' THEN ARRAY['sites', 'procurement', 'contractors']::text[]
              ELSE ARRAY['sites', 'procurement', 'contractors', 'quality', 'permits_hse']::text[] END;
$$;

CREATE OR REPLACE FUNCTION external_gateway_role_kind(p_role text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE p_role WHEN 'CONTRACTOR_TEAM_LEADER' THEN 'contractor'
                     WHEN 'SUPPLIER_VIEWER' THEN 'supplier' END;
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Tables: identity, invitation link, assignments (the isolation source)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE external_identities (
  user_id uuid PRIMARY KEY REFERENCES users (id),
  party_id uuid NOT NULL REFERENCES external_parties (id),
  kind text NOT NULL CHECK (kind IN ('contractor', 'supplier')),
  role_code text NOT NULL CHECK (role_code IN ('CONTRACTOR_TEAM_LEADER', 'SUPPLIER_VIEWER')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'revoked')),
  mfa_required boolean NOT NULL DEFAULT true CHECK (mfa_required),
  invitation_id uuid REFERENCES user_invitations (id),
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  ended_by uuid REFERENCES users (id),
  end_reason text,
  CHECK ((kind = 'contractor') = (role_code = 'CONTRACTOR_TEAM_LEADER'))
);
COMMENT ON TABLE external_identities IS '12708: one row per external gateway user, bound to their company in the existing contractors register (external_parties.id = register entity_id). Written only by the external gateway doors; rows are never deleted.';
CREATE INDEX external_identities_party_idx ON external_identities (party_id, status);

CREATE TABLE external_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invitation_id uuid NOT NULL UNIQUE REFERENCES user_invitations (id),
  party_id uuid NOT NULL REFERENCES external_parties (id),
  kind text NOT NULL CHECK (kind IN ('contractor', 'supplier')),
  role_code text NOT NULL CHECK (role_code IN ('CONTRACTOR_TEAM_LEADER', 'SUPPLIER_VIEWER')),
  email text NOT NULL,
  expires_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'revoked', 'expired')),
  accepted_user_id uuid REFERENCES users (id),
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoked_by uuid REFERENCES users (id),
  revoke_reason text,
  CHECK ((kind = 'contractor') = (role_code = 'CONTRACTOR_TEAM_LEADER'))
);
COMMENT ON TABLE external_invitations IS '12708: binds an ordinary user invitation (0091, require_two_factor) to a contractors-register company and an external role. The signed short link carries this row id and expiry; accepting creates the external identity in the same transaction.';
CREATE INDEX external_invitations_party_idx ON external_invitations (party_id, status);

CREATE TABLE external_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id),
  party_id uuid NOT NULL REFERENCES external_parties (id),
  task_id uuid REFERENCES task_instances (id),
  -- The PO/WO order: entity_id of its approved procurement register record (no FK:
  -- register_records holds every version of the entity; the create door proves the
  -- approved current version belongs to the identity company).
  procurement_record_id uuid,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'open', 'locked', 'closed')),
  valid_from timestamptz NOT NULL DEFAULT now(),
  valid_to timestamptz NOT NULL,
  opened_at timestamptz,
  locked_at timestamptz,
  lock_reason text,
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (task_id IS NOT NULL OR procurement_record_id IS NOT NULL),
  CHECK (valid_to > valid_from)
);
COMMENT ON TABLE external_assignments IS '12708: the ONLY isolation source of the contractors/vendors gateway. An external user reaches a task or PO/WO order only through a live open row here; it opens only after work actually started (a live PO/WO alone never opens it) and locks when the order/task/company closes, suspends or cancels.';
CREATE UNIQUE INDEX external_assignments_live_task_uq ON external_assignments (user_id, task_id)
  WHERE task_id IS NOT NULL AND state IN ('pending', 'open');
CREATE UNIQUE INDEX external_assignments_live_order_uq ON external_assignments (user_id, procurement_record_id)
  WHERE procurement_record_id IS NOT NULL AND state IN ('pending', 'open');
CREATE INDEX external_assignments_user_idx ON external_assignments (user_id, state);
CREATE INDEX external_assignments_task_idx ON external_assignments (task_id, state);
CREATE INDEX external_assignments_order_idx ON external_assignments (procurement_record_id, state);

CREATE TABLE external_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id uuid NOT NULL REFERENCES external_assignments (id),
  user_id uuid NOT NULL REFERENCES users (id),
  task_id uuid NOT NULL REFERENCES task_instances (id),
  note text NOT NULL CHECK (char_length(btrim(note)) BETWEEN 3 AND 4000),
  progress_percent int CHECK (progress_percent BETWEEN 0 AND 100),
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE external_submissions IS '12708: a contractor team leader level-1 entry submission on an open assigned task (note + progress). Internal review/approval stays with internal holders; a supplier viewer never writes here.';
CREATE INDEX external_submissions_task_idx ON external_submissions (task_id, created_at DESC);

-- Guarded tables + forced RLS: self read, System Admin read, definer doors write. No direct app access.
CREATE OR REPLACE FUNCTION external_gateway_guarded() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_in_admin_path() THEN
    RAISE EXCEPTION 'permission denied: external gateway rows change only through their audited functions (migration 12708)' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'an external gateway row is never deleted (revoke or lock it instead)' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN NEW;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['external_identities', 'external_invitations', 'external_assignments', 'external_submissions'] LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.%I TO pmis_definer', t);
    EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO pmis_reset_owner', t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP TRIGGER IF EXISTS b_%s_guarded ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER b_%s_guarded BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.external_gateway_guarded()', t, t);
    EXECUTE format('DROP POLICY IF EXISTS rls_definer ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_definer ON public.%I TO pmis_definer, pmis_identity_owner, pmis_reset_owner USING (true) WITH CHECK (true)', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM %s', t,
        (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
    END IF;
  END LOOP;
END $$;

-- Self/admin read policies (defence in depth if a future door reads as the app role).
DROP POLICY IF EXISTS external_identities_self ON external_identities;
CREATE POLICY external_identities_self ON external_identities FOR SELECT TO sham_app, pmis_app
  USING (user_id = public.app_actor() OR coalesce(public.app_actor_is_system_admin(), false));
DROP POLICY IF EXISTS external_assignments_self ON external_assignments;
CREATE POLICY external_assignments_self ON external_assignments FOR SELECT TO sham_app, pmis_app
  USING (user_id = public.app_actor() OR coalesce(public.app_actor_is_system_admin(), false));
DROP POLICY IF EXISTS external_submissions_self ON external_submissions;
CREATE POLICY external_submissions_self ON external_submissions FOR SELECT TO sham_app, pmis_app
  USING (user_id = public.app_actor() OR coalesce(public.app_actor_is_system_admin(), false));
DROP POLICY IF EXISTS external_invitations_admin ON external_invitations;
CREATE POLICY external_invitations_admin ON external_invitations FOR SELECT TO sham_app, pmis_app
  USING (coalesce(public.app_actor_is_system_admin(), false));

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Roles and the supplier read-only profile (existing assignment engine, no second engine)
-- ---------------------------------------------------------------------------------------------------------------------
INSERT INTO permission_profiles (code, name_en, name_ar, description, reason)
VALUES ('supplier_view', 'Supplier (view only)', 'مورد (عرض فقط)',
        'The view action only, on the modules a supplier viewer may see through the gateway. Fixed by the database (migration 12708): no other action and no other module can be added.', 'seed')
ON CONFLICT (code) DO NOTHING;
INSERT INTO permission_grants (profile_id, module_key, action)
SELECT p.id, m, 'view'::"PermissionAction" FROM permission_profiles p,
  unnest(public.external_gateway_modules('SUPPLIER_VIEWER')) m WHERE p.code = 'supplier_view'
ON CONFLICT DO NOTHING;

INSERT INTO roles (code, name_en, name_ar, description_en, description_ar, team, default_profile_id,
                   default_all_regions, default_all_modules, can_hold_matrix_levels, sort, capabilities)
SELECT 'CONTRACTOR_TEAM_LEADER', 'Contractor Team Leader', 'قائد فريق المقاول',
       'External contractor team leader of one company in the contractors register. Level 1 data entry only (data_entry ceiling), only on tasks/orders assigned through external_assignments, never a matrix holder and never the internal team_lead capability.',
       'قائد فريق مقاول خارجي لشركة واحدة في سجل المقاولين. إدخال بيانات مستوى 1 فقط (سقف data_entry)، على المهام والأوامر المسندة عبر external_assignments فقط، ولا يحمل مستويات المصفوفة ولا قدرة team_lead الداخلية.',
       'none'::"TeamKind", (SELECT id FROM permission_profiles WHERE code = 'data_entry'), false, false, false, 991, ARRAY[]::text[]
ON CONFLICT (code) DO NOTHING;
INSERT INTO roles (code, name_en, name_ar, description_en, description_ar, team, default_profile_id,
                   default_all_regions, default_all_modules, can_hold_matrix_levels, sort, capabilities)
SELECT 'SUPPLIER_VIEWER', 'Supplier Viewer', 'مطلع المورد',
       'External supplier viewer of one company in the contractors register. Read only, only on tasks/orders assigned through external_assignments, never a matrix holder.',
       'مطلع مورد خارجي لشركة واحدة في سجل المقاولين. قراءة فقط، على المهام والأوامر المسندة عبر external_assignments فقط، ولا يحمل مستويات المصفوفة.',
       'none'::"TeamKind", (SELECT id FROM permission_profiles WHERE code = 'supplier_view'), false, false, false, 992, ARRAY[]::text[]
ON CONFLICT (code) DO NOTHING;

-- Convergence: the two roles can never gain matrix levels, the internal team_lead capability,
-- audit reading, or an all-regions/all-modules default, whoever edits them.
UPDATE roles SET can_hold_matrix_levels = false, capabilities = ARRAY[]::text[],
       default_all_regions = false, default_all_modules = false
WHERE code IN ('CONTRACTOR_TEAM_LEADER', 'SUPPLIER_VIEWER');

CREATE OR REPLACE FUNCTION external_role_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- A seed re-insert of an existing external role is skipped by ON CONFLICT
  -- (code) DO NOTHING (12711 seeds SUPPLIER_VIEWER with can_hold=true); the
  -- stored row keeps the converged false values, so do not raise on the
  -- duplicate row that will never be stored. Real inserts/updates below
  -- stay fully guarded.
  IF TG_OP = 'INSERT' AND NEW.code IN ('CONTRACTOR_TEAM_LEADER', 'SUPPLIER_VIEWER')
     AND EXISTS (SELECT 1 FROM public.roles r WHERE r.code = NEW.code) THEN
    RETURN NEW;
  END IF;
  IF NEW.code IN ('CONTRACTOR_TEAM_LEADER', 'SUPPLIER_VIEWER') THEN
    IF NEW.can_hold_matrix_levels OR NEW.default_all_regions OR NEW.default_all_modules
       OR coalesce(NEW.capabilities, ARRAY[]::text[]) <> ARRAY[]::text[] THEN
      RAISE EXCEPTION 'an external gateway role never holds matrix levels, the internal team_lead capability, audit reading, or an all-regions/all-modules default (migration 12708)'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS b_external_role_guard ON roles;
CREATE TRIGGER b_external_role_guard BEFORE INSERT OR UPDATE ON roles FOR EACH ROW EXECUTE FUNCTION external_role_guard();

CREATE OR REPLACE FUNCTION external_profile_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.permission_profiles p WHERE p.id = NEW.profile_id AND p.code = 'supplier_view')
     AND (NEW.action <> 'view' OR NOT (NEW.module_key = ANY (public.external_gateway_modules('SUPPLIER_VIEWER')))) THEN
    RAISE EXCEPTION 'the supplier_view profile holds only the view action on the supplier modules (migration 12708)' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS b_external_profile_guard ON permission_grants;
CREATE TRIGGER b_external_profile_guard BEFORE INSERT OR UPDATE ON permission_grants FOR EACH ROW EXECUTE FUNCTION external_profile_guard();

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Assignment guards: an external user stays external, exactly one capped assignment
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION external_assignment_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE code text; ident public.external_identities%ROWTYPE; em text; cfg jsonb := public.external_gateway_cfg();
BEGIN
  SELECT r.code INTO code FROM public.roles r WHERE r.id = NEW.role_id;
  SELECT * INTO ident FROM public.external_identities WHERE user_id = NEW.user_id;
  IF code IN ('CONTRACTOR_TEAM_LEADER', 'SUPPLIER_VIEWER') THEN
    -- Held only by an external identity of the same role, or by the account an external
    -- invitation is creating right now (inv_accept inserts the assignment before the
    -- identity trigger runs, in the same transaction).
    SELECT u.email INTO em FROM public.users u WHERE u.id = NEW.user_id;
    IF NOT ((ident.user_id IS NOT NULL AND ident.role_code = code AND ident.status <> 'revoked')
            OR EXISTS (SELECT 1 FROM public.external_invitations x
                       WHERE x.email = em AND x.role_code = code AND x.status IN ('pending', 'accepted'))) THEN
      RAISE EXCEPTION 'the role % can only be held by an external gateway identity of that role (migration 12708)', code
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW.team <> 'none' OR NEW.all_regions OR NEW.all_modules OR coalesce(NEW.all_projects, false)
       OR NEW.valid_to IS NULL OR NEW.valid_to <= NEW.valid_from
       OR NEW.valid_to > NEW.valid_from + make_interval(days => (cfg ->> 'max_assignment_days')::int) THEN
      RAISE EXCEPTION 'an external assignment is team none, never all regions/modules/projects, and ends within max_assignment_days (migration 12708)'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF code = 'CONTRACTOR_TEAM_LEADER' AND NEW.permission_level <> 'entry' THEN
      RAISE EXCEPTION 'CONTRACTOR_TEAM_LEADER is capped at level entry (level 1 data entry, migration 12708)' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF code = 'SUPPLIER_VIEWER' AND NEW.permission_level <> 'view' THEN
      RAISE EXCEPTION 'SUPPLIER_VIEWER is read only at level view (migration 12708)' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSIF ident.user_id IS NOT NULL THEN
    RAISE EXCEPTION 'an external gateway user holds only their external role, never an internal role (migration 12708)'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS b_external_assignment_guard ON user_role_assignments;
CREATE TRIGGER b_external_assignment_guard BEFORE INSERT OR UPDATE ON user_role_assignments
  FOR EACH ROW EXECUTE FUNCTION external_assignment_guard();

CREATE OR REPLACE FUNCTION external_assignment_child_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE uid uuid; code text; want text;
BEGIN
  SELECT a.user_id, r.code INTO uid, code FROM public.user_role_assignments a
  JOIN public.roles r ON r.id = a.role_id WHERE a.id = NEW.assignment_id;
  IF code NOT IN ('CONTRACTOR_TEAM_LEADER', 'SUPPLIER_VIEWER') THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'user_role_assignment_modules'
     AND NOT ((to_jsonb(NEW) ->> 'module_key') = ANY (public.external_gateway_modules(code))) THEN
    RAISE EXCEPTION 'an external assignment names only the gateway modules (migration 12708)' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_TABLE_NAME = 'user_role_assignment_profiles' THEN
    want := CASE code WHEN 'CONTRACTOR_TEAM_LEADER' THEN 'data_entry' ELSE 'supplier_view' END;
    IF NOT EXISTS (SELECT 1 FROM public.permission_profiles p
                   WHERE p.id::text = (to_jsonb(NEW) ->> 'profile_id') AND p.code = want) THEN
      RAISE EXCEPTION 'an external assignment holds only the % profile ceiling (migration 12708)', want USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  IF TG_TABLE_NAME IN ('user_role_assignment_regions', 'user_role_assignment_projects') THEN
    RAISE EXCEPTION 'an external assignment carries no region or project scope: external_assignments is the only isolation source (migration 12708)'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS b_external_modules_guard ON user_role_assignment_modules;
DROP TRIGGER IF EXISTS b_external_profiles_guard ON user_role_assignment_profiles;
DROP TRIGGER IF EXISTS b_external_regions_guard ON user_role_assignment_regions;
DROP TRIGGER IF EXISTS b_external_projects_guard ON user_role_assignment_projects;
CREATE TRIGGER b_external_modules_guard BEFORE INSERT OR UPDATE ON user_role_assignment_modules
  FOR EACH ROW EXECUTE FUNCTION external_assignment_child_guard();
CREATE TRIGGER b_external_profiles_guard BEFORE INSERT OR UPDATE ON user_role_assignment_profiles
  FOR EACH ROW EXECUTE FUNCTION external_assignment_child_guard();
CREATE TRIGGER b_external_regions_guard BEFORE INSERT OR UPDATE ON user_role_assignment_regions
  FOR EACH ROW EXECUTE FUNCTION external_assignment_child_guard();
CREATE TRIGGER b_external_projects_guard BEFORE INSERT OR UPDATE ON user_role_assignment_projects
  FOR EACH ROW EXECUTE FUNCTION external_assignment_child_guard();

CREATE OR REPLACE FUNCTION external_target_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE uid uuid;
BEGIN
  IF TG_TABLE_NAME = 'delegations' THEN uid := NEW.target_user_id; ELSE uid := NEW.user_id; END IF;
  IF uid IS NOT NULL AND EXISTS (SELECT 1 FROM public.external_identities g WHERE g.user_id = uid) THEN
    RAISE EXCEPTION 'an external gateway user cannot receive a delegation or join a group (migration 12708)' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS b_external_delegation_guard ON delegations;
DROP TRIGGER IF EXISTS b_external_group_guard ON group_members;
CREATE TRIGGER b_external_delegation_guard BEFORE INSERT OR UPDATE ON delegations FOR EACH ROW EXECUTE FUNCTION external_target_guard();
CREATE TRIGGER b_external_group_guard BEFORE INSERT OR UPDATE ON group_members FOR EACH ROW EXECUTE FUNCTION external_target_guard();

-- MFA is not optional for an external identity: it cannot be switched off or exempted.
CREATE OR REPLACE FUNCTION external_mfa_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'user_mfa_exemptions' THEN
    IF EXISTS (SELECT 1 FROM public.external_identities g WHERE g.user_id = NEW.user_id AND g.status <> 'revoked') THEN
      RAISE EXCEPTION 'an external gateway user is never exempt from MFA (migration 12708)' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM public.external_identities g WHERE g.user_id = NEW.user_id AND g.status <> 'revoked')
     AND (NOT NEW.required OR NOT NEW.enforced) THEN
    RAISE EXCEPTION 'MFA stays required and enforced for an external gateway user (migration 12708)' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS b_external_mfa_guard ON user_totp;
CREATE TRIGGER b_external_mfa_guard BEFORE INSERT OR UPDATE ON user_totp FOR EACH ROW EXECUTE FUNCTION external_mfa_guard();
DO $$
BEGIN
  IF to_regclass('public.user_mfa_exemptions') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS b_external_mfa_exempt_guard ON public.user_mfa_exemptions;
    CREATE TRIGGER b_external_mfa_exempt_guard BEFORE INSERT OR UPDATE ON public.user_mfa_exemptions
      FOR EACH ROW EXECUTE FUNCTION public.external_mfa_guard();
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Lifecycle automation: open after work actually started, lock on close/suspend/cancel
-- ---------------------------------------------------------------------------------------------------------------------
-- An order is dead for the gateway when its status is a closed status (contractor_rules) or a
-- suspended/cancelled word, normalised the p4b way (lower, trimmed).
CREATE OR REPLACE FUNCTION external_order_dead(p_status text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE closed text[];
BEGIN
  IF p_status IS NULL OR btrim(p_status) = '' THEN RETURN false; END IF;
  SELECT closed_order_statuses INTO closed FROM public.contractor_rules WHERE id;
  RETURN EXISTS (SELECT 1 FROM unnest(coalesce(closed, ARRAY[]::text[])
                   || ARRAY['Suspended', 'On Hold', 'Cancelled', 'Canceled', 'Terminated', 'Closed', 'Completed']) x
                 WHERE lower(btrim(x)) = lower(btrim(p_status)));
END $$;

CREATE OR REPLACE FUNCTION external_task_openable(p_task uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.task_instances t WHERE t.id = p_task
                 AND t.actual_start IS NOT NULL
                 AND t.state IN ('open', 'entry', 'in_review', 'in_approval', 'rejected'));
$$;

-- The live PO/WO order behind an assignment: the latest approved current version of the
-- procurement register record (the store 3991 leaves; the typed projection is gone).
-- No approved current version (voided, superseded without approval) means no live order.
CREATE OR REPLACE FUNCTION external_procurement_order(p_id uuid)
RETURNS TABLE (id uuid, site_id uuid, region_id integer, scope text, po_wo_no text,
               party_id uuid, team_id uuid, order_status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT r.entity_id, r.site_id, r.region_id, r.data ->> 'scope', r.data ->> 'po_wo_no',
         r.external_party_id, NULLIF(r.data ->> 'team_id', '')::uuid, r.data ->> 'order_status'
  FROM public.register_records r
  WHERE r.register_key = 'procurement' AND r.state = 'approved' AND r.is_current
    AND r.voided_at IS NULL AND r.entity_id = p_id
  ORDER BY r.version_no DESC
  LIMIT 1
$$;

-- The actual-work-started condition for one assignment, the gate before ANY external access
-- opens. A task assignment needs its own task started. An order-only (PO/WO) assignment needs
-- a started task of the same company on the order site -- the same site+party link the create
-- door enforces between a task and its order -- so a live PO/WO by itself, with no task
-- actually started, never opens access.
CREATE OR REPLACE FUNCTION external_assignment_work_started(p_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE
    WHEN a.task_id IS NOT NULL THEN public.external_task_openable(a.task_id)
    ELSE EXISTS (SELECT 1 FROM public.external_procurement_order(a.procurement_record_id) pr
                 JOIN public.task_instances t ON t.site_id = pr.site_id
                 WHERE t.external_party_id = a.party_id
                   AND public.external_task_openable(t.id))
    END
  FROM public.external_assignments a WHERE a.id = p_id
$$;

-- Recompute one assignment from the live task/order/company/identity state. Returns the state.
CREATE OR REPLACE FUNCTION external_assignment_refresh(p_id uuid, p_why text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a public.external_assignments%ROWTYPE; ident public.external_identities%ROWTYPE;
        party_active boolean; dead boolean := false; why text;
BEGIN
  SELECT * INTO a FROM public.external_assignments WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR a.state = 'closed' THEN RETURN coalesce(a.state, 'closed'); END IF;
  -- Locked is terminal (order closed/suspended/cancelled, identity, gateway off, admin):
  -- a later actual_start or a revived order never reopens it through refresh.
  IF a.state = 'locked' THEN RETURN 'locked'; END IF;
  SELECT * INTO ident FROM public.external_identities WHERE user_id = a.user_id;
  SELECT is_active INTO party_active FROM public.external_parties WHERE id = a.party_id;
  IF ident.user_id IS NULL OR ident.status <> 'active' OR ident.party_id <> a.party_id THEN
    dead := true; why := 'identity_not_active';
  ELSIF NOT coalesce(party_active, false) THEN
    dead := true; why := 'company_inactive';
  ELSIF a.valid_to <= now() THEN
    dead := true; why := 'assignment_expired';
  ELSIF a.procurement_record_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.external_procurement_order(a.procurement_record_id) pr
      LEFT JOIN public.external_teams et ON et.id = pr.team_id
      WHERE coalesce(pr.party_id, et.party_id) = a.party_id
        AND NOT public.external_order_dead(pr.order_status)) THEN
    -- The order closed/suspended/cancelled, was voided, or no longer belongs to
    -- this company: the assignment locks (refresh runs on every external read,
    -- and the portal predicates re-check the live order, so no read slips past).
    dead := true; why := 'order_closed_suspended_or_cancelled';
  ELSIF a.task_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.task_instances t WHERE t.id = a.task_id
      AND t.state IN ('locked', 'approved', 'na', 'skipped', 'suspended')) THEN
    dead := true; why := 'task_not_open';
  END IF;
  IF dead THEN
    IF a.state <> 'locked' THEN
      UPDATE public.external_assignments SET state = 'locked', locked_at = now(),
             lock_reason = why || coalesce(' (' || p_why || ')', ''), updated_at = now() WHERE id = a.id;
      -- Lifecycle refresh also runs from triggers with no signed-in actor
      -- (direct task/company updates), where log_audit_write would raise
      -- 'no signed-in actor'; audit directly, actor = caller or creator.
      INSERT INTO public.audit_log (action, entity_type, entity_id, before, after, reason, actor_id)
      VALUES ('external_assignment_locked', 'external_assignment', a.id::text,
        jsonb_build_object('state', a.state), jsonb_build_object('state', 'locked', 'why', why),
        'external gateway lifecycle (12708)', coalesce(public.app_actor(), a.created_by, a.user_id));
    END IF;
    RETURN 'locked';
  END IF;
  -- Opens only after work actually started, for every assignment shape: a live PO/WO alone
  -- (no started task) stays pending and grants no external access. If the started-work
  -- condition later ceases short of a dead state above (actual_start cleared, the task back
  -- to a pre-start state, or the last linked started task unlinked), an open assignment
  -- returns to pending at once instead of staying open on a stale opening.
  IF a.valid_from <= now() AND public.external_assignment_work_started(a.id) THEN
    IF a.state = 'pending' THEN
      UPDATE public.external_assignments SET state = 'open', opened_at = now(), updated_at = now() WHERE id = a.id;
      INSERT INTO public.audit_log (action, entity_type, entity_id, before, after, reason, actor_id)
      VALUES ('external_assignment_opened', 'external_assignment', a.id::text,
        jsonb_build_object('state', 'pending'), jsonb_build_object('state', 'open'),
        'external gateway lifecycle (12708): work actually started', coalesce(public.app_actor(), a.created_by, a.user_id));
    END IF;
    RETURN 'open';
  END IF;
  IF a.state = 'open' THEN
    UPDATE public.external_assignments SET state = 'pending', opened_at = NULL, updated_at = now() WHERE id = a.id;
    INSERT INTO public.audit_log (action, entity_type, entity_id, before, after, reason, actor_id)
    VALUES ('external_assignment_pending', 'external_assignment', a.id::text,
      jsonb_build_object('state', 'open'), jsonb_build_object('state', 'pending', 'why', 'work_not_actually_started'),
      'external gateway lifecycle (12708): work not actually started', coalesce(public.app_actor(), a.created_by, a.user_id));
    RETURN 'pending';
  END IF;
  RETURN a.state;
END $$;

CREATE OR REPLACE FUNCTION external_lifecycle_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE x uuid;
BEGIN
  IF TG_TABLE_NAME = 'task_instances' THEN
    -- Direct task assignments, plus order-only assignments whose PO/WO sits on this task
    -- site for this company (old or new link): starting/unstarting or relinking the task is
    -- what opens or re-pends them, so they refresh in the same transaction.
    FOR x IN SELECT a.id FROM public.external_assignments a
             WHERE a.state IN ('pending', 'open')
               AND (a.task_id = NEW.id
                    OR (a.task_id IS NULL
                        AND a.party_id IN (NEW.external_party_id, OLD.external_party_id)
                        AND EXISTS (SELECT 1 FROM public.external_procurement_order(a.procurement_record_id) pr
                                    WHERE pr.site_id IN (NEW.site_id, OLD.site_id)))) LOOP
      PERFORM public.external_assignment_refresh(x, 'task ' || NEW.state::text);
    END LOOP;
  ELSIF TG_TABLE_NAME = 'external_parties' THEN
    FOR x IN SELECT id FROM public.external_assignments
             WHERE party_id = NEW.id AND state IN ('pending', 'open') LOOP
      PERFORM public.external_assignment_refresh(x, 'company active=' || NEW.is_active::text);
    END LOOP;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS z_external_task_lifecycle ON task_instances;
CREATE TRIGGER z_external_task_lifecycle AFTER UPDATE OF state, actual_start, external_party_id, site_id ON task_instances
  FOR EACH ROW EXECUTE FUNCTION external_lifecycle_trigger();
-- No trigger on register_records for the order lifecycle: that table's row-trigger
-- budget is capped (docs/ops/trigger-budget.json) and every external read refreshes
-- the assignment against the live order first (external_my_tasks/my_task/submit,
-- the admin list) while the portal predicates check the live order themselves, so
-- a closed/suspended/cancelled or voided PO/WO locks at the next read and never
-- opens a read in between.
DROP TRIGGER IF EXISTS z_external_party_lifecycle ON external_parties;
CREATE TRIGGER z_external_party_lifecycle AFTER UPDATE OF is_active ON external_parties
  FOR EACH ROW EXECUTE FUNCTION external_lifecycle_trigger();

-- Accepting the invitation creates the identity in the same transaction (inv_accept).
CREATE OR REPLACE FUNCTION external_invitation_accepted() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE x public.external_invitations%ROWTYPE;
BEGIN
  IF NEW.status <> 'accepted' OR OLD.status = 'accepted' OR NEW.accepted_user_id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO x FROM public.external_invitations WHERE invitation_id = NEW.id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF x.status <> 'pending' OR x.expires_at <= now() THEN
    RAISE EXCEPTION 'the external invitation has expired or was revoked (migration 12708)' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.external_invitations SET status = 'accepted', accepted_user_id = NEW.accepted_user_id WHERE id = x.id;
  INSERT INTO public.external_identities (user_id, party_id, kind, role_code, invitation_id, created_by)
  VALUES (NEW.accepted_user_id, x.party_id, x.kind, x.role_code, NEW.id, x.created_by)
  ON CONFLICT (user_id) DO NOTHING;
  -- Public accept has no signed-in actor, so log_audit_write (which requires
  -- app_actor) cannot be used here; write the audit row directly with the
  -- accepted user as actor, as inv_accept itself does.
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason, actor_id)
  VALUES ('external_identity_created', 'user', NEW.accepted_user_id::text,
    jsonb_build_object('party_id', x.party_id, 'kind', x.kind, 'role_code', x.role_code, 'invitation_id', NEW.id),
    'external gateway invitation accepted (12708)', NEW.accepted_user_id);
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS z_external_invitation_accepted ON user_invitations;
CREATE TRIGGER z_external_invitation_accepted AFTER UPDATE OF status ON user_invitations
  FOR EACH ROW EXECUTE FUNCTION external_invitation_accepted();

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Doors (System Admin manages; the external user only reads/submits through assignments)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION external_gateway_require_admin() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin manages the contractors/vendors gateway.'));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION external_gateway_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; c jsonb := public.external_gateway_cfg();
BEGIN
  PERFORM public.external_gateway_require_admin();
  SELECT * INTO s FROM public.settings WHERE key = 'security.external_gateway';
  RETURN c || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('security.external_gateway'), 'can_edit', true);
END $$;

CREATE OR REPLACE FUNCTION external_gateway_set_setting(p_enabled boolean, p_invite_ttl_hours integer,
  p_default_days integer, p_max_days integer, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  PERFORM public.external_gateway_require_admin();
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN PERFORM public.wfe_err1('/enabled', 'required', 'Say whether the gateway is on.'); END IF;
  IF p_invite_ttl_hours IS NULL OR p_invite_ttl_hours NOT BETWEEN 1 AND 72 THEN
    PERFORM public.wfe_err1('/invite_ttl_hours', 'invalid', 'invite_ttl_hours is 1 to 72 (a short signed invitation).'); END IF;
  IF p_max_days IS NULL OR p_max_days NOT BETWEEN 1 AND 730 THEN
    PERFORM public.wfe_err1('/max_assignment_days', 'invalid', 'max_assignment_days is 1 to 730.'); END IF;
  IF p_default_days IS NULL OR p_default_days NOT BETWEEN 1 AND p_max_days THEN
    PERFORM public.wfe_err1('/default_assignment_days', 'invalid', 'default_assignment_days is 1 to max_assignment_days.'); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('security.external_gateway',
          '{"enabled": false, "invite_ttl_hours": 48, "default_assignment_days": 90, "max_assignment_days": 365}'::jsonb,
          'Contractors/vendors gateway (12708): off by default. External identities bound to a contractors-register company; MFA always required. Changed only through external_gateway_set_setting.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'security.external_gateway' FOR UPDATE;
  cur := public.external_gateway_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'enabled')::boolean = p_enabled AND (cur ->> 'invite_ttl_hours')::int = p_invite_ttl_hours
     AND (cur ->> 'default_assignment_days')::int = p_default_days AND (cur ->> 'max_assignment_days')::int = p_max_days THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the gateway settings in force.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_enabled, 'invite_ttl_hours', p_invite_ttl_hours,
           'default_assignment_days', p_default_days, 'max_assignment_days', p_max_days),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'security.external_gateway';
  -- Switching off locks every live assignment and ends every external session at once.
  IF NOT p_enabled AND (cur ->> 'enabled')::boolean THEN
    UPDATE public.external_assignments SET state = 'locked', locked_at = now(),
           lock_reason = 'gateway_switched_off', updated_at = now() WHERE state IN ('pending', 'open');
    UPDATE public.user_sessions SET revoked_at = now(), revoked_by = public.app_actor(),
           revoke_reason = 'external gateway switched off (12708)'
     WHERE revoked_at IS NULL AND user_id IN (SELECT user_id FROM public.external_identities WHERE status <> 'revoked');
  END IF;
  res := public.external_gateway_state();
  PERFORM public.log_audit_write('external_gateway_update', 'setting', 'security.external_gateway',
    jsonb_build_object('enabled', cur -> 'enabled', 'invite_ttl_hours', cur -> 'invite_ttl_hours',
      'default_assignment_days', cur -> 'default_assignment_days', 'max_assignment_days', cur -> 'max_assignment_days'),
    jsonb_build_object('enabled', res -> 'enabled', 'invite_ttl_hours', res -> 'invite_ttl_hours',
      'default_assignment_days', res -> 'default_assignment_days', 'max_assignment_days', res -> 'max_assignment_days'),
    btrim(p_reason));
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION external_identity_row(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('user_id', g.user_id, 'display_name', u.display_name, 'email', u.email,
    'party_id', g.party_id, 'party_name', p.name, 'kind', g.kind, 'role_code', g.role_code,
    'status', g.status, 'mfa_required', g.mfa_required, 'created_at', g.created_at,
    'created_by', coalesce(public.wfe_user_ref(g.created_by), 'null'::jsonb),
    'ended_at', g.ended_at, 'end_reason', g.end_reason,
    'open_assignments', (SELECT count(*)::int FROM public.external_assignments a
                         WHERE a.user_id = g.user_id AND a.state = 'open' AND a.valid_to > now()))
  FROM public.external_identities g
  JOIN public.users u ON u.id = g.user_id
  JOIN public.external_parties p ON p.id = g.party_id
  WHERE g.user_id = p_user
$$;

CREATE OR REPLACE FUNCTION external_gateway_identities() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.external_gateway_require_admin();
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(public.external_identity_row(x.user_id) ORDER BY x.created_at DESC)
    FROM (SELECT user_id, created_at FROM public.external_identities ORDER BY created_at DESC LIMIT 500) x), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION external_invitation_row(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', x.id, 'invitation_id', x.invitation_id, 'email', x.email,
    'party_id', x.party_id, 'party_name', p.name, 'kind', x.kind, 'role_code', x.role_code,
    'status', CASE WHEN x.status = 'pending' AND x.expires_at <= now() THEN 'expired' ELSE x.status END,
    'expires_at', x.expires_at, 'created_at', x.created_at, 'accepted_user_id', x.accepted_user_id)
  FROM public.external_invitations x JOIN public.external_parties p ON p.id = x.party_id WHERE x.id = p_id
$$;

CREATE OR REPLACE FUNCTION external_gateway_invitations() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.external_gateway_require_admin();
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(public.external_invitation_row(x.id) ORDER BY x.created_at DESC)
    FROM (SELECT id, created_at FROM public.external_invitations ORDER BY created_at DESC LIMIT 500) x), '[]'::jsonb));
END $$;

-- Records the company binding of an invitation the API just created through inv_create.
-- The invitation payload itself is re-checked here: one assignment, the external role at its
-- capped level, the profile ceiling, gateway modules only, no regions/projects/groups, MFA on.
CREATE OR REPLACE FUNCTION external_gateway_invite_record(p_invitation uuid, p_party uuid, p_kind text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := public.external_gateway_cfg(); i public.user_invitations%ROWTYPE;
        role_code text; a jsonb; x public.external_invitations%ROWTYPE;
BEGIN
  PERFORM public.external_gateway_require_admin();
  PERFORM public.calc_require_reason(p_reason);
  IF NOT (c ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The contractors/vendors gateway is switched off (Settings > Security).'));
  END IF;
  role_code := CASE p_kind WHEN 'contractor' THEN 'CONTRACTOR_TEAM_LEADER' WHEN 'supplier' THEN 'SUPPLIER_VIEWER' END;
  IF role_code IS NULL THEN PERFORM public.wfe_err1('/kind', 'invalid', 'kind is contractor or supplier.'); END IF;
  IF p_party IS NULL OR NOT EXISTS (SELECT 1 FROM public.external_parties p WHERE p.id = p_party AND p.is_active) THEN
    PERFORM public.wfe_err1('/party_id', 'invalid', 'Name an active company from the contractors register.');
  END IF;
  SELECT * INTO i FROM public.user_invitations WHERE id = p_invitation FOR UPDATE;
  IF NOT FOUND OR i.status <> 'pending' OR NOT i.require_two_factor
     OR jsonb_typeof(i.assignments) <> 'array' OR jsonb_array_length(i.assignments) <> 1
     OR coalesce(array_length(i.group_ids, 1), 0) <> 0 OR i.department_id IS NOT NULL OR i.manager_id IS NOT NULL THEN
    PERFORM public.wfe_err1('/invitation_id', 'invalid', 'The invitation must be pending, MFA-required, one assignment, no groups/department/manager.');
  END IF;
  a := i.assignments -> 0;
  IF jsonb_typeof(a) <> 'object' OR coalesce(a ->> 'role_id', '') !~ '^[0-9a-f-]{36}$'
     OR jsonb_typeof(coalesce(a -> 'region_ids', '[]'::jsonb)) <> 'array'
     OR jsonb_typeof(coalesce(a -> 'project_ids', '[]'::jsonb)) <> 'array'
     OR jsonb_typeof(coalesce(a -> 'module_keys', '[]'::jsonb)) <> 'array'
     OR jsonb_typeof(coalesce(a -> 'profile_ids', '[]'::jsonb)) <> 'array' THEN
    PERFORM public.wfe_err1('/invitation_id', 'invalid', 'The invitation assignment is malformed.');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.roles r WHERE r.id = (a ->> 'role_id')::uuid AND r.code = role_code AND r.is_active)
     OR (a ->> 'permission_level') <> (CASE role_code WHEN 'CONTRACTOR_TEAM_LEADER' THEN 'entry' ELSE 'view' END)
     OR coalesce(a ->> 'team', 'none') <> 'none'
     OR coalesce((a ->> 'all_regions')::boolean, false) OR coalesce((a ->> 'all_modules')::boolean, false)
     OR coalesce(jsonb_array_length(coalesce(a -> 'region_ids', '[]'::jsonb)), 0) <> 0
     OR coalesce(jsonb_array_length(coalesce(a -> 'project_ids', '[]'::jsonb)), 0) <> 0
     OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(a -> 'module_keys', '[]'::jsonb)) m
                WHERE NOT (m = ANY (public.external_gateway_modules(role_code))))
     OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(a -> 'profile_ids', '[]'::jsonb)) pid
                    JOIN public.permission_profiles pp ON pp.id::text = pid
                    WHERE pp.code = (CASE role_code WHEN 'CONTRACTOR_TEAM_LEADER' THEN 'data_entry' ELSE 'supplier_view' END))
     OR (a ->> 'valid_to') IS NULL THEN
    PERFORM public.wfe_err1('/invitation_id', 'invalid', 'The invitation assignment must be exactly the capped external role, profile ceiling and gateway modules, with an end date.');
  END IF;
  INSERT INTO public.external_invitations (invitation_id, party_id, kind, role_code, email, expires_at, created_by)
  VALUES (p_invitation, p_party, p_kind, role_code, i.email,
          least(i.expires_at, now() + make_interval(hours => (c ->> 'invite_ttl_hours')::int)), public.app_actor())
  RETURNING * INTO x;
  PERFORM public.log_audit_write('external_invitation_created', 'external_invitation', x.id::text, NULL,
    jsonb_build_object('party_id', p_party, 'kind', p_kind, 'role_code', role_code, 'email', i.email, 'expires_at', x.expires_at),
    btrim(p_reason));
  RETURN public.external_invitation_row(x.id);
END $$;

CREATE OR REPLACE FUNCTION external_gateway_invite_revoke(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE x public.external_invitations%ROWTYPE;
BEGIN
  PERFORM public.external_gateway_require_admin();
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO x FROM public.external_invitations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF x.status <> 'pending' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a pending external invitation can be revoked.'));
  END IF;
  UPDATE public.external_invitations SET status = 'revoked', revoked_at = now(),
         revoked_by = public.app_actor(), revoke_reason = btrim(p_reason) WHERE id = x.id;
  UPDATE public.user_invitations SET status = 'revoked', token_hash = NULL
   WHERE id = x.invitation_id AND status = 'pending';
  PERFORM public.log_audit_write('external_invitation_revoked', 'external_invitation', x.id::text,
    jsonb_build_object('status', 'pending'), jsonb_build_object('status', 'revoked'), btrim(p_reason));
  RETURN public.external_invitation_row(x.id);
END $$;

-- Suspend / revoke / reactivate: sessions end at once, assignments lock (revoke closes them).
CREATE OR REPLACE FUNCTION external_gateway_identity_set(p_user uuid, p_status text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE g public.external_identities%ROWTYPE; before jsonb;
BEGIN
  PERFORM public.external_gateway_require_admin();
  PERFORM public.calc_require_reason(p_reason);
  IF p_status NOT IN ('active', 'suspended', 'revoked') THEN
    PERFORM public.wfe_err1('/status', 'invalid', 'status is active, suspended or revoked.');
  END IF;
  SELECT * INTO g FROM public.external_identities WHERE user_id = p_user FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF g.status = 'revoked' AND p_status <> 'revoked' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A revoked external identity is not reopened. Invite the person again.'));
  END IF;
  IF g.status = p_status THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'That is already the identity status.'));
  END IF;
  before := public.external_identity_row(p_user);
  UPDATE public.external_identities SET status = p_status,
         ended_at = CASE WHEN p_status = 'revoked' THEN now() ELSE ended_at END,
         ended_by = CASE WHEN p_status = 'revoked' THEN public.app_actor() ELSE ended_by END,
         end_reason = CASE WHEN p_status = 'revoked' THEN btrim(p_reason) ELSE end_reason END
   WHERE user_id = p_user;
  IF p_status <> 'active' THEN
    UPDATE public.user_sessions SET revoked_at = now(), revoked_by = public.app_actor(),
           revoke_reason = 'external identity ' || p_status || ' (12708): ' || btrim(p_reason)
     WHERE user_id = p_user AND revoked_at IS NULL;
    UPDATE public.external_assignments SET state = CASE WHEN p_status = 'revoked' THEN 'closed' ELSE 'locked' END,
           locked_at = now(), lock_reason = 'identity_' || p_status, updated_at = now()
     WHERE user_id = p_user AND state IN ('pending', 'open');
  END IF;
  PERFORM public.log_audit_write('external_identity_' || p_status, 'user', p_user::text, before,
    public.external_identity_row(p_user), btrim(p_reason));
  RETURN public.external_identity_row(p_user);
END $$;

CREATE OR REPLACE FUNCTION external_assignment_row(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', a.id, 'user_id', a.user_id, 'display_name', u.display_name,
    'party_id', a.party_id, 'party_name', p.name, 'task_id', a.task_id,
    'procurement_record_id', a.procurement_record_id,
    'po_wo_no', (SELECT pr.po_wo_no FROM public.external_procurement_order(a.procurement_record_id) pr),
    'order_status', (SELECT pr.order_status FROM public.external_procurement_order(a.procurement_record_id) pr),
    'task_state', (SELECT t.state::text FROM public.task_instances t WHERE t.id = a.task_id),
    'task_actual_start', (SELECT t.actual_start FROM public.task_instances t WHERE t.id = a.task_id),
    'work_started', public.external_assignment_work_started(a.id),
    'state', a.state, 'valid_from', a.valid_from, 'valid_to', a.valid_to,
    'opened_at', a.opened_at, 'locked_at', a.locked_at, 'lock_reason', a.lock_reason,
    'created_at', a.created_at)
  FROM public.external_assignments a
  JOIN public.users u ON u.id = a.user_id
  JOIN public.external_parties p ON p.id = a.party_id
  WHERE a.id = p_id
$$;

CREATE OR REPLACE FUNCTION external_gateway_assignments() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE x uuid;
BEGIN
  PERFORM public.external_gateway_require_admin();
  FOR x IN SELECT id FROM public.external_assignments WHERE state IN ('pending', 'open') LOOP
    PERFORM public.external_assignment_refresh(x, 'admin list');
  END LOOP;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(public.external_assignment_row(y.id) ORDER BY y.created_at DESC)
    FROM (SELECT id, created_at FROM public.external_assignments ORDER BY created_at DESC LIMIT 500) y), '[]'::jsonb));
END $$;

-- Assign a task and/or its PO/WO order. The party must own both: task.external_party_id (or
-- the order team party) and order.party_id (or its team party) must be the identity company.
-- Creating the assignment never opens access by itself: external_assignment_refresh opens it
-- only once work actually started, so an order-only assignment on a live PO/WO with no
-- started task is created pending and stays invisible to the external user.
CREATE OR REPLACE FUNCTION external_gateway_assignment_create(p_user uuid, p_task uuid, p_order uuid,
  p_days integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := public.external_gateway_cfg(); g public.external_identities%ROWTYPE;
        days int; a public.external_assignments%ROWTYPE; task_party uuid; order_party uuid;
BEGIN
  PERFORM public.external_gateway_require_admin();
  PERFORM public.calc_require_reason(p_reason);
  IF NOT (c ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The contractors/vendors gateway is switched off (Settings > Security).'));
  END IF;
  SELECT * INTO g FROM public.external_identities WHERE user_id = p_user;
  IF NOT FOUND OR g.status <> 'active' THEN
    PERFORM public.wfe_err1('/user_id', 'invalid', 'Name an active external identity.');
  END IF;
  IF p_task IS NULL AND p_order IS NULL THEN
    PERFORM public.wfe_err1('/task_id', 'required', 'Name a task, a PO/WO order, or both.');
  END IF;
  days := coalesce(p_days, (c ->> 'default_assignment_days')::int);
  IF days NOT BETWEEN 1 AND (c ->> 'max_assignment_days')::int THEN
    PERFORM public.wfe_err1('/days', 'invalid', 'days is 1 to max_assignment_days.');
  END IF;
  IF p_task IS NOT NULL THEN
    SELECT t.external_party_id INTO task_party FROM public.task_instances t WHERE t.id = p_task;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF task_party IS DISTINCT FROM g.party_id THEN
      PERFORM public.wfe_err1('/task_id', 'invalid', 'The task does not belong to the identity company in the contractors register.');
    END IF;
  END IF;
  IF p_order IS NOT NULL THEN
    SELECT coalesce(pr.party_id, et.party_id) INTO order_party
    FROM public.external_procurement_order(p_order) pr
    LEFT JOIN public.external_teams et ON et.id = pr.team_id;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF order_party IS DISTINCT FROM g.party_id THEN
      PERFORM public.wfe_err1('/procurement_record_id', 'invalid', 'The PO/WO order does not belong to the identity company in the contractors register.');
    END IF;
    IF p_task IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.external_procurement_order(p_order) pr
        JOIN public.task_instances t ON t.site_id = pr.site_id
        WHERE t.id = p_task) THEN
      PERFORM public.wfe_err1('/procurement_record_id', 'invalid', 'The PO/WO order and the task are not on the same site.');
    END IF;
  END IF;
  INSERT INTO public.external_assignments (user_id, party_id, task_id, procurement_record_id, valid_to, created_by)
  VALUES (p_user, g.party_id, p_task, p_order, now() + make_interval(days => days), public.app_actor())
  RETURNING * INTO a;
  PERFORM public.external_assignment_refresh(a.id, 'created');
  PERFORM public.log_audit_write('external_assignment_created', 'external_assignment', a.id::text, NULL,
    public.external_assignment_row(a.id), btrim(p_reason));
  RETURN public.external_assignment_row(a.id);
END $$;

CREATE OR REPLACE FUNCTION external_gateway_assignment_lock(p_id uuid, p_close boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a public.external_assignments%ROWTYPE; before jsonb;
BEGIN
  PERFORM public.external_gateway_require_admin();
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO a FROM public.external_assignments WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF a.state = 'closed' OR (a.state = 'locked' AND NOT coalesce(p_close, false)) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The assignment is already ' || a.state || '.'));
  END IF;
  before := public.external_assignment_row(p_id);
  UPDATE public.external_assignments SET state = CASE WHEN coalesce(p_close, false) THEN 'closed' ELSE 'locked' END,
         locked_at = now(), lock_reason = 'admin: ' || btrim(p_reason), updated_at = now() WHERE id = p_id;
  PERFORM public.log_audit_write('external_assignment_' || CASE WHEN coalesce(p_close, false) THEN 'closed' ELSE 'locked' END,
    'external_assignment', p_id::text, before, public.external_assignment_row(p_id), btrim(p_reason));
  RETURN public.external_assignment_row(p_id);
END $$;

-- For the session guard: is this signed-in user external, and may the gateway run at all.
CREATE OR REPLACE FUNCTION external_session_state(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('kind', g.kind, 'role_code', g.role_code, 'status', g.status,
           'party_id', g.party_id, 'enabled', (public.external_gateway_cfg() ->> 'enabled')::boolean)
  FROM public.external_identities g WHERE g.user_id = p_user
$$;

-- The external user's own view: only live open assignments, nothing else exists for them.
CREATE OR REPLACE FUNCTION external_my_tasks() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); g public.external_identities%ROWTYPE; x uuid;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO g FROM public.external_identities WHERE user_id = me;
  IF NOT FOUND OR g.status <> 'active' OR NOT (public.external_gateway_cfg() ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The contractors/vendors gateway is not open for this account.'));
  END IF;
  FOR x IN SELECT id FROM public.external_assignments WHERE user_id = me AND state IN ('pending', 'open') LOOP
    PERFORM public.external_assignment_refresh(x, 'my tasks');
  END LOOP;
  RETURN jsonb_build_object(
    'identity', public.external_identity_row(me),
    'items', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'assignment_id', a.id, 'state', a.state, 'valid_to', a.valid_to,
        'task_id', a.task_id, 'task_state', t.state::text, 'actual_start', t.actual_start,
        'planned_date', t.planned_date, 'due_date', t.due_date, 'site_id', t.site_id,
        'procurement_record_id', a.procurement_record_id, 'po_wo_no', pr.po_wo_no,
        'order_status', pr.order_status, 'scope', pr.scope)
        ORDER BY a.created_at DESC)
      FROM public.external_assignments a
      LEFT JOIN public.task_instances t ON t.id = a.task_id
      LEFT JOIN LATERAL public.external_procurement_order(a.procurement_record_id) pr ON true
      WHERE a.user_id = me AND a.state = 'open' AND a.valid_to > now()), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION external_my_task(p_task uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); a public.external_assignments%ROWTYPE;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO a FROM public.external_assignments
   WHERE user_id = me AND task_id = p_task AND state IN ('pending', 'open')
   ORDER BY created_at DESC LIMIT 1;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF public.external_assignment_refresh(a.id, 'my task') <> 'open' THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object(
    'assignment', public.external_assignment_row(a.id),
    'task', (SELECT jsonb_build_object('id', t.id, 'state', t.state::text, 'site_id', t.site_id,
              'region_id', t.region_id, 'actual_start', t.actual_start, 'planned_date', t.planned_date,
              'due_date', t.due_date, 'values', coalesce(t.values, '{}'::jsonb))
             FROM public.task_instances t WHERE t.id = p_task),
    'submissions', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', s.id, 'note', s.note,
               'progress_percent', s.progress_percent, 'created_at', s.created_at) ORDER BY s.created_at DESC)
      FROM public.external_submissions s WHERE s.assignment_id = a.id), '[]'::jsonb));
END $$;

-- Level-1 entry by the contractor team leader on an open assigned task. A supplier viewer
-- (read only) and any unassigned, pending or locked task are refused; internal review and
-- approval remain with internal holders.
CREATE OR REPLACE FUNCTION external_my_submit(p_task uuid, p_note text, p_progress integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); g public.external_identities%ROWTYPE;
        a public.external_assignments%ROWTYPE; s public.external_submissions%ROWTYPE;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO g FROM public.external_identities WHERE user_id = me;
  IF NOT FOUND OR g.status <> 'active' OR NOT (public.external_gateway_cfg() ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The contractors/vendors gateway is not open for this account.'));
  END IF;
  IF g.role_code <> 'CONTRACTOR_TEAM_LEADER' THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'A supplier viewer is read only.'));
  END IF;
  IF p_note IS NULL OR char_length(btrim(p_note)) NOT BETWEEN 3 AND 4000 THEN
    PERFORM public.wfe_err1('/note', 'invalid', 'note is 3 to 4000 characters.');
  END IF;
  IF p_progress IS NOT NULL AND p_progress NOT BETWEEN 0 AND 100 THEN
    PERFORM public.wfe_err1('/progress_percent', 'invalid', 'progress_percent is 0 to 100.');
  END IF;
  SELECT * INTO a FROM public.external_assignments
   WHERE user_id = me AND task_id = p_task AND state IN ('pending', 'open')
   ORDER BY created_at DESC LIMIT 1;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF public.external_assignment_refresh(a.id, 'submit') <> 'open' THEN PERFORM public.wf_err('not_found'); END IF;
  INSERT INTO public.external_submissions (assignment_id, user_id, task_id, note, progress_percent)
  VALUES (a.id, me, p_task, btrim(p_note), p_progress) RETURNING * INTO s;
  PERFORM public.log_audit_write('external_submission_created', 'task', p_task::text, NULL,
    jsonb_build_object('assignment_id', a.id, 'submission_id', s.id, 'progress_percent', p_progress),
    'contractor team leader level-1 entry (12708)');
  RETURN jsonb_build_object('id', s.id, 'assignment_id', a.id, 'task_id', p_task,
    'note', s.note, 'progress_percent', s.progress_percent, 'created_at', s.created_at);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Data reset KEEP + ownership/grants
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE def text; marker text := '''guest_accounts'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('external_identities' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no guest_accounts row to patch'; END IF;
    EXECUTE replace(def, marker, marker || '''external_identities'', ''external_invitations'', ''external_assignments'', ''external_submissions'', ');
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
      'external_gateway_cfg()', 'external_gateway_modules(text)', 'external_gateway_role_kind(text)',
      'external_gateway_guarded()', 'external_role_guard()', 'external_profile_guard()',
      'external_assignment_guard()', 'external_assignment_child_guard()', 'external_target_guard()',
      'external_mfa_guard()', 'external_order_dead(text)', 'external_task_openable(uuid)',
      'external_procurement_order(uuid)',
      'external_assignment_work_started(uuid)',
      'external_assignment_refresh(uuid,text)', 'external_lifecycle_trigger()',
      'external_invitation_accepted()', 'external_gateway_require_admin()',
      'external_gateway_state()', 'external_gateway_set_setting(boolean,integer,integer,integer,text,integer)',
      'external_identity_row(uuid)', 'external_gateway_identities()', 'external_invitation_row(uuid)',
      'external_gateway_invitations()', 'external_gateway_invite_record(uuid,uuid,text,text)',
      'external_gateway_invite_revoke(uuid,text)', 'external_gateway_identity_set(uuid,text,text)',
      'external_assignment_row(uuid)', 'external_gateway_assignments()',
      'external_gateway_assignment_create(uuid,uuid,uuid,integer,text)',
      'external_gateway_assignment_lock(uuid,boolean,text)', 'external_session_state(uuid)',
      'external_my_tasks()', 'external_my_task(uuid)', 'external_my_submit(uuid,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
    FOREACH f IN ARRAY ARRAY[
        'external_gateway_state()', 'external_gateway_set_setting(boolean,integer,integer,integer,text,integer)',
        'external_gateway_identities()', 'external_gateway_invitations()',
        'external_gateway_invite_record(uuid,uuid,text,text)', 'external_gateway_invite_revoke(uuid,text)',
        'external_gateway_identity_set(uuid,text,text)', 'external_gateway_assignments()',
        'external_gateway_assignment_create(uuid,uuid,uuid,integer,text)',
        'external_gateway_assignment_lock(uuid,boolean,text)', 'external_session_state(uuid)',
        'external_my_tasks()', 'external_my_task(uuid)', 'external_my_submit(uuid,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %s', f,
        (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
    END LOOP;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('external_gateway_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'security.external_gateway', 'enabled', false, 'invite_ttl_hours', 48,
          'tables', jsonb_build_array('external_identities', 'external_invitations', 'external_assignments', 'external_submissions'),
          'roles', jsonb_build_array('CONTRACTOR_TEAM_LEADER', 'SUPPLIER_VIEWER'),
          'isolation_source', 'external_assignments', 'require_mfa', true),
        'Contractors/vendors gateway carrier 1 (migration 12708): external identity bound to the contractors register, off by default.');
