-- 12323_pmo_financial_hub: the central PMO Financial Hub.
-- Mirror: apps/api/prisma/migrations/12323_pmo_financial_hub/migration.sql (kept byte-identical).
--
-- WHAT THIS ADDS. One position and two tables on top of the PMO-07 finance doors (9613);
-- nothing existing is rebuilt or overwritten, except the two advances totals
-- doors of point 6, redefined with the 12312 project filter added.
--   1. POSITION `FIN_ADVISOR` (المستشار المالي) is the one Financial Advisor
--      position seeded by migration 1221 (#1257, merged before this carrier);
--      it is read and assigned here, never seeded a second time.
--   2. ALLOCATIONS: pmo_hub_allocations is the central cap the PMO sets per project
--      against one funding source (pmo_funding_sources, 9613): project, currency,
--      allocated_amount (the limit), status, the reason it was set, who set it.
--      One ACTIVE allocation per (funding source, project, currency): a second cap for
--      the same money is refused, never silently stacked. Closing an allocation stops
--      new giving against it; it is never deleted.
--   3. GIVING: pmo_hub_disbursements is money actually given out against an allocation
--      (expenses paid from the hub), optionally tied to an advance and/or an invoice
--      register entity. Rows are immutable: no update or delete door exists.
--   4. DOORS (SECURITY DEFINER, the 9613 pattern): only a user who actually holds an
--      active FIN_ADVISOR assignment (user_role_assignments, valid window, active
--      role) may give money out — pmo_hub_disburse refuses everyone else explicitly,
--      admins included. Allocations are set by the advisor or an admin. Assigning the
--      advisor position is admin-only. Every write needs a reason and is audited with
--      log_audit_write.
--   5. BALANCE RULES, checked under row locks at giving time, in the source currency:
--      (a) the project limit: already given against the allocation + this amount never
--          passes allocated_amount;
--      (b) the source balance: money received against the source (pmo_funding_
--          disbursements, converted to the source currency by pmo07_fx_convert; a
--          missing rate refuses the giving, never a guess) minus everything already
--          given from that source across all its allocations.
--      An allocation's currency is therefore the funding source's currency, and a hub
--      disbursement is given in the allocation currency: one currency per chain, so
--      every limit and balance above is exact, never a converted estimate.
--   6. PROJECT DOOR ON THE ADVANCES TOTALS: finance_hub_advances (0406) and
--      finance_hub_outstanding (0816) are redefined below with the project
--      filter of migration 12312 (#1257, merged before this carrier) added to
--      their region rule, guarded on that door existing so this carrier still
--      runs standalone before it lands. An advance whose site belongs to a
--      project outside the caller's (financial_advances, view) project filter
--      then contributes no count and no amount, exactly as the register list
--      and the cost/invoices totals already behave; a record with no site or
--      a site with no project stays global, and null (System Admin) is
--      unrestricted. Nothing else in either function changes.
-- Both tables have row-level security enabled with no policy: only the SECURITY DEFINER
-- doors below reach them. Amounts are numeric(19,2) and always positive.
-- project_id names a real row of public.projects: allocation_create refuses an
-- unknown project, and disburse checks the advisor through the project-scoped
-- holder door of migration 1221 (pmo_assert_financial_advisor(actor, project)),
-- so an advisor scoped to one project's region cannot give another project's money.

-- The FIN_ADVISOR position itself is seeded by migration 1221 (#1257, merged
-- before this carrier): one Financial Advisor position for the whole system,
-- never a second one here. This migration only reads and assigns it.
--
-- Lexicographic fresh-gate order (official, 2026-12-14): 12323 sorts before
-- 9613, so on an empty database pmo_funding_sources does not exist yet when
-- this file runs. The funding-source foreign key and the data-reset
-- delete-order patch are therefore guarded on the 9613 objects existing
-- (in numeric apply order they do, and both are applied exactly as written);
-- the doors reference the 9613/1221 objects only inside plpgsql bodies and
-- through guarded dynamic calls, never at creation time.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS pmo_hub_allocations (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  funding_source_id uuid NOT NULL, -- FK to pmo_funding_sources (9613) added below, guarded for lexicographic order
  -- Real project, validated by the allocation door (see header).
  project_id        uuid NOT NULL,
  currency          text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  allocated_amount  numeric(19,2) NOT NULL CHECK (allocated_amount > 0),
  status            text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  reason            text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 1000),
  created_by        uuid REFERENCES users (id) ON UPDATE CASCADE,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_by        uuid REFERENCES users (id) ON UPDATE CASCADE,
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS pmo_hub_allocations_one_active
  ON pmo_hub_allocations (funding_source_id, project_id, currency) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS pmo_hub_allocations_project ON pmo_hub_allocations (project_id, status);
CREATE INDEX IF NOT EXISTS pmo_hub_allocations_source ON pmo_hub_allocations (funding_source_id, status);
ALTER TABLE pmo_hub_allocations ENABLE ROW LEVEL SECURITY; -- no policy: only the doors below (owner pmis_definer, BYPASSRLS)
REVOKE ALL ON pmo_hub_allocations FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON pmo_hub_allocations TO pmis_definer;
DO $$
BEGIN
  IF to_regclass('public.pmo_funding_sources') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint
                     WHERE conname = 'pmo_hub_allocations_funding_source_id_fkey'
                       AND conrelid = 'public.pmo_hub_allocations'::regclass) THEN
    ALTER TABLE public.pmo_hub_allocations
      ADD CONSTRAINT pmo_hub_allocations_funding_source_id_fkey
      FOREIGN KEY (funding_source_id) REFERENCES public.pmo_funding_sources (id)
      ON UPDATE CASCADE ON DELETE RESTRICT;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS pmo_hub_disbursements (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  allocation_id uuid NOT NULL REFERENCES pmo_hub_allocations (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  amount        numeric(19,2) NOT NULL CHECK (amount > 0),
  currency      text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  -- Optional register entity ids (advance / invoice), uuid like 9613 invoice_entity_id;
  -- no FK: the registers are versioned records, not plain tables to reference.
  advance_ref   uuid,
  invoice_ref   uuid,
  reason        text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 1000),
  given_by      uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  given_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pmo_hub_disbursements_allocation ON pmo_hub_disbursements (allocation_id, given_at DESC);
CREATE INDEX IF NOT EXISTS pmo_hub_disbursements_given_by ON pmo_hub_disbursements (given_by, given_at DESC);
CREATE INDEX IF NOT EXISTS pmo_hub_disbursements_advance ON pmo_hub_disbursements (advance_ref) WHERE advance_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS pmo_hub_disbursements_invoice ON pmo_hub_disbursements (invoice_ref) WHERE invoice_ref IS NOT NULL;
ALTER TABLE pmo_hub_disbursements ENABLE ROW LEVEL SECURITY; -- no policy: only the doors below (owner pmis_definer, BYPASSRLS)
REVOKE ALL ON pmo_hub_disbursements FROM PUBLIC;
GRANT SELECT, INSERT ON pmo_hub_disbursements TO pmis_definer;

-- The doors read the position and its assignments as pmis_definer; nothing wider.
GRANT SELECT ON public.roles, public.user_role_assignments TO pmis_definer;
-- The allocation/disburse doors read the real project and the advance register record.
-- Guarded for lexicographic fresh order: 12323 sorts before the 9xxx migrations
-- that create public.projects, so on an empty database the grant is skipped here
-- and re-applied by db/sql/app_grants.sql after every migrate deploy (in numeric
-- apply order projects exists and the grant lands exactly as written).
DO $$
BEGIN
  IF to_regclass('public.projects') IS NOT NULL THEN
    EXECUTE 'GRANT SELECT (id, region_id) ON public.projects TO pmis_definer';
  END IF;
END $$;
GRANT SELECT (register_key, entity_id, version_no, data) ON public.register_records TO pmis_definer;
GRANT SELECT (id) ON public.users TO pmis_definer;

-- ---------------------------------------------------------------------------
-- Who is the advisor: an active assignment of the active FIN_ADVISOR
-- position for the signed-in actor (app_actor, the 9613 context), right now.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.pmo_hub_is_advisor() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor();
BEGIN
  IF actor IS NULL THEN RETURN false; END IF;
  -- One holder door for the whole system (migration 1221): active, non-deleted,
  -- non-break-glass user, valid assignment, active role, and the assignment
  -- scope the admin gave (region scope plus the financial_advances module).
  -- Guarded dynamic call: before 1221 lands the door does not exist, so fall
  -- back to the same active-assignment read directly (the position itself is
  -- seeded by 1221, so nobody is advisor until it lands; admins still pass
  -- through pmo_hub_require_advisor_or_admin).
  IF to_regprocedure('public.pmo_financial_advisor_ids()') IS NOT NULL THEN
    RETURN EXISTS (SELECT 1 FROM public.pmo_financial_advisor_ids() AS h(id) WHERE h.id = actor);
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.user_role_assignments a
    JOIN public.roles r ON r.id = a.role_id
    WHERE a.user_id = actor AND r.code = 'FIN_ADVISOR' AND r.is_active
      AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now()));
END $$;

-- Allocations are set by the advisor, or by an admin (System Admin or an all-regions
-- delegate of `settings` edit, the 9613 admin rule). Giving is advisor-only and does
-- NOT pass through here.
CREATE OR REPLACE FUNCTION public.pmo_hub_require_advisor_or_admin() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF public.pmo_hub_is_advisor() THEN RETURN; END IF;
  PERFORM public.calc_require_admin('settings', true);
END $$;

-- One allocation as the API returns it, with given and remaining against its cap.
CREATE OR REPLACE FUNCTION public.pmo_hub_allocation_row(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT jsonb_build_object(
      'id', a.id, 'funding_source_id', a.funding_source_id, 'funding_source_name', s.name,
      'project_id', a.project_id, 'currency', a.currency,
      'allocated_amount', a.allocated_amount,
      'given', coalesce(g.given, 0),
      'remaining', a.allocated_amount - coalesce(g.given, 0),
      'disbursements', coalesce(g.n, 0),
      'status', a.status, 'reason', a.reason,
      'created_by', a.created_by, 'created_at', a.created_at,
      'updated_by', a.updated_by, 'updated_at', a.updated_at)
    INTO row
  FROM public.pmo_hub_allocations a
  JOIN public.pmo_funding_sources s ON s.id = a.funding_source_id
  LEFT JOIN (
    SELECT allocation_id, count(*) AS n, sum(amount) AS given
    FROM public.pmo_hub_disbursements GROUP BY allocation_id
  ) g ON g.allocation_id = a.id
  WHERE a.id = p_id;
  IF row IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This allocation does not exist.')); END IF;
  RETURN row;
END $$;

-- Set a central allocation cap for one project against one funding source
-- (advisor or admin, a reason, audited). The currency is the source currency.
CREATE OR REPLACE FUNCTION public.pmo_hub_allocation_create(p_funding_source uuid, p_project uuid, p_currency text, p_allocated numeric, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE src record; id uuid;
BEGIN
  PERFORM public.pmo_hub_require_advisor_or_admin();
  PERFORM public.calc_require_reason(p_reason);
  IF p_project IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/project_id', 'invalid', 'A project.')));
  END IF;
  IF p_currency IS NULL OR p_currency !~ '^[A-Z]{3}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/currency', 'invalid', 'A three-letter currency code.')));
  END IF;
  IF p_allocated IS NULL OR p_allocated <= 0 OR p_allocated > 1000000000000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/allocated_amount', 'out_of_range', 'A number above 0 and up to 1e12.')));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.projects WHERE projects.id = p_project) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/project_id', 'not_found', 'No project with this id.')));
  END IF;
  SELECT * INTO src FROM public.pmo_funding_sources WHERE pmo_funding_sources.id = p_funding_source FOR UPDATE;
  IF src.id IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This funding source does not exist.')); END IF;
  IF src.status <> 'active' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/funding_source_id', 'closed', 'A closed source takes no new allocation.')));
  END IF;
  IF p_currency <> src.currency THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/currency', 'currency_mismatch', 'The allocation currency is the funding source currency.')));
  END IF;
  IF EXISTS (SELECT 1 FROM public.pmo_hub_allocations
             WHERE funding_source_id = p_funding_source AND project_id = p_project
               AND currency = p_currency AND status = 'active') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/project_id', 'duplicate', 'One active allocation per funding source, project and currency; update it instead.')));
  END IF;
  INSERT INTO public.pmo_hub_allocations (funding_source_id, project_id, currency, allocated_amount, reason, created_by, updated_by)
  VALUES (p_funding_source, p_project, p_currency, round(p_allocated, 2), btrim(p_reason), public.app_actor(), public.app_actor())
  RETURNING pmo_hub_allocations.id INTO id;
  PERFORM public.log_audit_write('pmo_hub_allocation_created', 'pmo_hub_allocation', id::text, NULL, public.pmo_hub_allocation_row(id), btrim(p_reason));
  RETURN public.pmo_hub_allocation_row(id);
END $$;

-- Change an allocation cap and/or close or reopen it (advisor or admin, a reason,
-- audited). The cap never drops below what was already given against it; the source,
-- project and currency of an allocation never change.
CREATE OR REPLACE FUNCTION public.pmo_hub_allocation_update(p_id uuid, p_allocated numeric, p_status text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE prev jsonb; given numeric;
BEGIN
  PERFORM public.pmo_hub_require_advisor_or_admin();
  PERFORM public.calc_require_reason(p_reason);
  IF p_allocated IS NULL OR p_allocated <= 0 OR p_allocated > 1000000000000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/allocated_amount', 'out_of_range', 'A number above 0 and up to 1e12.')));
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('active', 'closed') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/status', 'invalid', 'active or closed.')));
  END IF;
  PERFORM 1 FROM public.pmo_hub_allocations WHERE pmo_hub_allocations.id = p_id FOR UPDATE;
  SELECT public.pmo_hub_allocation_row(p_id) INTO prev;
  SELECT coalesce(sum(amount), 0) INTO given FROM public.pmo_hub_disbursements WHERE allocation_id = p_id;
  IF round(p_allocated, 2) < given THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/allocated_amount', 'below_given', 'The cap cannot drop below what was already given.')));
  END IF;
  IF p_status = 'active' AND EXISTS (
       SELECT 1 FROM public.pmo_hub_allocations a
       JOIN public.pmo_hub_allocations b ON b.id = p_id
       WHERE a.id <> p_id AND a.status = 'active'
         AND a.funding_source_id = b.funding_source_id AND a.project_id = b.project_id AND a.currency = b.currency) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/status', 'duplicate', 'Another active allocation already caps this source, project and currency.')));
  END IF;
  UPDATE public.pmo_hub_allocations
  SET allocated_amount = round(p_allocated, 2), status = p_status, reason = btrim(p_reason),
      updated_by = public.app_actor(), updated_at = clock_timestamp()
  WHERE id = p_id;
  PERFORM public.log_audit_write('pmo_hub_allocation_updated', 'pmo_hub_allocation', p_id::text, prev, public.pmo_hub_allocation_row(p_id), btrim(p_reason));
  RETURN public.pmo_hub_allocation_row(p_id);
END $$;

-- Give expense money out of the hub against one allocation. FIN_ADVISOR only:
-- anyone else is refused explicitly, admins included — an admin assigns the position,
-- the advisor gives. Both limits are checked under row locks (source, then allocation):
-- the allocation cap and the source balance (received minus already given).
CREATE OR REPLACE FUNCTION public.pmo_hub_disburse(p_allocation uuid, p_amount numeric, p_currency text, p_advance_ref uuid, p_invoice_ref uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE alloc public.pmo_hub_allocations%ROWTYPE; src record;
        amt numeric := round(p_amount, 2); given_alloc numeric; given_source numeric;
        received numeric; rates_missing boolean; id uuid; req_id uuid; req_state text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.pmo_hub_is_advisor() THEN
    RAISE EXCEPTION 'only the Financial Advisor gives money out of the Financial Hub' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > 1000000000000 OR amt <= 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/amount', 'out_of_range', 'A number above 0 and up to 1e12.')));
  END IF;
  IF p_currency IS NULL OR p_currency !~ '^[A-Z]{3}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/currency', 'invalid', 'A three-letter currency code.')));
  END IF;
  SELECT funding_source_id INTO alloc.funding_source_id FROM public.pmo_hub_allocations WHERE pmo_hub_allocations.id = p_allocation;
  IF alloc.funding_source_id IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This allocation does not exist.')); END IF;
  -- Lock order is always source, then allocation (allocation_create locks the source).
  SELECT * INTO src FROM public.pmo_funding_sources WHERE pmo_funding_sources.id = alloc.funding_source_id FOR UPDATE;
  SELECT * INTO alloc FROM public.pmo_hub_allocations WHERE pmo_hub_allocations.id = p_allocation FOR UPDATE;
  -- Sole disburser for THIS project: the advisor's assignment scope must cover
  -- the allocation project's region (1221 project door), not merely exist.
  IF to_regprocedure('public.pmo_assert_financial_advisor(uuid,uuid)') IS NOT NULL THEN
    PERFORM public.pmo_assert_financial_advisor(public.app_actor(), alloc.project_id);
  END IF; -- before 1221 lands, pmo_hub_is_advisor above is the only holder check
  IF alloc.status <> 'active' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/allocation_id', 'closed', 'A closed allocation gives no more money.')));
  END IF;
  IF src.status <> 'active' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/allocation_id', 'source_closed', 'The funding source is closed.')));
  END IF;
  IF p_currency <> alloc.currency THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/currency', 'currency_mismatch', 'Money is given in the allocation currency.')));
  END IF;
  -- Project limit: given against this allocation + this amount <= the cap.
  SELECT coalesce(sum(amount), 0) INTO given_alloc FROM public.pmo_hub_disbursements WHERE allocation_id = p_allocation;
  IF given_alloc + amt > alloc.allocated_amount THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/amount', 'exceeds_allocation', 'The given total cannot pass the allocation cap for this project.')));
  END IF;
  -- Source balance: received (converted to the source currency, never guessed)
  -- minus everything already given from this source, across all its allocations.
  SELECT coalesce(bool_or(public.pmo07_fx_convert(d.amount, d.currency, src.currency, d.received_date) IS NULL), false),
         coalesce(sum(public.pmo07_fx_convert(d.amount, d.currency, src.currency, d.received_date)), 0)
    INTO rates_missing, received
  FROM public.pmo_funding_disbursements d WHERE d.source_id = src.id;
  IF rates_missing THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/amount', 'missing_rate', 'No rate converts a received amount to the source currency; the source balance cannot be proven.')));
  END IF;
  SELECT coalesce(sum(h.amount), 0) INTO given_source
  FROM public.pmo_hub_disbursements h
  JOIN public.pmo_hub_allocations a ON a.id = h.allocation_id
  WHERE a.funding_source_id = src.id;
  IF given_source + amt > received THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/amount', 'exceeds_source_balance', 'The given total cannot pass the money received against this funding source.')));
  END IF;
  INSERT INTO public.pmo_hub_disbursements (allocation_id, amount, currency, advance_ref, invoice_ref, reason, given_by)
  VALUES (p_allocation, amt, p_currency, p_advance_ref, p_invoice_ref, btrim(p_reason), public.app_actor())
  RETURNING pmo_hub_disbursements.id INTO id;
  PERFORM public.log_audit_write('pmo_hub_disbursement_given', 'pmo_hub_disbursement', id::text, NULL,
    jsonb_build_object('id', id, 'allocation_id', p_allocation, 'funding_source_id', src.id,
      'project_id', alloc.project_id, 'amount', amt, 'currency', p_currency,
      'advance_ref', p_advance_ref, 'invoice_ref', p_invoice_ref), btrim(p_reason));
  -- The specialist's act closes the unified custody request by itself: when the
  -- advance register record names its PMO request (12527) and that request still
  -- waits with the specialist, complete it here so the plan reflects at once.
  -- Guarded: carriers without the request register simply skip this.
  IF p_advance_ref IS NOT NULL AND to_regclass('public.pmo_requests') IS NOT NULL
     AND to_regprocedure('public.pmo_request_transition(uuid,text,text,text)') IS NOT NULL THEN
    SELECT nullif(rr.data ->> 'pmo_request_id', '')::uuid INTO req_id
    FROM public.register_records rr
    WHERE rr.register_key = 'financial_advances' AND rr.entity_id = p_advance_ref
      AND nullif(rr.data ->> 'pmo_request_id', '') IS NOT NULL
    ORDER BY rr.version_no DESC LIMIT 1;
    IF req_id IS NOT NULL THEN
      EXECUTE 'SELECT state FROM public.pmo_requests WHERE id = $1 AND kind = ''advance''' INTO req_state USING req_id;
      IF req_state = 'in_preparation' THEN
        EXECUTE 'SELECT public.pmo_request_transition($1, ''complete'', $2, NULL)' USING req_id, btrim(p_reason);
      END IF;
    END IF;
  END IF;
  RETURN jsonb_build_object(
    'id', id, 'allocation_id', p_allocation, 'funding_source_id', src.id,
    'project_id', alloc.project_id, 'amount', amt, 'currency', p_currency,
    'advance_ref', p_advance_ref, 'invoice_ref', p_invoice_ref,
    'given_by', public.app_actor(),
    'allocation', public.pmo_hub_allocation_row(p_allocation),
    'source_received', received, 'source_given', given_source + amt,
    'source_balance', received - given_source - amt);
END $$;

-- The hub report: per project (allocated / given / remaining, per currency), the PMO
-- totals per currency (never summed across currencies), per-source received / given /
-- balance, and the allocations themselves (500-row cap, newest first).
CREATE OR REPLACE FUNCTION public.pmo_hub_report_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE res jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  WITH alloc AS (
    SELECT a.*, coalesce(g.given, 0) AS given, coalesce(g.n, 0) AS n
    FROM public.pmo_hub_allocations a
    LEFT JOIN (SELECT allocation_id, count(*) AS n, sum(amount) AS given
               FROM public.pmo_hub_disbursements GROUP BY allocation_id) g
      ON g.allocation_id = a.id
  ),
  per_project AS (
    SELECT project_id, currency,
           sum(allocated_amount) FILTER (WHERE status = 'active') AS allocated,
           sum(given) AS given,
           coalesce(sum(allocated_amount) FILTER (WHERE status = 'active'), 0) - sum(given) AS remaining,
           count(*) AS allocations, sum(n) AS disbursements
    FROM alloc GROUP BY project_id, currency
  ),
  per_currency AS (
    SELECT currency,
           coalesce(sum(allocated_amount) FILTER (WHERE status = 'active'), 0) AS allocated,
           sum(given) AS given,
           coalesce(sum(allocated_amount) FILTER (WHERE status = 'active'), 0) - sum(given) AS remaining,
           count(DISTINCT project_id) AS projects, count(*) AS allocations, sum(n) AS disbursements
    FROM alloc GROUP BY currency
  ),
  per_source AS (
    SELECT s.id, s.name, s.currency, s.status, s.committed_amount,
           coalesce(r.rates_missing, false) AS rates_missing,
           CASE WHEN coalesce(r.rates_missing, false) THEN NULL ELSE coalesce(r.received, 0) END AS received,
           coalesce(h.given, 0) AS given,
           CASE WHEN coalesce(r.rates_missing, false) THEN NULL
                ELSE coalesce(r.received, 0) - coalesce(h.given, 0) END AS balance,
           coalesce(h.allocated, 0) AS allocated
    FROM public.pmo_funding_sources s
    LEFT JOIN (
      SELECT d.source_id,
             bool_or(public.pmo07_fx_convert(d.amount, d.currency, s2.currency, d.received_date) IS NULL) AS rates_missing,
             sum(public.pmo07_fx_convert(d.amount, d.currency, s2.currency, d.received_date)) AS received
      FROM public.pmo_funding_disbursements d
      JOIN public.pmo_funding_sources s2 ON s2.id = d.source_id
      GROUP BY d.source_id
    ) r ON r.source_id = s.id
    LEFT JOIN (
      SELECT a.funding_source_id,
             coalesce(sum(a.allocated_amount) FILTER (WHERE a.status = 'active'), 0) AS allocated,
             coalesce(sum(g.given), 0) AS given
      FROM public.pmo_hub_allocations a
      LEFT JOIN (SELECT allocation_id, sum(amount) AS given
                 FROM public.pmo_hub_disbursements GROUP BY allocation_id) g
        ON g.allocation_id = a.id
      GROUP BY a.funding_source_id
    ) h ON h.funding_source_id = s.id
    WHERE h.funding_source_id IS NOT NULL
  )
  SELECT jsonb_build_object(
    'is_advisor', public.pmo_hub_is_advisor(),
    'can_disburse', public.pmo_hub_is_advisor(),
    'can_edit', (public.pmo_hub_is_advisor()
                 OR (public.app_actor_is_admin('settings', 'edit')
                     AND public.app_actor_region_filter('settings', 'edit') IS NULL)),
    'projects', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'project_id', project_id, 'currency', currency,
        'allocated', coalesce(allocated, 0), 'given', given, 'remaining', remaining,
        'allocations', allocations, 'disbursements', disbursements)
        ORDER BY project_id, currency) FROM per_project), '[]'::jsonb),
    'totals', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'currency', currency, 'allocated', allocated, 'given', given, 'remaining', remaining,
        'projects', projects, 'allocations', allocations, 'disbursements', disbursements)
        ORDER BY currency) FROM per_currency), '[]'::jsonb),
    'sources', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', id, 'name', name, 'currency', currency, 'status', status,
        'committed_amount', committed_amount, 'received', received,
        'allocated', allocated, 'given', given, 'balance', balance,
        'rates_missing', rates_missing) ORDER BY name) FROM per_source), '[]'::jsonb),
    'allocations', coalesce((SELECT jsonb_agg(public.pmo_hub_allocation_row(a.id) ORDER BY a.created_at DESC)
        FROM (SELECT id, created_at FROM public.pmo_hub_allocations ORDER BY created_at DESC LIMIT 500) a), '[]'::jsonb))
    INTO res;
  RETURN res;
END $$;

-- Who holds the advisor position now, and whether the caller may assign it.
CREATE OR REPLACE FUNCTION public.pmo_hub_advisor_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE res jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT jsonb_build_object(
    'role', (SELECT jsonb_build_object('id', r.id, 'code', r.code, 'name_en', r.name_en,
               'name_ar', r.name_ar, 'is_active', r.is_active)
             FROM public.roles r WHERE r.code = 'FIN_ADVISOR'),
    'is_advisor', public.pmo_hub_is_advisor(),
    'can_assign', (public.app_actor_is_admin('settings', 'edit')
                   AND public.app_actor_region_filter('settings', 'edit') IS NULL),
    'advisors', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'assignment_id', a.id, 'user_id', a.user_id,
        'valid_from', a.valid_from, 'valid_to', a.valid_to,
        'active', (a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())))
        ORDER BY a.valid_from DESC)
      FROM public.user_role_assignments a
      JOIN public.roles r ON r.id = a.role_id
      WHERE r.code = 'FIN_ADVISOR'
        AND (a.valid_to IS NULL OR a.valid_to > now())), '[]'::jsonb))
    INTO res;
  RETURN res;
END $$;

-- Assign the advisor position to a user. Admin only (System Admin or an all-regions
-- delegate of `settings` edit), a reason, audited. The assignment itself goes through
-- the existing identity door idm_assign (no second assignment engine), with the scope
-- the admin names explicitly: all regions/modules, or the named ones — never a silent
-- all-scope default. A user who already holds the position actively is refused.
CREATE OR REPLACE FUNCTION public.pmo_hub_advisor_assign(p_user uuid, p_all_regions boolean, p_region_ids integer[], p_all_modules boolean, p_module_keys text[], p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.roles%ROWTYPE; aid uuid;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_user IS NULL OR NOT EXISTS (SELECT 1 FROM public.users WHERE users.id = p_user) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/user_id', 'not_found', 'No user with this id.')));
  END IF;
  SELECT * INTO r FROM public.roles WHERE code = 'FIN_ADVISOR' AND is_active;
  IF r.id IS NULL THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The Financial Advisor position does not exist or is disabled.'));
  END IF;
  IF r.default_profile_id IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/user_id', 'no_default_profile', 'The Financial Advisor position has no default permission profile; set one in Settings first.')));
  END IF;
  IF coalesce(p_all_regions, false) = false AND coalesce(array_length(p_region_ids, 1), 0) = 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/region_ids', 'invalid', 'All regions, or the named regions.')));
  END IF;
  IF coalesce(p_all_modules, false) = false AND coalesce(array_length(p_module_keys, 1), 0) = 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/module_keys', 'invalid', 'All modules, or the named modules.')));
  END IF;
  IF EXISTS (SELECT 1 FROM public.user_role_assignments a
             WHERE a.user_id = p_user AND a.role_id = r.id
               AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This user already holds the Financial Advisor position.'));
  END IF;
  aid := public.idm_assign(p_user, r.id, 'entry', r.team, now(), NULL, true,
    coalesce(p_all_regions, false),
    CASE WHEN coalesce(p_all_regions, false) THEN ARRAY[]::int[] ELSE p_region_ids END,
    coalesce(p_all_modules, false),
    CASE WHEN coalesce(p_all_modules, false) THEN ARRAY[]::text[] ELSE p_module_keys END,
    ARRAY[r.default_profile_id], btrim(p_reason));
  PERFORM public.log_audit_write('pmo_hub_advisor_assigned', 'user_role_assignment', aid::text, NULL,
    jsonb_build_object('assignment_id', aid, 'user_id', p_user, 'role_id', r.id, 'role_code', r.code,
      'all_regions', coalesce(p_all_regions, false),
      'region_ids', CASE WHEN coalesce(p_all_regions, false) THEN ARRAY[]::int[] ELSE p_region_ids END,
      'all_modules', coalesce(p_all_modules, false),
      'module_keys', CASE WHEN coalesce(p_all_modules, false) THEN ARRAY[]::text[] ELSE p_module_keys END),
    btrim(p_reason));
  RETURN jsonb_build_object('assignment_id', aid, 'user_id', p_user,
    'role_id', r.id, 'role_code', r.code, 'advisors', public.pmo_hub_advisor_json());
END $$;

-- ---------------------------------------------------------------------------
-- The advances totals pass the project door (12312), guarded before it lands.
-- Both functions keep their 0406/0816 bodies exactly, with one clause added:
-- an advance of an excluded project is absent from the count and the amount,
-- the same rule the register list, the cost card and the invoices card use.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.finance_hub_advances(p_warn_days integer, OUT open_count bigint, OUT overdue_count bigint, OUT open_amount numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs integer[]; projs uuid[];
  door boolean := to_regprocedure('public.app_actor_project_filter(text,"PermissionAction")') IS NOT NULL;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'finance hub: sign in first' USING ERRCODE = 'insufficient_privilege'; END IF;
  regs := public.wf_actor_regions('financial_advances', 'view');
  IF regs IS NOT NULL AND cardinality(regs) = 0 THEN open_count := 0; overdue_count := 0; open_amount := NULL; RETURN; END IF;
  IF door THEN projs := public.app_actor_project_filter('financial_advances', 'view'::"PermissionAction"); END IF;
  SELECT count(*) FILTER (WHERE coalesce(r.data ->> 'advance_state', '') NOT IN ('settled', 'closed', 'cancelled')),
         count(*) FILTER (WHERE r.data ->> 'advance_state' IN ('disbursed', 'settlement_in_progress')
                          AND nullif(r.data ->> 'disbursed_date', '')::date < public.cal_today() - p_warn_days),
         sum(public.fin_balance(r.entity_id)) FILTER (WHERE coalesce(r.data ->> 'advance_state', '') NOT IN ('settled', 'closed', 'cancelled')
                                                      AND public.fin_amounts_visible(r.id, 'advance', r.data))
    INTO open_count, overdue_count, open_amount
  FROM public.register_records r
  WHERE r.register_key = 'financial_advances' AND r.record_type = 'advance' AND (regs IS NULL OR r.is_global OR r.region_id = ANY(regs))
    AND (NOT door OR projs IS NULL OR r.site_id IS NULL
         OR NOT EXISTS (SELECT 1 FROM public.sites ps WHERE ps.id = r.site_id
                          AND ps.project_id IS NOT NULL AND ps.project_id <> ALL(projs)))
    AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no);
END $$;

CREATE OR REPLACE FUNCTION public.finance_hub_outstanding()
RETURNS TABLE (custodian_user_id uuid, custodian_name text, site_id uuid, site_code text, site_name text, site_name_ar text, open_count bigint, open_amount numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs integer[]; projs uuid[];
  door boolean := to_regprocedure('public.app_actor_project_filter(text,"PermissionAction")') IS NOT NULL;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'finance hub: sign in first' USING ERRCODE = 'insufficient_privilege'; END IF;
  regs := public.wf_actor_regions('financial_advances', 'view');
  IF regs IS NOT NULL AND cardinality(regs) = 0 THEN RETURN; END IF;
  IF door THEN projs := public.app_actor_project_filter('financial_advances', 'view'::"PermissionAction"); END IF;
  RETURN QUERY
  SELECT nullif(r.data ->> 'custodian_user_id', '')::uuid,
         (SELECT u.display_name FROM public.users u WHERE u.id = nullif(r.data ->> 'custodian_user_id', '')::uuid),
         r.site_id,
         s.site_code,
         s.name,
         s.name_ar,
         count(*),
         sum(public.fin_balance(r.entity_id)) FILTER (WHERE public.fin_amounts_visible(r.id, 'advance', r.data))
  FROM public.register_records r
  LEFT JOIN public.sites s ON s.id = r.site_id
  WHERE r.register_key = 'financial_advances' AND r.record_type = 'advance'
    AND coalesce(r.data ->> 'advance_state', '') NOT IN ('settled', 'closed', 'cancelled')
    AND (regs IS NULL OR r.is_global OR r.region_id = ANY(regs))
    AND (NOT door OR projs IS NULL OR r.site_id IS NULL
         OR NOT EXISTS (SELECT 1 FROM public.sites ps WHERE ps.id = r.site_id
                          AND ps.project_id IS NOT NULL AND ps.project_id <> ALL(projs)))
    AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)
  GROUP BY 1, 2, 3, 4, 5, 6
  ORDER BY count(*) DESC, 2, 4;
END $$;

-- The two doors above call the 12312 project filter as pmis_definer; grant
-- exactly that one function, guarded on it existing (before 12312 lands the
-- guarded branch never calls it, and the sequence merges 12312 first).
DO $$
BEGIN
  IF to_regprocedure('public.app_actor_project_filter(text,"PermissionAction")') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.app_actor_project_filter(text,"PermissionAction") TO pmis_definer';
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Ownership and grants: the 9613 pattern. Doors only; no table grant to the app.
-- ---------------------------------------------------------------------------

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'pmo_hub_is_advisor()',
    'pmo_hub_require_advisor_or_admin()',
    'pmo_hub_allocation_row(uuid)',
    'pmo_hub_allocation_create(uuid,uuid,text,numeric,text)',
    'pmo_hub_allocation_update(uuid,numeric,text,text)',
    'pmo_hub_disburse(uuid,numeric,text,uuid,uuid,text)',
    'pmo_hub_report_json()',
    'pmo_hub_advisor_json()',
    'pmo_hub_advisor_assign(uuid,boolean,integer[],boolean,text[],text)',
    'finance_hub_advances(integer)',
    'finance_hub_outstanding()'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY[
      'pmo_hub_is_advisor()',
      'pmo_hub_require_advisor_or_admin()',
      'pmo_hub_allocation_row(uuid)',
      'pmo_hub_allocation_create(uuid,uuid,text,numeric,text)',
      'pmo_hub_allocation_update(uuid,numeric,text,text)',
      'pmo_hub_disburse(uuid,numeric,text,uuid,uuid,text)',
      'pmo_hub_report_json()',
      'pmo_hub_advisor_json()',
      'pmo_hub_advisor_assign(uuid,boolean,integer[],boolean,text[],text)',
      'finance_hub_advances(integer)',
      'finance_hub_outstanding()'
    ] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON public.pmo_hub_allocations, public.pmo_hub_disbursements FROM sham_app, pmis_app;
  END IF;
  -- The assign door calls the existing identity door as pmis_definer; grant exactly
  -- that one function (resolved by name, whatever its exact signature is).
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'idm_assign'
             AND pronamespace = 'public'::regnamespace) THEN
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer',
      (SELECT oid::regprocedure FROM pg_proc
       WHERE proname = 'idm_assign' AND pronamespace = 'public'::regnamespace
       ORDER BY oid LIMIT 1));
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Data reset (the 9613 lesson): both hub tables join the reset plan and the
-- delete order, disbursements before allocations before funding sources, so
-- the plan never errors on an undecided table. Idempotent, like 9613.
-- ---------------------------------------------------------------------------
GRANT SELECT, DELETE ON public.pmo_hub_allocations, public.pmo_hub_disbursements TO pmis_reset_owner;

DO $$
DECLARE def text;
  marker text := '(''document_site_overrides'', ''delete'', ''documents'', ''ARRAY[''''documents'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_hub_allocations''' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_plan: the document_site_overrides row was not found';
    END IF;
    def := replace(def, marker, marker
      || ' (''pmo_hub_allocations'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),'
      || ' (''pmo_hub_disbursements'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE r record; def text; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''pmo_hub_allocations''' IN def) > 0 THEN
      found := true;
    ELSIF position('''pmo_funding_disbursements'', ''pmo_funding_sources'',' IN def) > 0 THEN
      def := replace(def, '''pmo_funding_disbursements'', ''pmo_funding_sources'',',
        '''pmo_hub_disbursements'', ''pmo_hub_allocations'', ''pmo_funding_disbursements'', ''pmo_funding_sources'',');
      EXECUTE def;
      found := true;
    ELSIF position('''register_record_locks'', ''register_records'',' IN def) > 0 THEN
      -- Lexicographic fresh order: 9613 has not patched the delete order yet.
      -- Insert the hub tables after register_records, keeping the exact
      -- 9613 anchor substring intact so its later patch still applies and
      -- puts the funding tables before register_records.
      def := replace(def, '''register_record_locks'', ''register_records'',',
        '''register_record_locks'', ''register_records'', ''pmo_hub_disbursements'', ''pmo_hub_allocations'',');
      EXECUTE def;
      found := true;
    END IF;
  END LOOP;
  IF NOT found THEN
    RAISE EXCEPTION 'data_reset_core: the pmo_funding delete-order anchor was not found';
  END IF;
END $$;
