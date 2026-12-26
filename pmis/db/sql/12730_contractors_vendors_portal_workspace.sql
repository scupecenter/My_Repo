-- 12730_contractors_vendors_portal_workspace (carrier 2, 2026-12-24): the one
-- task workspace of contractors/vendors on the existing web app and the
-- existing Android/iOS mobile shell. One sign-in, no internal/external
-- selector and no second app: the account itself decides (external_portal_members
-- binds a user to exactly one external party; the web and mobile shells route
-- a bound account to this workspace automatically). Carrier 1 (gateway:
-- invitation/onboarding) writes the same membership table; this carrier owns
-- the workspace only and duplicates no engine:
--   tasks      = task_instances where external_party_id = the member's party
--                AND the signed-in user holds a live external_assignments row
--                (carrier 1, 12708) for that task, or for a live PO/WO order
--                on the task site, AND work has actually started (the task
--                actual_start is set in an open state; a live PO/WO alone
--                never opens access, exactly as in 12708). Company
--                membership alone shows nothing: a same-company user with
--                no assignment, or before the actual start, sees no task,
--                document, proposal or related record of the company.
--                baseline_date is read-only here and is never written by a
--                proposal or by its approval;
--   dates      = actual/forecast proposals that enter internal approval and,
--                when approved, write actual_start/actual_date and the
--                forecast (planned_start/planned_date) only;
--   documents  = the existing documents engine (document_slots/document_files,
--                storage scan/quarantine, EXIF capture date, media_geo GPS,
--                versions and sha256). The portal adds one attach door because
--                doc_attach_file's holder/region gate is internal-only; the
--                bytes still go through StorageService.put (clamd scan before
--                store, pending_rescan quarantine blocks every download);
--   related    = EntityRelated only (company anchor), classified in the API;
--   offline    = the existing mobile queue; a flush is refused server-side
--                after the company is suspended, the PO/WO has ended, or
--                no live started assignment covers the queued action.
-- Everything is OFF until a System Admin activates it in Settings
-- (contractors_portal.enabled and each feature switch default false).
-- IPC/RFI/submittal have no register in the live catalogue (verified
-- 2026-12-24): their switches exist, default off, and IPC stays a separate
-- later carrier so it never blocks this portal.
-- Mirror: apps/api/prisma/migrations/12730_contractors_vendors_portal_workspace/migration.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

-- ------------------------------------------------------------------ tables
CREATE TABLE IF NOT EXISTS public.external_portal_members (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  party_id uuid NOT NULL REFERENCES public.external_parties(id) ON DELETE RESTRICT,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'company_admin')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1)
);
CREATE INDEX IF NOT EXISTS external_portal_members_party_idx
  ON public.external_portal_members (party_id, status);

CREATE TABLE IF NOT EXISTS public.external_portal_companies (
  party_id uuid PRIMARY KEY REFERENCES public.external_parties(id) ON DELETE RESTRICT,
  suspended_at timestamptz,
  suspended_by uuid REFERENCES public.users(id),
  suspension_reason text CHECK (suspension_reason IS NULL OR char_length(btrim(suspension_reason)) BETWEEN 3 AND 1000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  CHECK ((suspended_at IS NULL) = (suspension_reason IS NULL))
);

CREATE TABLE IF NOT EXISTS public.external_portal_date_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL REFERENCES public.task_instances(id) ON DELETE CASCADE,
  party_id uuid NOT NULL REFERENCES public.external_parties(id) ON DELETE RESTRICT,
  proposed_by uuid NOT NULL REFERENCES public.users(id),
  actual_start date,
  actual_date date,
  forecast_start date,
  forecast_date date,
  note text CHECK (note IS NULL OR char_length(note) <= 1000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')),
  decided_by uuid REFERENCES public.users(id),
  decided_at timestamptz,
  decision_note text CHECK (decision_note IS NULL OR char_length(decision_note) <= 1000),
  baseline_date_snapshot date,
  created_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  CHECK (actual_start IS NOT NULL OR actual_date IS NOT NULL OR forecast_start IS NOT NULL OR forecast_date IS NOT NULL),
  CHECK (actual_start IS NULL OR actual_date IS NULL OR actual_date >= actual_start),
  CHECK (forecast_start IS NULL OR forecast_date IS NULL OR forecast_date >= forecast_start),
  CHECK ((status = 'pending') = (decided_at IS NULL))
);
CREATE INDEX IF NOT EXISTS external_portal_date_requests_party_idx
  ON public.external_portal_date_requests (party_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS external_portal_date_requests_task_idx
  ON public.external_portal_date_requests (task_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.external_portal_download_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  file_id uuid NOT NULL REFERENCES public.document_files(id) ON DELETE CASCADE,
  party_id uuid NOT NULL REFERENCES public.external_parties(id) ON DELETE RESTRICT,
  issued_to uuid NOT NULL REFERENCES public.users(id),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  last_used_at timestamptz,
  use_count integer NOT NULL DEFAULT 0 CHECK (use_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS external_portal_links_party_idx
  ON public.external_portal_download_links (party_id, expires_at);

CREATE TABLE IF NOT EXISTS public.external_portal_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  party_id uuid REFERENCES public.external_parties(id),
  actor_id uuid REFERENCES public.users(id),
  action text NOT NULL CHECK (char_length(action) BETWEEN 1 AND 80),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detail) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS external_portal_audit_party_idx
  ON public.external_portal_audit (party_id, created_at DESC);

-- Closed to the app role (RLS forced, definer policy only), like 12703.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['external_portal_members', 'external_portal_companies',
                           'external_portal_date_requests', 'external_portal_download_links',
                           'external_portal_audit'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_definer ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_definer ON public.%I TO pmis_definer, pmis_reset_owner USING (true) WITH CHECK (true)', t);
    -- The reset role's right on the classified KEEP tables, granted in the
    -- migration that classified them (the 12708 pattern).
    EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO pmis_reset_owner', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM %s', t,
        (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('DROP POLICY IF EXISTS rls_sham_definer ON public.%I', t);
      EXECUTE format('CREATE POLICY rls_sham_definer ON public.%I TO sham_definer USING (true) WITH CHECK (true)', t);
    END IF;
  END LOOP;
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON public.external_portal_members, public.external_portal_companies, public.external_portal_date_requests, public.external_portal_download_links TO pmis_definer';
  EXECUTE 'GRANT SELECT, INSERT ON public.external_portal_audit TO pmis_definer';
  EXECUTE 'GRANT USAGE, SELECT ON SEQUENCE public.external_portal_audit_id_seq TO pmis_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON public.external_portal_members, public.external_portal_companies, public.external_portal_date_requests, public.external_portal_download_links TO sham_definer';
    EXECUTE 'GRANT SELECT, INSERT ON public.external_portal_audit TO sham_definer';
    EXECUTE 'GRANT USAGE, SELECT ON SEQUENCE public.external_portal_audit_id_seq TO sham_definer';
  END IF;
END $$;

-- ------------------------------------------------------------------ settings (all OFF until activation)
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('contractors_portal',
        '{"enabled": false, "tasks_enabled": false, "date_proposals_enabled": false, "documents_enabled": false, "related_enabled": false, "offline_enabled": false, "signed_links_enabled": false, "notify_enabled": false, "require_gps_for_photos": false, "ipc_enabled": false, "rfi_enabled": false, "submittal_enabled": false, "signed_link_ttl_minutes": 15, "max_tasks": 500}'::jsonb,
        '12730: contractors/vendors portal workspace switches. All off until a System Admin activates the portal and each feature; IPC/RFI/submittal stay off until their registers exist (IPC is a separate later carrier).',
        now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.contractors_portal_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  -- grant-gate: a signed-in actor reads the effective portal switches (no data rows).
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'contractors_portal';
  RETURN '{"enabled": false, "tasks_enabled": false, "date_proposals_enabled": false, "documents_enabled": false, "related_enabled": false, "offline_enabled": false, "signed_links_enabled": false, "notify_enabled": false, "require_gps_for_photos": false, "ipc_enabled": false, "rfi_enabled": false, "submittal_enabled": false, "signed_link_ttl_minutes": 15, "max_tasks": 500}'::jsonb
         || coalesce(v, '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.contractors_portal_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  -- grant-gate: any signed-in user reads the settings with version and can_edit.
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'contractors_portal';
  RETURN public.contractors_portal_cfg() || jsonb_build_object(
    'updated_at', s.updated_at, 'updated_by', s.updated_by,
    'version', public.settings_etag('contractors_portal'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

DROP TRIGGER IF EXISTS b_settings_contractors_portal ON public.settings;
DROP TRIGGER IF EXISTS b_settings_contractors_portal_update ON public.settings;
DROP TRIGGER IF EXISTS b_settings_contractors_portal_delete ON public.settings;
CREATE TRIGGER b_settings_contractors_portal BEFORE INSERT ON public.settings FOR EACH ROW
  WHEN (NEW.key = 'contractors_portal') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_contractors_portal_update BEFORE UPDATE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'contractors_portal' OR NEW.key = 'contractors_portal') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_contractors_portal_delete BEFORE DELETE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'contractors_portal') EXECUTE FUNCTION public.settings_guarded_keys();

DO $$ BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at)
    VALUES ('contractors_portal', 'contractors', 'object', '{"enabled": false}'::jsonb,
            'admin_save_setting', '/admin/settings/contractors',
            'Contractors/vendors portal workspace switches, signed-link TTL and task cap; all off until activation (12730).',
            '12730', now())
    ON CONFLICT (key) DO UPDATE SET owner_door = EXCLUDED.owner_door, screen = EXCLUDED.screen,
      description = EXCLUDED.description, updated_at = now();
  END IF;
END $$;

-- ------------------------------------------------------------------ identity
-- The one identity read of the workspace: who the signed-in account is in the
-- portal (null for staff). Suspension of the member or of the whole company
-- is reported, never hidden, so shells route to a suspended notice and every
-- write door below refuses.
CREATE OR REPLACE FUNCTION public.portal_me() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); m public.external_portal_members; c public.external_portal_companies; p public.external_parties;
BEGIN
  -- grant-gate: the signed-in account reads only its own portal binding.
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO m FROM public.external_portal_members WHERE user_id = a;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO p FROM public.external_parties WHERE id = m.party_id;
  SELECT * INTO c FROM public.external_portal_companies WHERE party_id = m.party_id;
  RETURN jsonb_build_object(
    'party_id', m.party_id, 'party_name', p.name, 'party_type', p.type, 'party_active', p.is_active,
    'role', m.role, 'member_status', m.status,
    'company_suspended', c.suspended_at IS NOT NULL,
    'suspended_at', c.suspended_at, 'suspension_reason', c.suspension_reason,
    'portal_enabled', coalesce((public.contractors_portal_cfg() ->> 'enabled')::boolean, false));
END $$;

-- Internal guard shared by the write doors: an active member of an active,
-- unsuspended company while the portal is on. Returns the member row.
CREATE OR REPLACE FUNCTION public.portal_require_member() RETURNS public.external_portal_members
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); m public.external_portal_members; c public.external_portal_companies; p public.external_parties;
BEGIN
  -- grant-gate: internal helper of the portal doors; the actor is the member.
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce((public.contractors_portal_cfg() ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The contractors/vendors portal is switched off.'));
  END IF;
  SELECT * INTO m FROM public.external_portal_members WHERE user_id = a;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF m.status <> 'active' THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Your portal access is suspended.'));
  END IF;
  SELECT * INTO p FROM public.external_parties WHERE id = m.party_id;
  IF NOT p.is_active THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Your company is inactive.'));
  END IF;
  SELECT * INTO c FROM public.external_portal_companies WHERE party_id = m.party_id;
  IF c.suspended_at IS NOT NULL THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Your company is suspended from the portal.'));
  END IF;
  -- Latch the carrier 1 lifecycle before any door reads visibility: a
  -- closed/suspended/cancelled PO/WO locks the assignment terminally here
  -- (external_assignment_refresh, 12708), so a later revived order never
  -- reopens the workspace. The live predicates below then read the
  -- refreshed state, exactly as the carrier 1 reads do.
  PERFORM public.external_assignment_refresh(x.id, 'portal door')
    FROM public.external_assignments x
   WHERE x.user_id = m.user_id AND x.party_id = m.party_id
     AND x.state IN ('pending', 'open');
  RETURN m;
END $$;

-- Is this account bound to a company in the portal (any status)? The session
-- guard uses it to exempt the account from pending-assignment and to confine
-- it to the portal routes; the write doors still refuse a suspended member.
CREATE OR REPLACE FUNCTION public.portal_member_of(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (SELECT 1 FROM public.external_portal_members WHERE user_id = p_user)
$$;

-- ------------------------------------------------------------------ isolation (12708 gate, applied here)
-- The one isolation predicate of the workspace, the same gate carrier 1
-- applies in external_my_tasks: company + a live assignment of THIS user +
-- work actually started. Membership of the company is never enough.
--   * the external identity (12708) is active and bound to this party, so a
--     portal-only binding with no identity, or a suspended identity whose
--     member row was re-activated by hand, reaches nothing;
--   * the assignment is this user's, for this party, pending/open (never
--     locked/closed), inside its validity window, and
--     external_assignment_work_started() holds (a task assignment needs its
--     own task started; an order-only PO/WO assignment needs a started task
--     of the same company on the order site -- a live PO/WO alone, with no
--     task actually started, never opens access);
--   * a named PO/WO order still belongs to this party (directly or through
--     its team) and is not closed/suspended/cancelled
--     (external_order_dead);
--   * the task itself belongs to this party and has actually started
--     (external_task_openable: actual_start set, open state), and it is the
--     assigned task or, for an order-only assignment, a started task of the
--     company on the order site.
-- The predicate reads the live rows, so withdrawing the actual start,
-- suspending the PO/WO or expiring the assignment closes the workspace at
-- once even if the assignment state row has not been refreshed yet.
-- The member/company half of the same gate, shared by the task/order
-- predicates below so the RLS self policies inherit it too: the portal is
-- on, this user is an ACTIVE member of THIS party, the party is active and
-- the company is not suspended from the portal. The write doors check the
-- same state in portal_require_member; without it here, a suspended member
-- or company would still satisfy the RLS policy through a live started
-- assignment alone.
CREATE OR REPLACE FUNCTION public.portal_member_gate(p_user uuid, p_party uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: internal isolation predicate of the portal doors and the
  -- portal RLS policies; it answers only for the signed-in actor
  -- (p_user must be app_actor()), so granting EXECUTE to the app role for
  -- policy evaluation can never probe another user's membership.
  IF p_user IS DISTINCT FROM public.app_actor() THEN RETURN false; END IF;
  RETURN coalesce((public.contractors_portal_cfg() ->> 'enabled')::boolean, false)
     AND EXISTS (SELECT 1 FROM public.external_portal_members m
                  JOIN public.external_parties p ON p.id = m.party_id AND p.is_active
                  LEFT JOIN public.external_portal_companies c ON c.party_id = m.party_id
                 WHERE m.user_id = p_user AND m.party_id = p_party
                   AND m.status = 'active' AND c.suspended_at IS NULL);
END $$;

CREATE OR REPLACE FUNCTION public.portal_task_visible(p_user uuid, p_party uuid, p_task uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: internal isolation predicate of the portal doors and the
  -- portal RLS policies; it answers only for the signed-in actor
  -- (p_user must be app_actor()), so granting EXECUTE to the app role for
  -- policy evaluation can never probe another user's assignments.
  IF p_user IS DISTINCT FROM public.app_actor() THEN RETURN false; END IF;
  IF NOT public.portal_member_gate(p_user, p_party) THEN RETURN false; END IF;
  RETURN EXISTS (
    SELECT 1
    FROM public.task_instances t
    JOIN public.external_identities g
      ON g.user_id = p_user AND g.party_id = p_party AND g.status = 'active'
    JOIN public.external_assignments a
      ON a.user_id = p_user AND a.party_id = p_party
     AND a.state IN ('pending', 'open')
     AND a.valid_from <= now() AND a.valid_to > now()
     AND public.external_assignment_work_started(a.id)
    LEFT JOIN LATERAL public.external_procurement_order(a.procurement_record_id) pr ON true
    LEFT JOIN public.external_teams et ON et.id = pr.team_id
    WHERE t.id = p_task
      AND t.external_party_id = p_party
      AND public.external_task_openable(t.id)
      AND (a.procurement_record_id IS NULL
           OR (pr.id IS NOT NULL
               AND coalesce(pr.party_id, et.party_id) = p_party
               AND NOT public.external_order_dead(pr.order_status)))
      AND (a.task_id = t.id
           OR (a.task_id IS NULL AND pr.site_id = t.site_id)));
END $$;

-- The same gate for one PO/WO order: this user, this party, a live
-- assignment naming the order, work actually started on it, the order
-- still the party's and not closed/suspended/cancelled.
CREATE OR REPLACE FUNCTION public.portal_order_visible(p_user uuid, p_party uuid, p_order uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: internal isolation predicate of the portal doors and the
  -- portal RLS policies; it answers only for the signed-in actor
  -- (p_user must be app_actor()), so granting EXECUTE to the app role for
  -- policy evaluation can never probe another user's assignments.
  IF p_user IS DISTINCT FROM public.app_actor() THEN RETURN false; END IF;
  IF NOT public.portal_member_gate(p_user, p_party) THEN RETURN false; END IF;
  RETURN EXISTS (
    SELECT 1
    FROM public.external_procurement_order(p_order) pr
    JOIN public.external_identities g
      ON g.user_id = p_user AND g.party_id = p_party AND g.status = 'active'
    JOIN public.external_assignments a
      ON a.user_id = p_user AND a.party_id = p_party
     AND a.procurement_record_id = pr.id
     AND a.state IN ('pending', 'open')
     AND a.valid_from <= now() AND a.valid_to > now()
     AND public.external_assignment_work_started(a.id)
    LEFT JOIN public.external_teams et ON et.id = pr.team_id
    WHERE pr.id = p_order
      AND coalesce(pr.party_id, et.party_id) = p_party
      AND NOT public.external_order_dead(pr.order_status));
END $$;

-- The same gate for one document file, through its slot's task.
CREATE OR REPLACE FUNCTION public.portal_file_visible(p_user uuid, p_party uuid, p_file uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: internal isolation predicate of the portal download doors
  -- and the portal RLS policies; it answers only for the signed-in actor
  -- (p_user must be app_actor()).
  IF p_user IS DISTINCT FROM public.app_actor() THEN RETURN false; END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.document_files f
    JOIN public.document_slots ds ON ds.id = f.slot_id
    WHERE f.id = p_file AND f.withdrawn_at IS NULL
      AND public.portal_task_visible(p_user, p_party, ds.task_id));
END $$;

-- The caller's visible scope, for the related-records read: only the tasks
-- and PO/WO orders the isolation predicate above opens for this user.
CREATE OR REPLACE FUNCTION public.portal_visible_scope() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m public.external_portal_members := public.portal_require_member();
BEGIN
  -- grant-gate: an active member reads only their own visible task/order
  -- ids (company + live assignment + work actually started); a member with
  -- no such assignment gets two empty lists, never the company's records.
  RETURN jsonb_build_object(
    'task_ids', coalesce((SELECT jsonb_agg(t.id ORDER BY t.id)
      FROM public.task_instances t
      WHERE t.external_party_id = m.party_id
        AND public.portal_task_visible(m.user_id, m.party_id, t.id)), '[]'::jsonb),
    'order_ids', coalesce((SELECT jsonb_agg(DISTINCT a.procurement_record_id)
      FROM public.external_assignments a
      WHERE a.user_id = m.user_id AND a.party_id = m.party_id
        AND a.procurement_record_id IS NOT NULL
        AND public.portal_order_visible(m.user_id, m.party_id, a.procurement_record_id)), '[]'::jsonb));
END $$;

-- Defence in depth at the RLS layer, like the 12708 self policies: the app
-- role holds no grant on these tables (revoked above, definer doors only),
-- and if a future door ever reads as the app role, a row is visible only
-- to its own user and only while the isolation predicate still opens its
-- task/file. No policy is created for the companies/audit tables: they
-- stay definer-only.
DO $$
DECLARE roles text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ') INTO roles
    FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app');
  IF roles IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS external_portal_members_self ON public.external_portal_members';
    EXECUTE format('CREATE POLICY external_portal_members_self ON public.external_portal_members FOR SELECT TO %s USING (user_id = public.app_actor())', roles);
    EXECUTE 'DROP POLICY IF EXISTS external_portal_date_requests_self ON public.external_portal_date_requests';
    EXECUTE format('CREATE POLICY external_portal_date_requests_self ON public.external_portal_date_requests FOR SELECT TO %s USING (proposed_by = public.app_actor() AND public.portal_task_visible(public.app_actor(), party_id, task_id))', roles);
    EXECUTE 'DROP POLICY IF EXISTS external_portal_links_self ON public.external_portal_download_links';
    EXECUTE format('CREATE POLICY external_portal_links_self ON public.external_portal_download_links FOR SELECT TO %s USING (issued_to = public.app_actor() AND public.portal_file_visible(public.app_actor(), party_id, file_id))', roles);
  END IF;
END $$;

-- ------------------------------------------------------------------ admin (internal)
CREATE OR REPLACE FUNCTION public.portal_admin_set_member(p_user uuid, p_party uuid, p_role text, p_status text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); m public.external_portal_members;
BEGIN
  -- grant-gate: a settings admin binds/suspends a portal account (carrier 1
  -- invitations land on the same table through this door).
  IF a IS NULL OR NOT (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL) THEN
    RAISE EXCEPTION 'settings admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_role NOT IN ('member', 'company_admin') OR p_status NOT IN ('active', 'suspended') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'Unknown role or status.')));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user) OR NOT EXISTS (SELECT 1 FROM public.external_parties WHERE id = p_party) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  INSERT INTO public.external_portal_members (user_id, party_id, role, status, created_by)
  VALUES (p_user, p_party, p_role, p_status, a)
  ON CONFLICT (user_id) DO UPDATE SET party_id = EXCLUDED.party_id, role = EXCLUDED.role,
    status = EXCLUDED.status, updated_at = now(), version = public.external_portal_members.version + 1
  RETURNING * INTO m;
  INSERT INTO public.external_portal_audit (party_id, actor_id, action, detail)
  VALUES (p_party, a, 'member_set', jsonb_build_object('user_id', p_user, 'role', p_role, 'status', p_status));
  RETURN jsonb_build_object('user_id', m.user_id, 'party_id', m.party_id, 'role', m.role, 'status', m.status, 'version', m.version);
END $$;

CREATE OR REPLACE FUNCTION public.portal_admin_set_company_suspension(p_party uuid, p_suspended boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); c public.external_portal_companies;
BEGIN
  -- grant-gate: a settings admin suspends/reactivates a whole company.
  -- Suspension takes effect at once: write doors refuse, signed links are
  -- refused at redemption and an offline flush is refused (portal_flush_guard).
  IF a IS NULL OR NOT (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL) THEN
    RAISE EXCEPTION 'settings admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_suspended AND char_length(btrim(coalesce(p_reason, ''))) < 3 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A suspension needs a reason.')));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.external_parties WHERE id = p_party) THEN PERFORM public.wf_err('not_found'); END IF;
  INSERT INTO public.external_portal_companies (party_id, suspended_at, suspended_by, suspension_reason)
  VALUES (p_party, CASE WHEN p_suspended THEN now() END, CASE WHEN p_suspended THEN a END,
          CASE WHEN p_suspended THEN btrim(p_reason) END)
  ON CONFLICT (party_id) DO UPDATE SET
    suspended_at = EXCLUDED.suspended_at, suspended_by = EXCLUDED.suspended_by,
    suspension_reason = EXCLUDED.suspension_reason, updated_at = now(),
    version = public.external_portal_companies.version + 1
  RETURNING * INTO c;
  IF p_suspended THEN
    UPDATE public.external_portal_download_links SET revoked_at = now()
     WHERE party_id = p_party AND revoked_at IS NULL;
  END IF;
  INSERT INTO public.external_portal_audit (party_id, actor_id, action, detail)
  VALUES (p_party, a, CASE WHEN p_suspended THEN 'company_suspended' ELSE 'company_reactivated' END,
          jsonb_build_object('reason', p_reason));
  RETURN jsonb_build_object('party_id', c.party_id, 'suspended', c.suspended_at IS NOT NULL,
                            'suspended_at', c.suspended_at, 'version', c.version);
END $$;

CREATE OR REPLACE FUNCTION public.portal_admin_members(p_party uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  -- grant-gate: a settings admin lists portal accounts.
  IF a IS NULL OR NOT (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL) THEN
    RAISE EXCEPTION 'settings admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'user_id', m.user_id, 'party_id', m.party_id, 'party_name', p.name, 'role', m.role,
      'status', m.status, 'company_suspended', c.suspended_at IS NOT NULL, 'version', m.version)
      ORDER BY p.name, m.user_id)
    FROM public.external_portal_members m
    JOIN public.external_parties p ON p.id = m.party_id
    LEFT JOIN public.external_portal_companies c ON c.party_id = m.party_id
    WHERE p_party IS NULL OR m.party_id = p_party), '[]'::jsonb);
END $$;

-- ------------------------------------------------------------------ tasks (mine only)
CREATE OR REPLACE FUNCTION public.portal_tasks() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m public.external_portal_members := public.portal_require_member(); cap int;
BEGIN
  -- grant-gate: an active member reads only the started tasks their own
  -- live assignment opens (company + assignment + actual work start); a
  -- same-company member with no assignment, or before the work started,
  -- reads an empty list, never the company's tasks.
  IF NOT coalesce((public.contractors_portal_cfg() ->> 'tasks_enabled')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Portal tasks are switched off.'));
  END IF;
  cap := least(greatest(coalesce((public.contractors_portal_cfg() ->> 'max_tasks')::int, 500), 1), 2000);
  RETURN coalesce((SELECT jsonb_agg(x ORDER BY x ->> 'site_code', x ->> 'task_code') FROM (
    SELECT jsonb_build_object(
      'id', t.id, 'site_id', t.site_id, 'site_code', s.site_code, 'site_name', s.name,
      'task_code', d.code, 'task_name_en', d.name_en, 'task_name_ar', d.name_ar,
      'state', t.state, 'baseline_date', t.baseline_date,
      'planned_start', t.planned_start, 'planned_date', t.planned_date,
      'actual_start', t.actual_start, 'actual_date', t.actual_date,
      'due_date', t.due_date, 'version', t.version) AS x
    FROM public.task_instances t
    JOIN public.task_definitions d ON d.id = t.task_def_id
    JOIN public.sites s ON s.id = t.site_id
    WHERE t.external_party_id = m.party_id
      AND public.portal_task_visible(m.user_id, m.party_id, t.id)
    ORDER BY s.site_code, d.code
    LIMIT cap) q), '[]'::jsonb);
END $$;

-- ------------------------------------------------------------------ date proposals
CREATE OR REPLACE FUNCTION public.portal_proposal_json(p public.external_portal_date_requests) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'task_id', p.task_id, 'party_id', p.party_id,
    'proposed_by', p.proposed_by, 'actual_start', p.actual_start, 'actual_date', p.actual_date,
    'forecast_start', p.forecast_start, 'forecast_date', p.forecast_date, 'note', p.note,
    'status', p.status, 'decided_by', p.decided_by, 'decided_at', p.decided_at,
    'decision_note', p.decision_note, 'baseline_date', p.baseline_date_snapshot,
    'created_at', p.created_at, 'version', p.version)
$$;

CREATE OR REPLACE FUNCTION public.portal_propose_dates(p_task uuid, p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m public.external_portal_members := public.portal_require_member();
        t public.task_instances; pr public.external_portal_date_requests;
BEGIN
  -- grant-gate: an active member proposes actual/forecast dates only for a
  -- task their own live assignment opens after work actually started
  -- (portal_task_visible); any other task of the company answers not_found,
  -- exactly like a foreign task. The proposal never writes the task; baseline_date
  -- is snapshotted for the approver and is never overwritten.
  IF NOT coalesce((public.contractors_portal_cfg() ->> 'date_proposals_enabled')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Portal date proposals are switched off.'));
  END IF;
  SELECT * INTO t FROM public.task_instances WHERE id = p_task AND external_party_id = m.party_id
    AND public.portal_task_visible(m.user_id, m.party_id, id);
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  INSERT INTO public.external_portal_date_requests
    (task_id, party_id, proposed_by, actual_start, actual_date, forecast_start, forecast_date, note, baseline_date_snapshot)
  VALUES (p_task, m.party_id, m.user_id,
          nullif(p_body ->> 'actual_start', '')::date, nullif(p_body ->> 'actual_date', '')::date,
          nullif(p_body ->> 'forecast_start', '')::date, nullif(p_body ->> 'forecast_date', '')::date,
          nullif(btrim(coalesce(p_body ->> 'note', '')), ''), t.baseline_date)
  RETURNING * INTO pr;
  INSERT INTO public.external_portal_audit (party_id, actor_id, action, detail)
  VALUES (m.party_id, m.user_id, 'date_proposal_created',
          jsonb_build_object('proposal_id', pr.id, 'task_id', p_task));
  RETURN public.portal_proposal_json(pr);
END $$;

CREATE OR REPLACE FUNCTION public.portal_my_proposals() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m public.external_portal_members := public.portal_require_member();
BEGIN
  -- grant-gate: an active member reads only their own proposals, and only
  -- while the task is still opened for them by a live started assignment.
  RETURN coalesce((SELECT jsonb_agg(public.portal_proposal_json(p) ORDER BY p.created_at DESC)
    FROM public.external_portal_date_requests p
    WHERE p.party_id = m.party_id AND p.proposed_by = m.user_id
      AND public.portal_task_visible(m.user_id, m.party_id, p.task_id)), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.portal_admin_proposals(p_status text DEFAULT 'pending') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  -- grant-gate: internal approval queue. The API checks the Contractors or
  -- Procurement edit right; the door refuses a portal member of any company
  -- (no self-approval path) and a caller without that module right.
  IF a IS NULL OR EXISTS (SELECT 1 FROM public.external_portal_members WHERE user_id = a) THEN
    RAISE EXCEPTION 'internal approver only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(public.portal_proposal_json(p) ||
      jsonb_build_object('party_name', ep.name, 'task_code', d.code, 'site_code', s.site_code,
                         'current_baseline_date', t.baseline_date, 'current_actual_start', t.actual_start,
                         'current_actual_date', t.actual_date, 'current_planned_start', t.planned_start,
                         'current_planned_date', t.planned_date)
      ORDER BY p.created_at)
    FROM public.external_portal_date_requests p
    JOIN public.external_parties ep ON ep.id = p.party_id
    JOIN public.task_instances t ON t.id = p.task_id
    JOIN public.task_definitions d ON d.id = t.task_def_id
    JOIN public.sites s ON s.id = t.site_id
    WHERE p_status IS NULL OR p.status = p_status), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.portal_decide_proposal(p_id uuid, p_approve boolean, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); pr public.external_portal_date_requests; base_before date;
BEGIN
  -- grant-gate: internal approval (API checks Contractors/Procurement edit);
  -- a portal member never decides, and approval writes actual/forecast only:
  -- baseline_date is asserted unchanged inside the same transaction.
  IF a IS NULL OR EXISTS (SELECT 1 FROM public.external_portal_members WHERE user_id = a) THEN
    RAISE EXCEPTION 'internal approver only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO pr FROM public.external_portal_date_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF pr.status <> 'pending' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This proposal was already decided.'));
  END IF;
  IF p_approve THEN
    SELECT baseline_date INTO base_before FROM public.task_instances WHERE id = pr.task_id FOR UPDATE;
    UPDATE public.task_instances SET
      actual_start = coalesce(pr.actual_start, actual_start),
      actual_date = coalesce(pr.actual_date, actual_date),
      planned_start = coalesce(pr.forecast_start, planned_start),
      planned_date = coalesce(pr.forecast_date, planned_date),
      version = version + 1, updated_at = now()
    WHERE id = pr.task_id AND external_party_id = pr.party_id;
    IF (SELECT baseline_date FROM public.task_instances WHERE id = pr.task_id) IS DISTINCT FROM base_before THEN
      RAISE EXCEPTION 'baseline_date must never change from a portal proposal' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  UPDATE public.external_portal_date_requests SET
    status = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
    decided_by = a, decided_at = now(), decision_note = nullif(btrim(coalesce(p_note, '')), ''),
    version = version + 1
  WHERE id = p_id RETURNING * INTO pr;
  INSERT INTO public.external_portal_audit (party_id, actor_id, action, detail)
  VALUES (pr.party_id, a, CASE WHEN p_approve THEN 'date_proposal_approved' ELSE 'date_proposal_rejected' END,
          jsonb_build_object('proposal_id', pr.id, 'task_id', pr.task_id, 'proposed_by', pr.proposed_by));
  RETURN public.portal_proposal_json(pr);
END $$;

-- ------------------------------------------------------------------ documents (existing engine)
CREATE OR REPLACE FUNCTION public.portal_task_documents(p_task uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m public.external_portal_members := public.portal_require_member();
BEGIN
  -- grant-gate: an active member reads the document slots/files only of a
  -- task their own live assignment opens after work actually started
  -- (portal_task_visible), with version, sha256, EXIF capture date, GPS point and
  -- scan state. A quarantined (pending_rescan) or infected file is listed as
  -- such and can never be downloaded (storage gate + link redemption).
  IF NOT coalesce((public.contractors_portal_cfg() ->> 'documents_enabled')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Portal documents are switched off.'));
  END IF;
  IF NOT public.portal_task_visible(m.user_id, m.party_id, p_task) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  RETURN coalesce((SELECT jsonb_agg(slot ORDER BY slot ->> 'doc_code') FROM (
    SELECT jsonb_build_object(
      'id', ds.id, 'doc_code', dt.code, 'name_en', dt.name_en, 'name_ar', dt.name_ar,
      'kind', dt.kind, 'status', ds.status, 'formats', dt.formats, 'max_size_mb', dt.max_size_mb,
      'min_files', dt.min_files, 'max_files', dt.max_files,
      'files', coalesce((SELECT jsonb_agg(jsonb_build_object(
          'id', f.id, 'file_group_id', f.file_group_id, 'version', f.version, 'is_current', f.is_current,
          'original_name', f.original_name, 'mime_type', f.mime_type, 'size_bytes', f.size_bytes,
          'sha256', f.sha256, 'uploaded_by', f.uploaded_by, 'uploaded_at', f.uploaded_at,
          'capture_date', f.capture_date, 'unknown_capture_date', f.unknown_capture_date,
          'scan_status', coalesce((SELECT scan_status FROM public.stored_object_meta WHERE storage_key = f.storage_key), 'legacy'),
          'gps', (SELECT jsonb_build_object('lat', g.lat, 'lon', g.lon, 'alt_m', g.alt_m, 'taken_at', g.taken_at, 'source', g.source)
                    FROM public.media_geo g WHERE g.doc_file_id = f.id))
          ORDER BY f.file_group_id, f.version)
        FROM public.document_files f WHERE f.slot_id = ds.id AND f.withdrawn_at IS NULL), '[]'::jsonb)) AS slot
    FROM public.document_slots ds JOIN public.document_types dt ON dt.id = ds.doc_type_id
    WHERE ds.task_id = p_task) q), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.portal_doc_attach(p_slot uuid, p_file jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m public.external_portal_members := public.portal_require_member();
        s public.document_slots; t public.task_instances; spec jsonb; grp uuid; ver int; cur int;
        maxf int; minf int; fid uuid; prev public.document_files; newstatus text; allowed text[]; ext text; sz bigint;
BEGIN
  -- grant-gate: an active member attaches a file to a slot only of a task
  -- their own live assignment opens after work actually started
  -- (portal_task_visible). Bytes were already scanned/quarantined by StorageService.put
  -- (clamd before store); this door mirrors doc_attach_file's format/size/
  -- version/slot-status rules for the external holder doc_attach_file cannot
  -- see. Versions and sha256 live on document_files as everywhere else.
  IF NOT coalesce((public.contractors_portal_cfg() ->> 'documents_enabled')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Portal documents are switched off.'));
  END IF;
  SELECT * INTO s FROM public.document_slots WHERE id = p_slot FOR UPDATE;
  IF NOT FOUND OR s.task_id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO t FROM public.task_instances WHERE id = s.task_id AND external_party_id = m.party_id
    AND public.portal_task_visible(m.user_id, m.party_id, id);
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF s.status::text IN ('in_review', 'not_required') OR (s.status::text = 'approved' AND s.inherited_at IS NULL) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This slot is ' || s.status::text || ' and takes no new file.'));
  END IF;
  spec := public.doc_slot_spec(p_slot);
  ext := lower(p_file ->> 'ext'); sz := (p_file ->> 'size_bytes')::bigint;
  allowed := ARRAY(SELECT CASE WHEN f = 'jpeg' THEN 'jpg' ELSE f END FROM jsonb_array_elements_text(spec -> 'formats') f);
  IF ext IS NULL OR NOT ((CASE WHEN ext = 'jpeg' THEN 'jpg' ELSE ext END) = ANY (allowed)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/file', 'format_not_allowed', 'This format is not allowed for the document.')));
  END IF;
  IF sz IS NULL OR sz <= 0 OR sz > (spec ->> 'max_size_mb')::bigint * 1048576 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/file', 'file_too_large', 'The file is empty or larger than the document allows.')));
  END IF;
  SELECT count(*) INTO cur FROM public.document_files f WHERE f.slot_id = s.id AND f.is_current;
  maxf := (spec ->> 'max_files')::int; minf := greatest(coalesce((spec ->> 'min_files')::int, 1), 1);
  grp := nullif(p_file ->> 'replaces_file_group_id', '')::uuid;
  IF grp IS NOT NULL THEN
    SELECT * INTO prev FROM public.document_files f WHERE f.slot_id = s.id AND f.file_group_id = grp AND f.is_current;
    IF NOT FOUND THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/replaces_file_group_id', 'unknown_file', 'No current file of this slot has this id.')));
    END IF;
    ver := (SELECT max(f.version) FROM public.document_files f WHERE f.file_group_id = grp) + 1;
  ELSE
    IF maxf IS NOT NULL AND cur >= maxf THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/file', 'too_many_files', 'The slot holds ' || maxf || ' file(s) at most: replace one.')));
    END IF;
    grp := gen_random_uuid(); ver := 1;
  END IF;
  INSERT INTO public.document_files (slot_id, file_group_id, version, is_current, original_name, stored_name, storage_key, mime_type, size_bytes, sha256, uploaded_by,
                                     ext, capture_date, unknown_capture_date)
  VALUES (s.id, grp, ver, true, left(p_file ->> 'original_name', 255), coalesce(p_file ->> 'stored_name', p_file ->> 'original_name'), p_file ->> 'storage_key',
          p_file ->> 'mime_type', sz, p_file ->> 'sha256', m.user_id, ext,
          (p_file ->> 'capture_date')::timestamptz, coalesce((p_file ->> 'unknown_capture_date')::boolean, false))
  RETURNING id INTO fid;
  IF prev.id IS NOT NULL THEN UPDATE public.document_files SET is_current = false, superseded_by = fid WHERE id = prev.id; END IF;
  SELECT count(*) INTO cur FROM public.document_files f WHERE f.slot_id = s.id AND f.is_current;
  newstatus := CASE WHEN cur >= minf THEN 'uploaded' WHEN s.status::text = 'rejected' THEN 'rejected' ELSE 'missing' END;
  UPDATE public.document_slots SET status = newstatus::public."DocStatus", reject_reason = CASE WHEN newstatus = 'uploaded' THEN NULL ELSE reject_reason END,
    inherited_at = NULL, updated_at = now() WHERE id = s.id;
  INSERT INTO public.external_portal_audit (party_id, actor_id, action, detail)
  VALUES (m.party_id, m.user_id, 'document_uploaded',
          jsonb_build_object('task_id', t.id, 'slot_id', s.id, 'file_id', fid, 'file_group_id', grp,
                             'version', ver, 'sha256', p_file ->> 'sha256', 'size_bytes', sz));
  RETURN jsonb_build_object('file_id', fid, 'file_group_id', grp, 'version', ver, 'slot_status', newstatus);
END $$;

-- ------------------------------------------------------------------ signed download links
CREATE OR REPLACE FUNCTION public.portal_issue_download_link(p_file uuid, p_token_hash text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m public.external_portal_members := public.portal_require_member();
        ttl int; exp timestamptz; scan text;
BEGIN
  -- grant-gate: an active member issues a short signed link for a clean file
  -- only of a task their own live assignment opens after work actually
  -- started (portal_task_visible). Only the token hash is stored.
  IF NOT coalesce((public.contractors_portal_cfg() ->> 'signed_links_enabled')::boolean, false)
     OR NOT coalesce((public.contractors_portal_cfg() ->> 'documents_enabled')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Portal signed links are switched off.'));
  END IF;
  IF p_token_hash !~ '^[0-9a-f]{64}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/token', 'invalid', 'Bad token hash.')));
  END IF;
  SELECT coalesce((SELECT scan_status FROM public.stored_object_meta WHERE storage_key = f.storage_key), 'legacy')
    INTO scan
    FROM public.document_files f
    JOIN public.document_slots ds ON ds.id = f.slot_id
    JOIN public.task_instances t ON t.id = ds.task_id AND t.external_party_id = m.party_id
   WHERE f.id = p_file AND f.withdrawn_at IS NULL
     AND public.portal_task_visible(m.user_id, m.party_id, t.id);
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF scan <> 'clean' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The file waits for the virus scan and cannot be downloaded yet.'));
  END IF;
  ttl := least(greatest(coalesce((public.contractors_portal_cfg() ->> 'signed_link_ttl_minutes')::int, 15), 1), 1440);
  exp := now() + make_interval(mins => ttl);
  INSERT INTO public.external_portal_download_links (token_hash, file_id, party_id, issued_to, expires_at)
  VALUES (p_token_hash, p_file, m.party_id, m.user_id, exp);
  INSERT INTO public.external_portal_audit (party_id, actor_id, action, detail)
  VALUES (m.party_id, m.user_id, 'download_link_issued', jsonb_build_object('file_id', p_file, 'expires_at', exp));
  RETURN jsonb_build_object('file_id', p_file, 'expires_at', exp, 'ttl_minutes', ttl);
END $$;

CREATE OR REPLACE FUNCTION public.portal_redeem_download_link(p_token_hash text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m public.external_portal_members := public.portal_require_member();
        l public.external_portal_download_links; f public.document_files; scan text;
BEGIN
  -- grant-gate: redemption re-checks everything at use time: portal on,
  -- member active, company unsuspended (portal_require_member), link issued
  -- to this account, unexpired, unrevoked, file still clean and its task
  -- still opened for this user by a live started assignment
  -- (portal_task_visible). A suspension, a withdrawn actual start or a
  -- suspended PO/WO therefore kills live links at once.
  IF NOT coalesce((public.contractors_portal_cfg() ->> 'signed_links_enabled')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Portal signed links are switched off.'));
  END IF;
  SELECT * INTO l FROM public.external_portal_download_links
   WHERE token_hash = p_token_hash AND issued_to = m.user_id AND party_id = m.party_id FOR UPDATE;
  IF NOT FOUND OR l.revoked_at IS NOT NULL OR l.expires_at <= now() THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT f.* INTO f FROM public.document_files f
    JOIN public.document_slots ds ON ds.id = f.slot_id
    JOIN public.task_instances t ON t.id = ds.task_id AND t.external_party_id = m.party_id
   WHERE f.id = l.file_id AND f.withdrawn_at IS NULL
     AND public.portal_task_visible(m.user_id, m.party_id, t.id);
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT coalesce((SELECT scan_status FROM public.stored_object_meta WHERE storage_key = f.storage_key), 'legacy') INTO scan;
  IF scan <> 'clean' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The file waits for the virus scan and cannot be downloaded yet.'));
  END IF;
  UPDATE public.external_portal_download_links SET last_used_at = now(), use_count = use_count + 1 WHERE id = l.id;
  RETURN jsonb_build_object('file_id', f.id, 'storage_key', f.storage_key, 'original_name', f.original_name,
    'mime_type', f.mime_type, 'size_bytes', f.size_bytes, 'sha256', f.sha256, 'version', f.version);
END $$;

-- ------------------------------------------------------------------ offline flush guard
-- The mobile queue asks before it flushes; every write door re-checks the same
-- rules, so a forged flush still fails. A queued action is refused (never
-- silently dropped by the server) when the company/member is suspended, the
-- portal or offline switch is off, no live assignment with work actually
-- started covers this user (or the PO/WO it names), or the PO/WO it names
-- has ended: the procurement record's own end/valid date, else the party
-- contract end.
CREATE OR REPLACE FUNCTION public.portal_flush_guard(p_po_ref text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); m public.external_portal_members; c public.external_portal_companies;
        po_end date; contract_end date;
BEGIN
  -- grant-gate: the signed-in member asks about their own queue only.
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO m FROM public.external_portal_members WHERE user_id = a;
  IF NOT FOUND THEN RETURN jsonb_build_object('allowed', false, 'reason', 'not_a_member'); END IF;
  IF NOT coalesce((public.contractors_portal_cfg() ->> 'enabled')::boolean, false)
     OR NOT coalesce((public.contractors_portal_cfg() ->> 'offline_enabled')::boolean, false) THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'portal_off');
  END IF;
  IF m.status <> 'active' THEN RETURN jsonb_build_object('allowed', false, 'reason', 'member_suspended'); END IF;
  SELECT * INTO c FROM public.external_portal_companies WHERE party_id = m.party_id;
  IF c.suspended_at IS NOT NULL
     OR NOT EXISTS (SELECT 1 FROM public.external_parties p WHERE p.id = m.party_id AND p.is_active) THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'company_suspended');
  END IF;
  -- Same lifecycle latch as portal_require_member: a suspended PO/WO locks
  -- the assignment terminally before the flush decision, so a revived
  -- order never flushes the queued action.
  PERFORM public.external_assignment_refresh(x.id, 'portal flush guard')
    FROM public.external_assignments x
   WHERE x.user_id = m.user_id AND x.party_id = m.party_id
     AND x.state IN ('pending', 'open');
  -- Company membership alone never flushes: a live assignment of this user
  -- with work actually started must cover the queue, and the PO/WO the
  -- action names when it names one (portal_order_visible).
  IF NOT EXISTS (SELECT 1 FROM public.external_assignments a
                  WHERE a.user_id = m.user_id AND a.party_id = m.party_id
                    AND a.state IN ('pending', 'open')
                    AND a.valid_from <= now() AND a.valid_to > now()
                    AND public.external_assignment_work_started(a.id)
                    AND EXISTS (SELECT 1 FROM public.external_identities g
                                 WHERE g.user_id = m.user_id AND g.party_id = m.party_id
                                   AND g.status = 'active')
                    AND (a.procurement_record_id IS NULL
                         OR public.portal_order_visible(m.user_id, m.party_id, a.procurement_record_id))) THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'no_active_assignment');
  END IF;
  IF p_po_ref IS NOT NULL AND btrim(p_po_ref) <> ''
     AND NOT EXISTS (SELECT 1 FROM public.register_records pr
                      WHERE pr.register_key = 'procurement' AND pr.state = 'approved'
                        AND pr.is_current AND pr.voided_at IS NULL
                        AND (pr.entity_id::text = btrim(p_po_ref) OR pr.data ->> 'po_wo_no' = btrim(p_po_ref))
                        AND public.portal_order_visible(m.user_id, m.party_id, pr.entity_id)) THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'no_active_assignment');
  END IF;
  IF p_po_ref IS NOT NULL AND btrim(p_po_ref) <> '' THEN
    SELECT max(coalesce(
             CASE WHEN r.data ->> 'valid_to' ~ '^\d{4}-\d{2}-\d{2}$' THEN (r.data ->> 'valid_to')::date END,
             CASE WHEN r.data ->> 'end_date' ~ '^\d{4}-\d{2}-\d{2}$' THEN (r.data ->> 'end_date')::date END,
             CASE WHEN r.data ->> 'delivery_date' ~ '^\d{4}-\d{2}-\d{2}$' THEN (r.data ->> 'delivery_date')::date END))
      INTO po_end
      FROM public.register_records r
     WHERE r.register_key = 'procurement' AND r.is_current AND r.external_party_id = m.party_id
       AND (r.entity_id::text = btrim(p_po_ref) OR r.data ->> 'po_wo_no' = btrim(p_po_ref));
    IF po_end IS NOT NULL AND po_end < current_date THEN
      RETURN jsonb_build_object('allowed', false, 'reason', 'po_wo_ended', 'ended_on', po_end);
    END IF;
    IF po_end IS NULL THEN
      SELECT max(end_date) INTO contract_end FROM public.external_party_contracts
       WHERE party_id = m.party_id AND status = 'active';
      IF contract_end IS NOT NULL AND contract_end < current_date THEN
        RETURN jsonb_build_object('allowed', false, 'reason', 'po_wo_ended', 'ended_on', contract_end);
      END IF;
    END IF;
  END IF;
  RETURN jsonb_build_object('allowed', true, 'reason', NULL);
END $$;

-- ------------------------------------------------------------------ data reset KEEP
-- The portal tables are access control and evidence, kept like the carrier 1
-- external_* tables (12708) and guest_accounts: a reset never deletes who
-- could see what, the proposals they made, the links issued or the audit.
DO $$
DECLARE def text; marker text := '''external_submissions'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('external_portal_members' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no external_submissions row to patch'; END IF;
    EXECUTE replace(def, marker, marker || '''external_portal_members'', ''external_portal_companies'', ''external_portal_date_requests'', ''external_portal_download_links'', ''external_portal_audit'', ');
  END IF;
END $$;

-- ------------------------------------------------------------------ grants
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'contractors_portal_cfg()', 'contractors_portal_settings_json()', 'portal_me()', 'portal_member_of(uuid)',
    'portal_admin_set_member(uuid,uuid,text,text)', 'portal_admin_set_company_suspension(uuid,boolean,text)',
    'portal_admin_members(uuid)', 'portal_tasks()', 'portal_visible_scope()', 'portal_propose_dates(uuid,jsonb)',
    'portal_my_proposals()', 'portal_admin_proposals(text)', 'portal_decide_proposal(uuid,boolean,text)',
    'portal_task_documents(uuid)', 'portal_doc_attach(uuid,jsonb)',
    'portal_issue_download_link(uuid,text)', 'portal_redeem_download_link(text)',
    'portal_flush_guard(text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %s', f,
        (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
    END IF;
  END LOOP;
  -- Internal helpers: never granted to the app role.
  FOREACH f IN ARRAY ARRAY['portal_require_member()', 'portal_proposal_json(public.external_portal_date_requests)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
  END LOOP;
  -- Isolation predicates: EXECUTE for the app role only so the RLS self
  -- policies above can evaluate; each predicate answers only for
  -- app_actor() itself, never for another user.
  FOREACH f IN ARRAY ARRAY['portal_member_gate(uuid,uuid)', 'portal_task_visible(uuid,uuid,uuid)',
    'portal_order_visible(uuid,uuid,uuid)', 'portal_file_visible(uuid,uuid,uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %s', f,
        (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
    END IF;
  END LOOP;
END $$;

-- ------------------------------------------------------------------ identity bridge (carrier 1, 12708)
-- One member table, one lifecycle: an external identity (12708, created by
-- accepting the signed invitation) is synced into external_portal_members in
-- the same transaction, so the invited account routes into this workspace
-- with no second admin binding. Identity status is the source of truth:
-- active -> active, suspended/revoked -> suspended. The portal admin door
-- above remains for direct binding and portal-only suspension.
DO $$
BEGIN
  IF to_regclass('public.external_identities') IS NOT NULL THEN
    EXECUTE $fn$
CREATE OR REPLACE FUNCTION public.portal_sync_member_from_identity() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $body$
BEGIN
  INSERT INTO public.external_portal_members (user_id, party_id, role, status, created_by)
  VALUES (NEW.user_id, NEW.party_id, 'member',
          CASE WHEN NEW.status = 'active' THEN 'active' ELSE 'suspended' END, NEW.created_by)
  ON CONFLICT (user_id) DO UPDATE SET party_id = EXCLUDED.party_id,
    status = EXCLUDED.status, updated_at = now(),
    version = public.external_portal_members.version + 1;
  RETURN NEW;
END $body$;
$fn$;
    EXECUTE 'ALTER FUNCTION public.portal_sync_member_from_identity() OWNER TO pmis_definer';
    EXECUTE 'REVOKE ALL ON FUNCTION public.portal_sync_member_from_identity() FROM PUBLIC';
    EXECUTE 'DROP TRIGGER IF EXISTS a_portal_sync_member ON public.external_identities';
    EXECUTE 'CREATE TRIGGER a_portal_sync_member AFTER INSERT OR UPDATE OF status, party_id ON public.external_identities FOR EACH ROW EXECUTE FUNCTION public.portal_sync_member_from_identity()';
    -- Backfill identities that predate this carrier.
    EXECUTE $bf$
INSERT INTO public.external_portal_members (user_id, party_id, role, status, created_by)
SELECT user_id, party_id, 'member', CASE WHEN status = 'active' THEN 'active' ELSE 'suspended' END, created_by
FROM public.external_identities
ON CONFLICT (user_id) DO NOTHING
$bf$;
  END IF;
END $$;
