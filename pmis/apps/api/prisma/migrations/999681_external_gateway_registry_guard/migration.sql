-- 999681_external_gateway_registry_guard (contractors/vendors gateway carrier 1): late binding
-- for migration 12708. 12708 replays before 9639 (settings registry) in lexicographic
-- migration order, so its security.external_gateway declaration is bound here, after the
-- registry exists, with the complete seed default 12708 carries. 999681 is free on main and in
-- this registry and sorts after 9639 and before the 9997 policy sweep, so the sweep and the
-- 9998 definer patch stay final. No policy applies to PUBLIC. It also reconciles SUPPLIER_VIEWER with
-- the 12711 governance seed (below). Mirror: db/sql/999681_external_gateway_registry_guard.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('security.external_gateway', 'security', 'object',
   '{"enabled": false, "invite_ttl_hours": 48, "default_assignment_days": 90, "max_assignment_days": 365}'::jsonb,
   'external_gateway_set_setting', '/settings/guests',
   'Contractors/vendors gateway (12708): off by default; external identities bound to a contractors-register company, short signed invitations, MFA always required, external_assignments is the only isolation source.',
   'external gateway registry guard (999681): key seeded by 12708 before the settings registry, declared with its complete seed default', now(), ARRAY['global'],
   '{"required_keys":["enabled","invite_ttl_hours","default_assignment_days","max_assignment_days"]}'::jsonb,
   '{"control":"json","section":"security/guests","label_en":"Contractors/vendors gateway","label_ar":"بوابة المقاولين والمورّدين","order":104}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/settings/guests","en":"Guest access and external gateway settings","ar":"إعدادات وصول الضيوف والبوابة الخارجية"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
SELECT 'external_gateway_registry_guard_applied', 'setting', 'security.external_gateway',
        jsonb_build_object('guard', 999681),
        'Migration 999681: security.external_gateway settings-registry declaration bound after the registry exists.'
WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action = 'external_gateway_registry_guard_applied');

-- --------------------------------------------------------------------------------------------------------------------
-- SUPPLIER_VIEWER reconciliation with the governance seed (12711). 12708 replays before 12711 and
-- creates SUPPLIER_VIEWER first, so 12711's seed row conflicts and its narrow default modules are
-- never written, and the 12708 assignment guards refuse the internal governance shape outright
-- (named-project, membership-bound, read-only supplier template on main). This late guard binds
-- both without widening the external gateway: an external holder (external identity or pending/
-- accepted external invitation) keeps every 12708 cap exactly (supplier_view ceiling, gateway
-- modules only, no region/project scope, end date inside max_assignment_days); only a holder with
-- no external identity/invitation may hold the internal governance shape, and then only read-only
-- at level view, never all_modules/all_projects, with project scope enforced, the supplier_viewer
-- profile ceiling and the deliverables/contractors modules only. CONTRACTOR_TEAM_LEADER is
-- unchanged: external identity only, data_entry ceiling, level entry, can_hold_matrix_levels=false.
INSERT INTO public.role_default_modules (role_id, module_key)
SELECT r.id, m FROM public.roles r, unnest(ARRAY['deliverables', 'contractors']) m
WHERE r.code = 'SUPPLIER_VIEWER'
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.external_assignment_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE code text; ident public.external_identities%ROWTYPE; em text;
        cfg jsonb := public.external_gateway_cfg(); external_holder boolean;
BEGIN
  SELECT r.code INTO code FROM public.roles r WHERE r.id = NEW.role_id;
  SELECT * INTO ident FROM public.external_identities WHERE user_id = NEW.user_id;
  SELECT u.email INTO em FROM public.users u WHERE u.id = NEW.user_id;
  external_holder := (ident.user_id IS NOT NULL AND ident.role_code = code AND ident.status <> 'revoked')
    OR EXISTS (SELECT 1 FROM public.external_invitations x
               WHERE x.email = em AND x.role_code = code AND x.status IN ('pending', 'accepted'));
  IF code = 'CONTRACTOR_TEAM_LEADER' OR (code = 'SUPPLIER_VIEWER' AND external_holder) THEN
    IF NOT external_holder THEN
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
  ELSIF code = 'SUPPLIER_VIEWER' THEN
    -- Internal governance template (12711), no external identity: named projects only.
    IF NEW.permission_level <> 'view' OR NEW.all_modules OR coalesce(NEW.all_projects, false)
       OR NOT coalesce(NEW.project_scope_enforced, false) THEN
      RAISE EXCEPTION 'an internal SUPPLIER_VIEWER assignment is read only at level view, never all modules/projects, with named-project scope enforced (migrations 12711 + 999681)'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSIF ident.user_id IS NOT NULL THEN
    RAISE EXCEPTION 'an external gateway user holds only their external role, never an internal role (migration 12708)'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.external_assignment_child_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE uid uuid; code text; want text; em text; external_holder boolean;
BEGIN
  SELECT a.user_id, r.code, u.email INTO uid, code, em FROM public.user_role_assignments a
  JOIN public.roles r ON r.id = a.role_id JOIN public.users u ON u.id = a.user_id
  WHERE a.id = NEW.assignment_id;
  IF code NOT IN ('CONTRACTOR_TEAM_LEADER', 'SUPPLIER_VIEWER') THEN RETURN NEW; END IF;
  external_holder := EXISTS (SELECT 1 FROM public.external_identities g
                             WHERE g.user_id = uid AND g.role_code = code AND g.status <> 'revoked')
    OR EXISTS (SELECT 1 FROM public.external_invitations x
               WHERE x.email = em AND x.role_code = code AND x.status IN ('pending', 'accepted'));
  IF code = 'CONTRACTOR_TEAM_LEADER' OR external_holder THEN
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
  ELSE
    -- Internal governance SUPPLIER_VIEWER (12711): deliverables/contractors, supplier_viewer
    -- ceiling, named-project scope rows are its isolation and stay allowed.
    IF TG_TABLE_NAME = 'user_role_assignment_modules'
       AND (to_jsonb(NEW) ->> 'module_key') NOT IN ('deliverables', 'contractors') THEN
      RAISE EXCEPTION 'an internal SUPPLIER_VIEWER assignment names only deliverables/contractors (migrations 12711 + 999681)' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF TG_TABLE_NAME = 'user_role_assignment_profiles'
       AND NOT EXISTS (SELECT 1 FROM public.permission_profiles p
                       WHERE p.id::text = (to_jsonb(NEW) ->> 'profile_id') AND p.code = 'supplier_viewer') THEN
      RAISE EXCEPTION 'an internal SUPPLIER_VIEWER assignment holds only the supplier_viewer profile ceiling (migrations 12711 + 999681)' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['external_assignment_guard()', 'external_assignment_child_guard()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
END $$;
