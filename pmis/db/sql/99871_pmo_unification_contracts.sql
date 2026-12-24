-- PMO register unification (Master decision 397, item 10): contracts stay ONE central register,
-- owned by PMO, read from two perspectives (PMO sees all it is allowed; a project sees only its own
-- records, filtered server- and database-side by project scope). No second register, no per-project copy.
-- A contract links project, plan item, unified request, responsible, due date, procurement, invoice,
-- signature and supplier. Linkage is all-or-none mandatory: a legacy unlinked row stays central-only,
-- a linked row carries every link, enforced by FK where a real table exists and CHECK everywhere;
-- partial linkage is refused on every write path. A missing pmo_contracts table fails loudly.
-- Mirror: pmis/db/sql/99871_pmo_unification_contracts.sql (byte-identical).
-- Renumbered from 12623, then from 9994 on the 2026-12-20 union with main a3ac8596:
-- lexicographic replay ran 12623 before 9613_pmo07_finance created public.pmo_contracts,
-- failing the fresh-database gate, and 9994 is site_hub_automation_late_binding on main;
-- 99871 sorts after 9613/9636 and before the 9997/9998 final sweeps.
SELECT set_config('app.region_ids', '*', true);

DO $$ BEGIN
  IF to_regclass('public.pmo_contracts') IS NULL THEN
    RAISE EXCEPTION '99871: public.pmo_contracts missing; refusing silent no-op';
  END IF;
  IF to_regclass('public.projects') IS NULL OR to_regclass('public.users') IS NULL
     OR to_regclass('public.register_records') IS NULL THEN
    RAISE EXCEPTION '99871: linkage target missing (projects/users/register_records)';
  END IF;
END $$;

-- Typed linkage columns. FK to the real tables (projects, users); procurement is a register
-- (register_records, register_key='procurement'; the legacy procurement_records projection table
-- was retired by 3991), so procurement_ref is a logical register reference (the 9636 convention)
-- whose same-project truth the guard below enforces, like plan item and unified request.
ALTER TABLE public.pmo_contracts
  ADD COLUMN IF NOT EXISTS project_ref uuid REFERENCES public.projects (id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS linkage_source text,
  ADD COLUMN IF NOT EXISTS plan_item_ref uuid,
  ADD COLUMN IF NOT EXISTS pmo_request_ref uuid,
  ADD COLUMN IF NOT EXISTS responsible_ref uuid REFERENCES public.users (id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS due_date date,
  ADD COLUMN IF NOT EXISTS procurement_ref uuid,
  ADD COLUMN IF NOT EXISTS invoice_ref text,
  ADD COLUMN IF NOT EXISTS signature_ref text,
  ADD COLUMN IF NOT EXISTS supplier_ref text;

-- If an earlier draft of this migration left a wrongly typed column, fail explicitly instead of
-- silently keeping it.
DO $$ DECLARE bad text;
BEGIN
  SELECT string_agg(column_name || ':' || data_type, ', ') INTO bad
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'pmo_contracts'
    AND ((column_name IN ('project_ref','responsible_ref','procurement_ref') AND data_type <> 'uuid')
      OR (column_name IN ('linkage_source','invoice_ref','signature_ref','supplier_ref') AND data_type <> 'text')
      OR (column_name IN ('plan_item_ref','pmo_request_ref') AND data_type <> 'uuid')
      OR (column_name = 'due_date' AND data_type <> 'date'));
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION '99871: linkage column type mismatch: %', bad;
  END IF;
END $$;

-- Conditional linkage by the REAL source (decision 429): legacy unlinked stays
-- central-only; direct carries no plan item and no formal request; plan carries a
-- real plan row only; pmo_request carries a real unified request AND its plan
-- item. Same-project truth is enforced by the trigger below, fail closed.
ALTER TABLE public.pmo_contracts DROP CONSTRAINT IF EXISTS pmo_contracts_linkage_all_or_none;
ALTER TABLE public.pmo_contracts ADD CONSTRAINT pmo_contracts_linkage_all_or_none CHECK (
  (linkage_source IS NULL AND project_ref IS NULL AND plan_item_ref IS NULL AND pmo_request_ref IS NULL
   AND responsible_ref IS NULL AND due_date IS NULL AND procurement_ref IS NULL
   AND invoice_ref IS NULL AND signature_ref IS NULL AND supplier_ref IS NULL)
  OR
  (linkage_source IN ('direct','plan','pmo_request')
   AND project_ref IS NOT NULL AND responsible_ref IS NOT NULL AND due_date IS NOT NULL
   AND procurement_ref IS NOT NULL
   AND btrim(coalesce(invoice_ref,'')) <> '' AND btrim(coalesce(signature_ref,'')) <> ''
   AND btrim(coalesce(supplier_ref,'')) <> ''
   AND (CASE linkage_source
          WHEN 'direct' THEN plan_item_ref IS NULL AND pmo_request_ref IS NULL
          WHEN 'plan' THEN plan_item_ref IS NOT NULL AND pmo_request_ref IS NULL
          ELSE plan_item_ref IS NOT NULL AND pmo_request_ref IS NOT NULL END))
);
CREATE OR REPLACE FUNCTION public.pmo_contracts_linkage_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE ok boolean;
BEGIN
  IF NEW.linkage_source IS NULL THEN RETURN NEW; END IF;
  -- A fake project/responsible is refused by its FK (23503), not by this guard: let the FK fire.
  IF NOT EXISTS (SELECT 1 FROM public.projects p WHERE p.id = NEW.project_ref)
     OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = NEW.responsible_ref) THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.register_records r
                   JOIN public.sites s ON s.id = r.site_id
                  WHERE r.register_key = 'procurement' AND r.entity_id = NEW.procurement_ref
                    AND r.is_current AND r.state <> 'voided' AND s.project_id = NEW.project_ref) THEN
    RAISE EXCEPTION 'procurement must be a real procurement register record of this project'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.linkage_source = 'direct' THEN RETURN NEW; END IF;
  ok := false;
  IF NEW.linkage_source = 'plan' THEN
    IF to_regclass('public.daily_plan_rows') IS NOT NULL THEN
      EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.daily_plan_rows r WHERE r.id = $1 AND r.project_id = $2)'
        INTO ok USING NEW.plan_item_ref, NEW.project_ref;
    END IF;
    IF NOT ok THEN RAISE EXCEPTION 'plan item must be a real plan row of this project' USING ERRCODE = 'check_violation'; END IF;
  ELSE
    IF to_regclass('public.pmo_requests') IS NOT NULL THEN
      EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.pmo_requests q JOIN public.daily_plan_rows r ON r.id = $2 '
              || 'WHERE q.id = $1 AND q.project_id = $3 AND r.project_id = $3)'
        INTO ok USING NEW.pmo_request_ref, NEW.plan_item_ref, NEW.project_ref;
    END IF;
    IF NOT ok THEN RAISE EXCEPTION 'PMO request and its plan item must be real and of this project' USING ERRCODE = 'check_violation'; END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS pmo_contracts_linkage_guard_tg ON public.pmo_contracts;
CREATE TRIGGER pmo_contracts_linkage_guard_tg
  BEFORE INSERT OR UPDATE OF linkage_source, project_ref, plan_item_ref, pmo_request_ref, procurement_ref ON public.pmo_contracts
  FOR EACH ROW EXECUTE FUNCTION public.pmo_contracts_linkage_guard();
REVOKE ALL ON FUNCTION public.pmo_contracts_linkage_guard() FROM PUBLIC;
ALTER TABLE public.pmo_contracts DROP CONSTRAINT IF EXISTS pmo_contracts_linkage_ref_shape;
ALTER TABLE public.pmo_contracts ADD CONSTRAINT pmo_contracts_linkage_ref_shape CHECK (
  (invoice_ref IS NULL OR (invoice_ref = btrim(invoice_ref) AND char_length(invoice_ref) BETWEEN 1 AND 200))
  AND (signature_ref IS NULL OR (signature_ref = btrim(signature_ref) AND char_length(signature_ref) BETWEEN 1 AND 200))
  AND (supplier_ref IS NULL OR (supplier_ref = btrim(supplier_ref) AND char_length(supplier_ref) BETWEEN 1 AND 200))
);
ALTER TABLE public.pmo_contracts DROP CONSTRAINT IF EXISTS pmo_contracts_due_date_order;
ALTER TABLE public.pmo_contracts ADD CONSTRAINT pmo_contracts_due_date_order CHECK (
  due_date IS NULL OR start_date IS NULL OR due_date >= start_date
);

CREATE INDEX IF NOT EXISTS pmo_contracts_pmo_project_ref_idx ON public.pmo_contracts (project_ref);
CREATE INDEX IF NOT EXISTS pmo_contracts_pmo_procurement_ref_idx ON public.pmo_contracts (procurement_ref);
COMMENT ON TABLE public.pmo_contracts IS 'PMO register unification (decision 397): one central PMO-owned register, two perspectives (PMO all allowed, project only its own, filtered server- and database-side); all-or-none mandatory project/plan/request/responsible/due/procurement/invoice/signature/supplier linkage; no per-project copy.';

-- Restrictive project isolation: when isolation is on, a contract is visible/writable only to its
-- project's members (or System Admin/job/seed). A linked row follows project_ref; a legacy row
-- follows its site's project; a row with neither stays central-only and never leaks to a project.
-- This only narrows existing policies.
ALTER TABLE public.pmo_contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_contracts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS pmo_contracts_project_isolation ON public.pmo_contracts;
DO $$
DECLARE
  roles text;
BEGIN
  -- Named roles only, never PUBLIC (9997): the list is built from pg_roles because at this
  -- point of lexicographic migration order the sham_* spellings may not exist yet on a fresh
  -- database (the 8853 rename keeps the OID, so a policy naming pmis_* follows it).
  SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO roles
    FROM unnest(ARRAY['sham_app', 'pmis_app', 'sham_migrator', 'pmis_migrator',
                      'sham_reset_owner', 'pmis_reset_owner', 'sham_definer', 'pmis_definer',
                      'sham_identity_owner', 'pmis_identity_owner']) WITH ORDINALITY AS want(rolname, ord)
   WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname);
  IF roles IS NULL THEN
    RAISE EXCEPTION 'no application/owner role exists; refusing to create the PMO isolation policy';
  END IF;
  EXECUTE format('CREATE POLICY pmo_contracts_project_isolation ON public.pmo_contracts AS RESTRICTIVE FOR ALL TO %s
  USING (
    NOT (SELECT public.app_project_isolation_on())
    OR public.app_is_seeding()
    OR public.app_actor_is_system_admin()
    OR public.app_project_job_context()
    OR (project_ref IS NOT NULL AND public.app_project_visible(project_ref))
    OR (project_ref IS NULL AND site_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM public.sites s
          WHERE s.id = pmo_contracts.site_id AND s.project_id IS NOT NULL
            AND public.app_project_visible(s.project_id)))
  )
  WITH CHECK (
    NOT (SELECT public.app_project_isolation_on())
    OR public.app_is_seeding()
    OR public.app_actor_is_system_admin()
    OR public.app_project_job_context()
    OR (project_ref IS NOT NULL AND public.app_project_visible(project_ref))
    OR (project_ref IS NULL AND site_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM public.sites s
          WHERE s.id = pmo_contracts.site_id AND s.project_id IS NOT NULL
            AND public.app_project_visible(s.project_id)))
  )', roles);
END $$;

-- One register, two perspectives, one filtered set: 'project' + project id returns only that
-- project's contracts (member or System Admin; unknown or unjoined project answers not_found,
-- fail-closed; unlinked legacy rows never enter a project perspective); 'pmo' returns every row
-- the caller is allowed to see. Search and totals come from the same filtered set, so screen,
-- search, links, export and totals cannot leak another project's rows or sums. Signing reflects
-- as state/signature_ref on this one register.
CREATE OR REPLACE FUNCTION public.pmo_contracts_register(p_perspective text, p_project_id uuid DEFAULT NULL, p_search text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE rows_json jsonb; total int; value_sum numeric;
BEGIN
  IF p_perspective NOT IN ('pmo','project') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'perspective must be pmo or project.'));
  END IF;
  IF p_perspective = 'project' THEN
    IF p_project_id IS NULL
       OR NOT EXISTS (SELECT 1 FROM public.projects p WHERE p.id = p_project_id)
       OR NOT (public.app_actor_is_system_admin() OR public.app_project_job_context()
               OR EXISTS (SELECT 1 FROM public.project_members m
                          WHERE m.project_id = p_project_id AND m.user_id = public.app_actor())) THEN
      PERFORM public.wf_err('not_found');
    END IF;
  END IF;
  WITH filtered AS (
    SELECT c.id, c.contract_ref, c.title_en, c.title_ar, c.state, c.contract_value, c.currency,
           c.site_id, c.project_ref, c.plan_item_ref, c.pmo_request_ref, c.responsible_ref,
           c.due_date, c.procurement_ref, c.invoice_ref, c.signature_ref, c.supplier_ref
    FROM public.pmo_contracts c
    LEFT JOIN public.sites s ON s.id = c.site_id
    WHERE (CASE WHEN p_perspective = 'project'
                THEN coalesce(c.project_ref, s.project_id) = p_project_id
                     AND c.project_ref IS NOT NULL
                ELSE public.app_actor_is_system_admin() OR public.app_project_job_context()
                     OR (coalesce(c.project_ref, s.project_id) IS NOT NULL
                         AND EXISTS (SELECT 1 FROM public.project_members m
                                     WHERE m.project_id = coalesce(c.project_ref, s.project_id)
                                       AND m.user_id = public.app_actor()))
           END)
      AND (p_search IS NULL OR btrim(p_search) = ''
           OR c.contract_ref ILIKE '%' || btrim(p_search) || '%'
           OR coalesce(c.title_en,'') ILIKE '%' || btrim(p_search) || '%'
           OR c.id::text ILIKE '%' || btrim(p_search) || '%')
  )
  SELECT coalesce(jsonb_agg(to_jsonb(filtered) ORDER BY contract_ref), '[]'::jsonb),
         count(*)::int, coalesce(sum(contract_value), 0)
    INTO rows_json, total, value_sum
  FROM filtered;
  RETURN jsonb_build_object('perspective', p_perspective, 'project_id', p_project_id,
    'rows', rows_json, 'total', total,
    'totals', jsonb_build_object('contract_value', value_sum));
END $$;

DO $$ DECLARE f text := 'public.pmo_contracts_register(text,uuid,text)';
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
  END IF;
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
  END IF;
END $$;
