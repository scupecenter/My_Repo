-- 12525_pmo_ledger: the PMO central hub ledger (PMO cycle, Ahmed 2026-12-19). One PMO stock of
-- money and vehicles; allocation to projects only through a request; reports by project.
-- Mirror: db/sql/12525_pmo_ledger.sql (byte-identical). Contract 0.15.12525: /pmo-ledger/* doors.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS pmo_ledger_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('money', 'vehicle')),
  code text NOT NULL CHECK (char_length(btrim(code)) BETWEEN 1 AND 80),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 200),
  currency text CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, code)
);
COMMENT ON TABLE pmo_ledger_accounts IS 'PMO central stock accounts: money pools and vehicle pools owned by PMO, never by a project.';

CREATE TABLE IF NOT EXISTS pmo_project_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES pmo_ledger_accounts (id),
  project_id uuid NOT NULL,
  limit_amount numeric(18, 2) NOT NULL CHECK (limit_amount >= 0),
  active boolean NOT NULL DEFAULT true,
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 500),
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, project_id)
);
COMMENT ON TABLE pmo_project_allocations IS 'Per-project ceiling on a PMO stock account; disbursement beyond it is refused in the database door.';

CREATE TABLE IF NOT EXISTS pmo_ledger_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES pmo_ledger_accounts (id),
  allocation_id uuid REFERENCES pmo_project_allocations (id),
  project_id uuid,
  request_ref text CHECK (request_ref IS NULL OR char_length(request_ref) BETWEEN 1 AND 200),
  entry_kind text NOT NULL CHECK (entry_kind IN ('inflow', 'disburse', 'return', 'settle', 'vehicle_out', 'vehicle_in')),
  amount numeric(18, 2) NOT NULL CHECK (amount > 0),
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 500),
  actor_id uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (entry_kind NOT IN ('disburse', 'vehicle_out') OR (project_id IS NOT NULL AND request_ref IS NOT NULL))
);
COMMENT ON TABLE pmo_ledger_entries IS 'Append-only PMO hub ledger: inflow to stock, disburse/vehicle_out to a project only through a request, return/settle/vehicle_in back.';
CREATE INDEX IF NOT EXISTS pmo_ledger_entries_account_idx ON pmo_ledger_entries (account_id, created_at);
CREATE INDEX IF NOT EXISTS pmo_ledger_entries_project_idx ON pmo_ledger_entries (project_id, created_at);

-- Balance and per-project report are derived live, never hand-written numbers.
CREATE OR REPLACE VIEW pmo_ledger_balances AS
SELECT a.id AS account_id, a.kind, a.code, a.name, a.currency, a.active,
  COALESCE(SUM(CASE e.entry_kind WHEN 'inflow' THEN e.amount WHEN 'return' THEN e.amount
    WHEN 'settle' THEN e.amount WHEN 'vehicle_in' THEN e.amount
    WHEN 'disburse' THEN -e.amount WHEN 'vehicle_out' THEN -e.amount ELSE 0 END), 0) AS balance
FROM pmo_ledger_accounts a LEFT JOIN pmo_ledger_entries e ON e.account_id = a.id
GROUP BY a.id, a.kind, a.code, a.name, a.currency, a.active;

CREATE OR REPLACE VIEW pmo_ledger_project_report AS
SELECT al.project_id, a.kind, a.code, a.currency, al.limit_amount,
  COALESCE(SUM(CASE WHEN e.entry_kind IN ('disburse', 'vehicle_out') THEN e.amount ELSE 0 END), 0) AS allocated_out,
  COALESCE(SUM(CASE WHEN e.entry_kind IN ('return', 'settle', 'vehicle_in') THEN e.amount ELSE 0 END), 0) AS returned,
  al.limit_amount - COALESCE(SUM(CASE WHEN e.entry_kind IN ('disburse', 'vehicle_out') THEN e.amount
    WHEN e.entry_kind IN ('return', 'settle', 'vehicle_in') THEN -e.amount ELSE 0 END), 0) AS remaining
FROM pmo_project_allocations al
JOIN pmo_ledger_accounts a ON a.id = al.account_id
LEFT JOIN pmo_ledger_entries e ON e.allocation_id = al.id
GROUP BY al.project_id, a.kind, a.code, a.currency, al.limit_amount;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pmo_ledger_accounts','pmo_project_allocations','pmo_ledger_entries'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_select ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_insert ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_update ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_seed_write ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_definer ON %I', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON %I FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding())', t);
    EXECUTE format('CREATE POLICY rls_definer ON %I FOR ALL TO pmis_definer USING (true) WITH CHECK (true)', t);
    EXECUTE format('CREATE POLICY rls_select ON %I FOR SELECT USING (app_actor() IS NOT NULL)', t);
    EXECUTE format('CREATE POLICY rls_insert ON %I FOR INSERT WITH CHECK (app_actor() IS NOT NULL)', t);
    EXECUTE format('CREATE POLICY rls_update ON %I FOR UPDATE USING (app_actor() IS NOT NULL) WITH CHECK (app_actor() IS NOT NULL)', t);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO pmis_definer', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO %s', t,
        CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app')
             THEN 'sham_app, pmis_app'
             WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN 'sham_app' ELSE 'pmis_app' END);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
      EXECUTE format('GRANT SELECT, UPDATE ON %I TO pmis_reset_owner', t);
    END IF;
  END LOOP;
END $$;

INSERT INTO settings (key, value, description, updated_at) VALUES
 ('pmo.ledger', '{"enabled": false, "require_request": true, "allow_over_limit": false}'::jsonb,
  'PMO central hub ledger: money and vehicle stock, per-project allocation through a request, reports by project.', now())
ON CONFLICT (key) DO NOTHING;
