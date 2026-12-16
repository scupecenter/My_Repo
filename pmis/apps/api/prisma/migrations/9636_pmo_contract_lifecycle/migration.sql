-- 9636_pmo_contract_lifecycle: the contract lifecycle (PMO-12, Phase 4): draft -> award -> active -> amendments -> renewal -> closure.
-- Mirror: db/sql/9636_pmo_contract_lifecycle.sql (kept identical).
-- Additive only: one enum, three new tables, one view, six functions, four triggers, one nav row and two ui.features sections
-- (contract_lifecycle only). No existing table, function, grant or permission changes, except the in-place, idempotent seed/validate
-- patch for the two new ui.features sections (same pattern as 8905).
-- Rollout: applies to the contract lifecycle only. The lifecycle READS the contractors register (company records, latest version),
-- the sites table and the financial_advances register (open balance through fin_balance); it writes none of them, and it rebuilds none
-- of them. There is no projects table on main (9611): a contract carries the 32-character project label, not a project id.
-- The contractor and advance links are uuids of logical register records with NO foreign key: register rows are versioned and the
-- project data reset removes them, so a link that no longer resolves reads as null instead of breaking referential integrity.
-- The PMO type is owned by #3865 only; contracts read it as consumers and never store/write/enumerate it. It changes
-- reporting emphasis, never feature availability, and no code path gates on it. Every feature and every setting stays available
-- in every PMO type.
SELECT set_config('app.region_ids', '*', true);

DO $$ BEGIN
  IF to_regtype('pmo_contract_state') IS NULL THEN
    CREATE TYPE pmo_contract_state AS ENUM ('draft', 'awarded', 'active', 'suspended', 'expired', 'renewal_pending', 'closed', 'terminated');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS pmo_contracts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_ref text NOT NULL UNIQUE,
  title_en text NOT NULL,
  title_ar text,
  project_label text,
  site_id uuid REFERENCES sites (id) ON DELETE SET NULL,
  contractor_record_id uuid,
  contract_value numeric(19, 2) NOT NULL DEFAULT 0 CHECK (contract_value >= 0),
  currency text NOT NULL DEFAULT 'LYD' CHECK (currency ~ '^[A-Z]{3}$'),
  advance_amount numeric(19, 2) NOT NULL DEFAULT 0 CHECK (advance_amount >= 0),
  advance_record_id uuid,
  start_date date,
  end_date date,
  signed_date date,
  award_date date,
  state pmo_contract_state NOT NULL DEFAULT 'draft',
  version int NOT NULL DEFAULT 1 CHECK (version >= 1),
  current_amendment_no int NOT NULL DEFAULT 0 CHECK (current_amendment_no >= 0),
  renewal_due_date date,
  auto_renewal boolean NOT NULL DEFAULT false,
  renewal_notice_days int CHECK (renewal_notice_days IS NULL OR renewal_notice_days BETWEEN 1 AND 365),
  renewal_terms text,
  closed_at timestamptz,
  closure_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date),
  CHECK (renewal_due_date IS NULL OR end_date IS NULL OR renewal_due_date <= end_date),
  CHECK (state <> 'closed' OR closed_at IS NOT NULL),
  CHECK (state <> 'terminated' OR closed_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS pmo_contracts_site_idx ON pmo_contracts (site_id);
CREATE INDEX IF NOT EXISTS pmo_contracts_contractor_idx ON pmo_contracts (contractor_record_id);
CREATE INDEX IF NOT EXISTS pmo_contracts_state_idx ON pmo_contracts (state);
CREATE INDEX IF NOT EXISTS pmo_contracts_end_date_idx ON pmo_contracts (end_date);
CREATE INDEX IF NOT EXISTS pmo_contracts_renewal_idx ON pmo_contracts (renewal_due_date);

CREATE TABLE IF NOT EXISTS pmo_contract_amendments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id uuid NOT NULL REFERENCES pmo_contracts (id) ON DELETE CASCADE,
  amendment_no int NOT NULL CHECK (amendment_no > 0),
  amendment_type text NOT NULL CHECK (amendment_type IN ('scope', 'value', 'time', 'parties', 'renewal', 'other')),
  title text NOT NULL,
  value_delta numeric(19, 2) NOT NULL DEFAULT 0,
  new_end_date date,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'rejected', 'applied')),
  effective_date date,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  UNIQUE (contract_id, amendment_no)
);
CREATE INDEX IF NOT EXISTS pmo_contract_amendments_contract_idx ON pmo_contract_amendments (contract_id);

CREATE TABLE IF NOT EXISTS pmo_contract_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id uuid NOT NULL REFERENCES pmo_contracts (id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN ('created', 'awarded', 'activated', 'suspended', 'resumed', 'amendment_applied', 'renewal_started', 'renewal_completed', 'expired', 'closed', 'terminated', 'note')),
  actor_id uuid,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pmo_contract_events_contract_idx ON pmo_contract_events (contract_id, created_at DESC);

-- The expiry picture, live: the alert level is applied by the API from the contract_lifecycle settings (expiry_warn_days,
-- renewal_warn_days, critical_days), never baked into the view, so a settings change needs no migration.
CREATE OR REPLACE VIEW pmo_contract_expiry_alerts AS
SELECT c.id AS contract_id, c.contract_ref, c.title_en, c.site_id, c.contractor_record_id,
       c.state, c.end_date, c.renewal_due_date, c.contract_value, c.currency,
       (c.end_date - CURRENT_DATE) AS days_to_expiry,
       (c.renewal_due_date - CURRENT_DATE) AS days_to_renewal
  FROM pmo_contracts c
 WHERE c.state IN ('awarded', 'active', 'suspended', 'renewal_pending', 'expired');

-- The allowed lifecycle moves. draft -> award -> active, then amendments, renewal and closure; closed and terminated are ends.
CREATE OR REPLACE FUNCTION pmo_contract_allowed_transition(from_state pmo_contract_state, to_state pmo_contract_state)
RETURNS boolean AS $$
BEGIN
  RETURN (from_state, to_state) IN (
    ('draft', 'awarded'), ('draft', 'terminated'),
    ('awarded', 'active'), ('awarded', 'terminated'),
    ('active', 'suspended'), ('active', 'expired'), ('active', 'renewal_pending'), ('active', 'closed'), ('active', 'terminated'),
    ('suspended', 'active'), ('suspended', 'closed'), ('suspended', 'terminated'),
    ('expired', 'renewal_pending'), ('expired', 'closed'), ('expired', 'terminated'),
    ('renewal_pending', 'active'), ('renewal_pending', 'closed'), ('renewal_pending', 'terminated')
  );
END;
$$ LANGUAGE plpgsql IMMUTABLE;

CREATE OR REPLACE FUNCTION pmo_contract_transition_check() RETURNS trigger AS $$
BEGIN
  IF NEW.state IS DISTINCT FROM OLD.state AND NOT pmo_contract_allowed_transition(OLD.state, NEW.state) THEN
    RAISE EXCEPTION 'pmo_contract_transition: contract % cannot move from % to %', OLD.contract_ref, OLD.state, NEW.state;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION pmo_contract_touch() RETURNS trigger AS $$
BEGIN
  NEW.updated_at := now();
  NEW.version := OLD.version + 1;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- A renewal date defaults to the end date when none is given (insert, or when the end date moves and no renewal date was set);
-- a renewal date that still equals the old end date (the default) follows the end date when the term is extended.
CREATE OR REPLACE FUNCTION pmo_contract_renewal_due_default() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.end_date IS DISTINCT FROM OLD.end_date THEN
    IF NEW.renewal_due_date IS NULL AND NEW.end_date IS NOT NULL THEN
      NEW.renewal_due_date := NEW.end_date;
    ELSIF TG_OP = 'UPDATE' AND OLD.renewal_due_date IS NOT DISTINCT FROM OLD.end_date AND NEW.end_date IS NOT NULL THEN
      NEW.renewal_due_date := NEW.end_date;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Applying an amendment moves its value and end date onto the contract and records the event. It fires once per amendment:
-- only on the move into 'applied', only while the contract is awarded, active or in renewal, and only forward in amendment order.
CREATE OR REPLACE FUNCTION pmo_contract_amendment_apply() RETURNS trigger AS $$
DECLARE
  c_state pmo_contract_state;
  c_no int;
  c_value numeric(19, 2);
  c_end date;
  c_renewal date;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status = 'applied' THEN RETURN NEW; END IF;
  SELECT state, current_amendment_no, contract_value, end_date, renewal_due_date INTO c_state, c_no, c_value, c_end, c_renewal
    FROM pmo_contracts WHERE id = NEW.contract_id FOR UPDATE;
  IF c_state IS NULL THEN RAISE EXCEPTION 'pmo_contract_amendment_apply: contract % is gone', NEW.contract_id; END IF;
  IF c_state NOT IN ('awarded', 'active', 'renewal_pending') THEN
    RAISE EXCEPTION 'pmo_contract_amendment_apply: amendments apply only while the contract is awarded, active or in renewal (state %)', c_state;
  END IF;
  IF NEW.amendment_no <= c_no THEN
    RAISE EXCEPTION 'pmo_contract_amendment_apply: amendment % is behind the applied amendment %', NEW.amendment_no, c_no;
  END IF;
  IF c_value + NEW.value_delta < 0 THEN
    RAISE EXCEPTION 'pmo_contract_amendment_apply: amendment % would take the contract value below zero', NEW.amendment_no;
  END IF;
  IF NEW.new_end_date IS NOT NULL AND c_renewal IS NOT NULL AND NEW.new_end_date < c_renewal
     AND c_renewal IS DISTINCT FROM c_end THEN
    RAISE EXCEPTION 'pmo_contract_amendment_apply: amendment % ends % before the renewal date %', NEW.amendment_no, NEW.new_end_date, c_renewal;
  END IF;
  IF NEW.amendment_type = 'renewal' AND NEW.new_end_date IS NOT NULL AND c_end IS NOT NULL AND NEW.new_end_date <= c_end THEN
    RAISE EXCEPTION 'pmo_contract_amendment_apply: a renewal extends the term (% is not after %)', NEW.new_end_date, c_end;
  END IF;
  UPDATE pmo_contracts
     SET contract_value = contract_value + NEW.value_delta,
         end_date = COALESCE(NEW.new_end_date, end_date),
         current_amendment_no = NEW.amendment_no
   WHERE id = NEW.contract_id;
  INSERT INTO pmo_contract_events (contract_id, event_type, actor_id, detail)
  VALUES (NEW.contract_id, 'amendment_applied', NEW.updated_by,
          jsonb_build_object('amendment_no', NEW.amendment_no, 'type', NEW.amendment_type,
                             'value_delta', NEW.value_delta, 'new_end_date', NEW.new_end_date));
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Closed and terminated are ends in the data too: no further edits of any field, renewal fields included.
CREATE OR REPLACE FUNCTION pmo_contract_closed_guard() RETURNS trigger AS $$
BEGIN
  IF OLD.state IN ('closed', 'terminated') THEN
    RAISE EXCEPTION 'pmo_contract_closed_guard: contract % is % and takes no further edits', OLD.contract_ref, OLD.state;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS pmo_contract_transition_tg ON pmo_contracts;
CREATE TRIGGER pmo_contract_transition_tg
  BEFORE UPDATE OF state ON pmo_contracts FOR EACH ROW EXECUTE FUNCTION pmo_contract_transition_check();
DROP TRIGGER IF EXISTS pmo_contract_touch_tg ON pmo_contracts;
CREATE TRIGGER pmo_contract_touch_tg
  BEFORE UPDATE ON pmo_contracts FOR EACH ROW EXECUTE FUNCTION pmo_contract_touch();
DROP TRIGGER IF EXISTS pmo_contract_renewal_due_tg ON pmo_contracts;
CREATE TRIGGER pmo_contract_renewal_due_tg
  BEFORE INSERT OR UPDATE OF end_date, renewal_due_date ON pmo_contracts FOR EACH ROW EXECUTE FUNCTION pmo_contract_renewal_due_default();
DROP TRIGGER IF EXISTS pmo_contract_closed_guard_tg ON pmo_contracts;
CREATE TRIGGER pmo_contract_closed_guard_tg
  BEFORE UPDATE ON pmo_contracts FOR EACH ROW EXECUTE FUNCTION pmo_contract_closed_guard();
DROP TRIGGER IF EXISTS pmo_contract_amendment_apply_tg ON pmo_contract_amendments;
CREATE TRIGGER pmo_contract_amendment_apply_tg
  AFTER INSERT OR UPDATE OF status ON pmo_contract_amendments FOR EACH ROW
  WHEN (NEW.status = 'applied') EXECUTE FUNCTION pmo_contract_amendment_apply();

-- The nav row for the lifecycle page (same table as the BOQ register, 1130); the web nav entry is in navItems.ts.
INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
SELECT 'contract_lifecycle', 'registers',
       COALESCE((SELECT max(ord) FROM nav_item_catalogue WHERE default_group = 'registers'), 0) + 1, '9636'
WHERE NOT EXISTS (SELECT 1 FROM nav_item_catalogue WHERE key = 'contract_lifecycle');

-- ui.features gains ONE section (contract_lifecycle). PMO type is owned solely by #3865 (9629 seed/write/enum);
-- this branch is a consumer only: no pmo section, seed, validator or stored copy here.
DO $$
DECLARE
  def text;
  seed_marker text := '"panel": {';
  cl_seed text := '"contract_lifecycle": {"enabled": true, "expiry_warn_days": 30, "renewal_warn_days": 45, "critical_days": 14, "default_currency": "LYD", "amendment_approval_levels": 1, "require_reason": true}, ';
  list_marker text := ''') THEN errs := errs || public.reg_err_item(''/sections/'' || k, ''unknown_key'', ''Unknown section.'')';
  block_marker text := '  s := p_sections -> ''panel'';';
  cl_block text := $blk$  s := p_sections -> 'contract_lifecycle';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/contract_lifecycle', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('enabled', 'expiry_warn_days', 'renewal_warn_days', 'critical_days', 'default_currency', 'amendment_approval_levels', 'require_reason') THEN errs := errs || public.reg_err_item('/sections/contract_lifecycle/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      FOREACH kk IN ARRAY ARRAY['enabled', 'require_reason'] LOOP
        IF s -> kk IS NOT NULL AND jsonb_typeof(s -> kk) IS DISTINCT FROM 'boolean' THEN
          errs := errs || public.reg_err_item('/sections/contract_lifecycle/' || kk, 'invalid', 'A boolean.');
        END IF;
      END LOOP;
      IF s -> 'expiry_warn_days' IS NOT NULL AND (jsonb_typeof(s -> 'expiry_warn_days') IS DISTINCT FROM 'number' OR CASE WHEN (s ->> 'expiry_warn_days') ~ '^[0-9]{1,3}$' THEN (s ->> 'expiry_warn_days')::int NOT BETWEEN 1 AND 365 ELSE true END) THEN
        errs := errs || public.reg_err_item('/sections/contract_lifecycle/expiry_warn_days', 'out_of_range', 'A whole number from 1 to 365.');
      END IF;
      IF s -> 'renewal_warn_days' IS NOT NULL AND (jsonb_typeof(s -> 'renewal_warn_days') IS DISTINCT FROM 'number' OR CASE WHEN (s ->> 'renewal_warn_days') ~ '^[0-9]{1,3}$' THEN (s ->> 'renewal_warn_days')::int NOT BETWEEN 1 AND 365 ELSE true END) THEN
        errs := errs || public.reg_err_item('/sections/contract_lifecycle/renewal_warn_days', 'out_of_range', 'A whole number from 1 to 365.');
      END IF;
      IF s -> 'critical_days' IS NOT NULL AND (jsonb_typeof(s -> 'critical_days') IS DISTINCT FROM 'number' OR CASE WHEN (s ->> 'critical_days') ~ '^[0-9]{1,2}$' THEN (s ->> 'critical_days')::int NOT BETWEEN 0 AND 90 ELSE true END) THEN
        errs := errs || public.reg_err_item('/sections/contract_lifecycle/critical_days', 'out_of_range', 'A whole number from 0 to 90.');
      END IF;
      IF s -> 'default_currency' IS NOT NULL AND (jsonb_typeof(s -> 'default_currency') IS DISTINCT FROM 'string' OR (s ->> 'default_currency') !~ '^[A-Z]{3}$') THEN
        errs := errs || public.reg_err_item('/sections/contract_lifecycle/default_currency', 'invalid', 'A 3-letter currency code.');
      END IF;
      IF s -> 'amendment_approval_levels' IS NOT NULL AND (jsonb_typeof(s -> 'amendment_approval_levels') IS DISTINCT FROM 'number' OR CASE WHEN (s ->> 'amendment_approval_levels') ~ '^[0-9]$' THEN (s ->> 'amendment_approval_levels')::int NOT BETWEEN 1 AND 3 ELSE true END) THEN
        errs := errs || public.reg_err_item('/sections/contract_lifecycle/amendment_approval_levels', 'out_of_range', 'A whole number from 1 to 3.');
      END IF;
    END IF;
  END IF;

$blk$;
  n int;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"contract_lifecycle"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no panel section to patch'; END IF;
    EXECUTE replace(def, seed_marker, cl_seed || seed_marker);
    def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  END IF;
  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/contract_lifecycle' IN def) = 0 THEN
    n := (length(def) - length(replace(def, list_marker, ''))) / length(list_marker);
    IF n <> 1 THEN RAISE EXCEPTION 'ui_features_validate(): the section list tail was found % times', n; END IF;
    EXECUTE replace(def, list_marker, ''', ''contract_lifecycle'') THEN errs := errs || public.reg_err_item(''/sections/'' || k, ''unknown_key'', ''Unknown section.'')');
    def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  END IF;
  IF position('p_sections -> ''contract_lifecycle''' IN def) = 0 THEN
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no panel block to patch'; END IF;
    EXECUTE replace(def, block_marker, cl_block || block_marker);
    def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Row-level security and the data reset (fix: the migration added the tables with neither). The contract service reads
-- and writes these tables directly as sham_app, so RLS gets a permissive policy for the app role (a policy when the
-- table is read through the app, per tools/check-rls.mjs); the definer and reset roles bypass RLS, pmis_app has no
-- direct access. The reset deletes them with the new contracts part (ord 300).
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.pmo_contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_contracts FORCE ROW LEVEL SECURITY;
CREATE POLICY pmo_contracts_app ON public.pmo_contracts FOR ALL TO sham_app USING (true) WITH CHECK (true);
ALTER TABLE public.pmo_contract_amendments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_contract_amendments FORCE ROW LEVEL SECURITY;
CREATE POLICY pmo_contract_amendments_app ON public.pmo_contract_amendments FOR ALL TO sham_app USING (true) WITH CHECK (true);
ALTER TABLE public.pmo_contract_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_contract_events FORCE ROW LEVEL SECURITY;
-- The events history is append-only for the app role: read and insert policies only, no update or delete
-- policy, and the update/delete privileges are revoked. The data reset (pmis_reset_owner, below) still
-- clears the history with the contracts it belongs to.
CREATE POLICY pmo_contract_events_app_select ON public.pmo_contract_events FOR SELECT TO sham_app USING (true);
CREATE POLICY pmo_contract_events_app_insert ON public.pmo_contract_events FOR INSERT TO sham_app WITH CHECK (true);
REVOKE UPDATE, DELETE ON public.pmo_contract_events FROM sham_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.pmo_contracts, public.pmo_contract_amendments TO pmis_definer;
GRANT SELECT, INSERT ON public.pmo_contract_events TO pmis_definer;
GRANT SELECT, DELETE ON public.pmo_contracts, public.pmo_contract_amendments, public.pmo_contract_events TO pmis_reset_owner;
REVOKE ALL ON public.pmo_contracts, public.pmo_contract_amendments, public.pmo_contract_events FROM sham_app, pmis_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.pmo_contracts, public.pmo_contract_amendments TO sham_app;
GRANT SELECT, INSERT ON public.pmo_contract_events TO sham_app;

-- The data reset, patched in place and idempotently like migration 9628 (benefits) and 9120: a new part, the three
-- plan rows, and the delete order (the contract before the records and sites it names; the amendments and events
-- follow their contract, ON DELETE CASCADE).
DO $$
DECLARE def text;
  add text := E'\n    (''contracts'', ''project'', ''project'', 300, ''Contracts (lifecycle, amendments and events)'', ''العقود (دورة الحياة والتعديلات والأحداث)'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''contracts''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;

DO $$
DECLARE def text;
  marker text := '(''document_site_overrides'', ''delete'', ''documents'', ''ARRAY[''''documents'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_contracts''' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_plan: the document_site_overrides row was not found';
    END IF;
    def := replace(def, marker, marker
      || ' (''pmo_contracts'', ''delete'', ''contracts'', ''ARRAY[''''contracts'''']''),'
      || ' (''pmo_contract_amendments'', ''delete'', ''contracts'', ''ARRAY[''''contracts'''']''),'
      || ' (''pmo_contract_events'', ''delete'', ''contracts'', ''ARRAY[''''contracts'''']''),');
  END IF;
  EXECUTE def;
END $$;

DO $$
DECLARE r record; def text; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''pmo_contracts''' IN def) > 0 THEN
      found := true;
    ELSIF position('''baseline_entries'', ''baseline_versions'',' IN def) > 0 THEN
      -- The register/import anchors are no longer adjacent in the accumulated
      -- function; insert before the baseline rows, the anchor 9643/9646 use.
      def := replace(def, '''baseline_entries'', ''baseline_versions'',',
        '''pmo_contract_amendments'', ''pmo_contract_events'', ''pmo_contracts'', ''baseline_entries'', ''baseline_versions'',');
      EXECUTE def;
      found := true;
    END IF;
  END LOOP;
  IF NOT found THEN
    RAISE EXCEPTION 'data_reset_core: the delete-order anchors were not found';
  END IF;
END $$;

-- Engine F (10920): one decision record. Guarded so this carrier also applies before 10920 merges;
-- merge order is 10920 first, then this carrier attaches its area trigger.
DO $$ BEGIN
  IF to_regprocedure('public.approval_engine_attach(text)') IS NOT NULL THEN
    PERFORM public.approval_engine_attach('contract_amendment');
  END IF;
END $$;

-- Attach contract amendments to the one approval engine (P0-5): amendment decisions record through
-- approval_decisions and pending amendments appear in the one inbox. Guarded and idempotent:
-- before #4026 merges this is a no-op and its own attach pass covers existing tables.
DO $g$ BEGIN
  IF to_regproc('public.approval_engine_attach(text)') IS NOT NULL THEN
    PERFORM public.approval_engine_attach('contract_amendment');
  END IF;
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'approval engine attach (9636) skipped: %', SQLERRM; END $g$;

-- Project isolation (9183/9432): pmo_contracts carries a site_id, so it takes
-- the same restrictive policy the 9887 sweep adds to site-bound tables; added
-- here too so a database where 9887 already ran is covered when 9636 lands.
DO $$ BEGIN
  IF to_regprocedure('public.app_project_isolation_on()') IS NOT NULL
     AND to_regprocedure('public.app_site_project_visible(uuid)') IS NOT NULL
     AND to_regprocedure('public.app_is_seeding()') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS project_isolation ON public.pmo_contracts';
    EXECUTE 'CREATE POLICY project_isolation ON public.pmo_contracts AS RESTRICTIVE FOR ALL USING (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR site_id IS NULL OR public.app_site_project_visible(site_id)) WITH CHECK (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR site_id IS NULL OR public.app_site_project_visible(site_id))';
  END IF;
END $$;

-- P0-9 completion: bind the finance contract reference now that pmo_contracts exists.
-- Migration 9613 runs before 9636, so its conditional FK could not bind on a fresh
-- install; this carrier binds it. Pre-existing unresolved references (stored before
-- this carrier merged) keep the constraint NOT VALID instead of blocking the
-- migration: new and updated rows are still enforced, and no data is deleted.
DO $$ BEGIN
  IF to_regclass('public.pmo_funding_sources') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint
                      WHERE conname = 'pmo_funding_sources_contract_fk'
                        AND conrelid = 'public.pmo_funding_sources'::regclass) THEN
    IF EXISTS (SELECT 1 FROM public.pmo_funding_sources f
                WHERE f.contract_ref IS NOT NULL
                  AND NOT EXISTS (SELECT 1 FROM public.pmo_contracts c WHERE c.id = f.contract_ref)) THEN
      ALTER TABLE public.pmo_funding_sources
        ADD CONSTRAINT pmo_funding_sources_contract_fk FOREIGN KEY (contract_ref)
        REFERENCES public.pmo_contracts (id) ON UPDATE CASCADE ON DELETE RESTRICT NOT VALID;
    ELSE
      ALTER TABLE public.pmo_funding_sources
        ADD CONSTRAINT pmo_funding_sources_contract_fk FOREIGN KEY (contract_ref)
        REFERENCES public.pmo_contracts (id) ON UPDATE CASCADE ON DELETE RESTRICT;
    END IF;
  END IF;
END $$;
