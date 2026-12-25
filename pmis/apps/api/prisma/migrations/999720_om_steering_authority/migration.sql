-- 999720_om_steering_authority: O&M carrier 1 of 8 -- O&M steering/authority governance.
-- Mirror: db/sql/999720_om_steering_authority.sql (byte-identical; check-mirrors.sh enforces it).
-- Built only over existing identities (projects.project_id fixed, steering_committees,
-- pmo_contracts, external_parties customer/vendor, warehouse_serials, sites,
-- register_records); no parallel register, engine or identity. Settings key
-- om.governance ships OFF; activation only from Settings. New tables are FORCE RLS
-- with definer-only access (same pattern as 12340), so the platform RLS sweeps
-- (9997 policy / 9998 definer) stay final. Additive, SAFE TO REPEAT.

CREATE TABLE IF NOT EXISTS om_governance_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  committee_id uuid REFERENCES steering_committees (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  contract_id uuid REFERENCES pmo_contracts (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  kind text NOT NULL CHECK (kind IN ('pac','fac','dlp_extension','retention_release','capex_approval','om_contract_award','waiver')),
  authority_level text NOT NULL CHECK (authority_level IN ('pmo','steering','customer')),
  amount numeric CHECK (amount IS NULL OR amount >= 0),
  currency text CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','approved','rejected','approved_with_conditions')),
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  requested_by uuid REFERENCES users (id) ON UPDATE CASCADE,
  decided_by uuid REFERENCES users (id) ON UPDATE CASCADE,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status NOT IN ('approved','rejected','approved_with_conditions') OR (decided_by IS NOT NULL AND decided_at IS NOT NULL)),
  CHECK (requested_by IS NULL OR decided_by IS NULL OR requested_by <> decided_by)
);
CREATE INDEX IF NOT EXISTS om_governance_decisions_project ON om_governance_decisions (project_id, status, kind);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['om_governance_decisions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_read', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
      EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO pmis_definer, pmis_reset_owner USING (true)', t || '_read', t);
    ELSE
      EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO pmis_definer USING (true)', t || '_read', t);
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS rls_seed_write ON %I', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON %I FOR ALL TO %s USING (app_is_seeding()) WITH CHECK (app_is_seeding())', t,
      (SELECT string_agg(quote_ident(r), ', ') FROM unnest(ARRAY['sham_app','pmis_app','sham_migrator','pmis_migrator','sham_reset_owner','pmis_reset_owner','sham_definer','pmis_definer','sham_identity_owner','pmis_identity_owner']) AS r JOIN pg_roles ON rolname = r));
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO pmis_definer', t);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
  END LOOP;
END $$;

SELECT set_config('app.region_ids', '*', true);
DO $$ BEGIN
  IF to_regclass('public.settings') IS NOT NULL THEN
    INSERT INTO public.settings (key, value, description, updated_at)
    VALUES ('om.governance', '{"enabled": false, "pmo_max_amount": null, "currency": null, "always_steering_kinds": ["fac", "retention_release"], "customer_kinds": ["pac", "fac"]}'::jsonb, 'O&M steering/authority governance (migration 999720); off by default, activation from Settings only.', now())
    ON CONFLICT (key) DO NOTHING;
  END IF;
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers)
    VALUES ('om.governance', 'om', 'object', '{"enabled": false, "pmo_max_amount": null, "currency": null, "always_steering_kinds": ["fac", "retention_release"], "customer_kinds": ["pac", "fac"]}'::jsonb, 'admin_save_setting', '/settings/om-governance',
      'O&M steering/authority governance (migration 999720); off by default.', 'settings registry om.governance (999720)', now(), ARRAY['global'],
      '{"required_keys":["enabled"]}'::jsonb,
      '{"control":"json","section":"om","label_en":"O&M steering/authority governance","label_ar":"حوكمة O&M والسلطة"}'::jsonb,
      '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
      '[{"surface":"api","route":"om","en":"O&M steering/authority governance","ar":"حوكمة O&M والسلطة"}]'::jsonb)
    ON CONFLICT (key) DO NOTHING;
  END IF;
  IF to_regclass('public.audit_log') IS NOT NULL THEN
    INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
    VALUES ('om_governance_applied', 'workflow', NULL,
      jsonb_build_object('migration', 999720, 'settings_key', 'om.governance'),
      'O&M steering/authority governance (migration 999720).');
  END IF;
END $$;
