-- 3825_approval_limits_enforcement: GR-7c part (b), the refusal in the approve path. Mirror: apps/api/prisma/migrations/3825_approval_limits_enforcement/migration.sql (identical).
-- OFF by default: nothing changes until the setting approval_limits.enabled is true (Settings > Registers > Approval Limits, migration 3824).
-- Safest defaults (decided 2026-12-04): scopes come from the Approval Limits register rows (PO, WO, Advance, Invoice); the rule is per role and per approve level;
-- the delegator's limit applies to a person acting under a delegation; amounts are LYD only; a refused approval waits (409 approval_limit_exceeded, no auto-escalation).
-- Additive only: one function, one trigger, no table or grant change, no permission widening. The check sits on register_level_actors, the one row every approval
-- path writes (single, batch, historical), so no existing function is patched.
-- Amount of the record: Advance = financial_advances.requested_amount; Invoice = invoices.amount; PO / WO = data.po_wo_amount of a procurement record when present
-- (added here as an optional field; a PO / WO without an amount is not limited).
-- A row applies when limit_scope matches and amount_from <= amount <= amount_to (empty = no upper end). When a band matches, the approver must be named by a matching
-- row (approver_user, or approver_role = a role code or English name that the person holds now). When no band matches, nothing is refused.

-- The amount of a PO / WO (LYD): one optional field on the Procurement register, so the PO and WO limits can be judged. Additive: no existing record or column changes; it is empty on old records (an empty amount is not limited).
INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order) VALUES
  ('procurement', 'po_wo_amount', 'PO / WO Amount (LYD)', 'مبلغ أمر الشراء / العمل (د.ل)', 'number', false, false, false, NULL, false, 'Order', 65)
ON CONFLICT (register_key, code) DO NOTHING;
SELECT tpl_sync_all();

CREATE OR REPLACE FUNCTION approval_limit_holder(p_user uuid, p_rows jsonb) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_rows) x
    WHERE (nullif(x ->> 'approver_user', '') IS NOT NULL AND (x ->> 'approver_user') = p_user::text)
       OR (nullif(btrim(x ->> 'approver_role'), '') IS NOT NULL AND EXISTS (
            SELECT 1 FROM public.user_role_assignments a JOIN public.roles r ON r.id = a.role_id
            WHERE a.user_id = p_user AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())
              AND (lower(r.code) = lower(btrim(x ->> 'approver_role')) OR lower(r.name_en) = lower(btrim(x ->> 'approver_role')))))
  )
$$;

CREATE OR REPLACE FUNCTION approval_limit_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  r public.register_records%ROWTYPE; scope text; amt numeric; rows_ jsonb; ok boolean;
BEGIN
  IF NEW.how NOT IN ('acted', 'skipped') THEN RETURN NEW; END IF;
  IF NOT coalesce((SELECT (s.value ->> 'enabled')::boolean FROM public.settings s WHERE s.key = 'approval_limits'), false) THEN RETURN NEW; END IF;
  SELECT * INTO r FROM public.register_records WHERE id = NEW.record_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF public.wf_kind(public.reg_levels(NEW.record_id), NEW.level) <> 'approve' THEN RETURN NEW; END IF;
  scope := CASE r.register_key WHEN 'financial_advances' THEN 'Advance' WHEN 'invoices' THEN 'Invoice'
             WHEN 'procurement' THEN CASE WHEN upper(coalesce(r.data ->> 'po_wo_no', '')) LIKE 'WO%' THEN 'WO' ELSE 'PO' END END;
  IF scope IS NULL THEN RETURN NEW; END IF;
  amt := CASE r.register_key
           WHEN 'financial_advances' THEN nullif(r.data ->> 'requested_amount', '')::numeric
           WHEN 'invoices' THEN nullif(r.data ->> 'amount', '')::numeric
           ELSE nullif(r.data ->> 'po_wo_amount', '')::numeric END;
  IF amt IS NULL THEN RETURN NEW; END IF;
  SELECT coalesce(jsonb_agg(l.data), '[]'::jsonb) INTO rows_
    FROM public.register_records l
   WHERE l.register_key = 'approval_limits' AND l.is_current AND l.state = 'approved'
     AND l.data ->> 'limit_scope' = scope
     AND nullif(l.data ->> 'amount_from', '')::numeric <= amt
     AND (nullif(l.data ->> 'amount_to', '') IS NULL OR nullif(l.data ->> 'amount_to', '')::numeric >= amt);
  IF jsonb_array_length(rows_) = 0 THEN RETURN NEW; END IF;
  ok := public.approval_limit_holder(NEW.user_id, rows_)
     OR EXISTS (SELECT 1 FROM public.app_user_delegations(NEW.user_id) x(id) JOIN public.delegations d ON d.id = x.id
                 WHERE public.approval_limit_holder(d.from_user_id, rows_));
  IF NOT ok THEN
    RAISE EXCEPTION 'wf:approval_limit_exceeded:%', jsonb_build_object('detail', 'The amount is above the approval limit of this approver. It waits for an approver named in the Approval Limits register.', 'scope', scope, 'amount', amt)::text USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS approval_limit_guard ON register_level_actors;
CREATE TRIGGER approval_limit_guard BEFORE INSERT OR UPDATE ON register_level_actors FOR EACH ROW EXECUTE FUNCTION approval_limit_guard();

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['approval_limit_holder(uuid,jsonb)', 'approval_limit_guard()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
