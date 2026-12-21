-- 12526_pmo_requests: unified Request to PMO then the specialist (PMO cycle, Ahmed 2026-12-19).
-- From a site civil/TE plan three requests may leave: vehicle when needed, financial advance,
-- assignment. Assignment goes to PMO for issue/seal/upload then returns to the plan executed and
-- locked; vehicle goes to the PMO car hub officer for contact/handover/close; advance is paid by
-- the Financial Officer/Advisor from the PMO money hub and closed. The plan engineer sees all
-- three complete, then completes the plan. Mirror: db/sql/12526_pmo_requests.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS pmo_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('vehicle', 'advance', 'assignment')),
  state text NOT NULL DEFAULT 'received_pmo' CHECK (state IN
    ('received_pmo', 'in_preparation', 'ready_to_issue', 'issued', 'executed', 'returned_settled', 'closed_pmo', 'returned_for_gap')),
  project_id uuid, site_id uuid, plan_ref text,
  discipline text CHECK (discipline IS NULL OR discipline IN ('civil', 'te')),
  requester_id uuid REFERENCES users (id),
  executor_id uuid REFERENCES users (id),
  executor_position text CHECK (executor_position IS NULL OR char_length(btrim(executor_position)) BETWEEN 1 AND 80),
  amount numeric(18, 2) CHECK (amount IS NULL OR amount > 0),
  vehicle_type text, reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 1000),
  source_key text NOT NULL UNIQUE CHECK (char_length(source_key) BETWEEN 1 AND 200),
  sealed_ref text, locked boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (kind <> 'advance' OR amount IS NOT NULL),
  CHECK (state <> 'closed_pmo' OR locked)
);
COMMENT ON TABLE pmo_requests IS 'Unified request to PMO then the chosen specialist: vehicle, financial advance, assignment; PMO issues and closes.';
CREATE INDEX IF NOT EXISTS pmo_requests_state_idx ON pmo_requests (state, kind, created_at);
CREATE INDEX IF NOT EXISTS pmo_requests_plan_idx ON pmo_requests (plan_ref, kind);

CREATE TABLE IF NOT EXISTS pmo_request_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES pmo_requests (id),
  from_state text, to_state text NOT NULL, actor_id uuid REFERENCES users (id),
  note text CHECK (note IS NULL OR char_length(note) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE pmo_request_events IS 'Append-only tracking of every PMO request transition with actor and time.';

DO $$
DECLARE t text; roles text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO roles
    FROM unnest(ARRAY['sham_app', 'pmis_app', 'sham_migrator', 'pmis_migrator',
                      'sham_reset_owner', 'pmis_reset_owner', 'sham_definer', 'pmis_definer',
                      'sham_identity_owner', 'pmis_identity_owner']) WITH ORDINALITY AS want(rolname, ord)
   WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname);
  IF roles IS NULL THEN
    RAISE EXCEPTION 'no application/owner role exists; refusing to create RLS policies without a TO clause';
  END IF;
  FOREACH t IN ARRAY ARRAY['pmo_requests', 'pmo_request_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_seed_write ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_definer ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_select ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_insert ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_update ON %I', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON %I FOR ALL TO %s USING (app_is_seeding()) WITH CHECK (app_is_seeding())', t, roles);
    EXECUTE format('CREATE POLICY rls_definer ON %I FOR ALL TO pmis_definer USING (true) WITH CHECK (true)', t);
    EXECUTE format('CREATE POLICY rls_select ON %I FOR SELECT TO %s USING (app_actor() IS NOT NULL)', t, roles);
    EXECUTE format('CREATE POLICY rls_insert ON %I FOR INSERT TO %s WITH CHECK (app_actor() IS NOT NULL)', t, roles);
    EXECUTE format('CREATE POLICY rls_update ON %I FOR UPDATE TO %s USING (app_actor() IS NOT NULL) WITH CHECK (app_actor() IS NOT NULL)', t, roles);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO pmis_definer', t);
    -- no direct app-role access: reads/writes go through the checked SECURITY
    -- DEFINER doors of 12527 only (specialist/PMO guards, project visibility).
    -- One dual REVOKE naming sham_app and pmis_app together (app_grants.sql
    -- grants sham_app directly, so a pmis_app-only REVOKE leaves its grant);
    -- the role list is built from pg_roles so a missing role cannot fail it.
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
      EXECUTE format('REVOKE ALL ON %I FROM %s', t,
        (SELECT string_agg(rolname, ', ' ORDER BY rolname)
           FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
    END IF;
  END LOOP;
END $$;

INSERT INTO settings (key, value, description, updated_at) VALUES
 ('pmo.requests', '{"enabled": false, "positions": {"vehicle": "FLEET_DISPATCHER", "advance": "FIN_ADVISOR", "assignment": "PMO_MANAGER"}}'::jsonb,
  'Unified PMO request: executor position per kind, chosen by PMO from its agreed positions.', now())
ON CONFLICT (key) DO NOTHING;
