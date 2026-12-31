-- 202612311821_dom20_payment_milestone_ledger (DOM-20): paying a
-- milestone reported posted:true while pmo_ledger_entries stayed empty
-- (the insert named columns that do not exist and a WHEN OTHERS handler
-- hid it). The ledger gains source 'payment_milestone' and project_id;
-- pmo_milestone_post_ledger inserts the real row with no exception
-- handler and returns the real result; payment_milestone_transition
-- posts the ledger inside the same door/transaction on pay.
-- Mirror: prisma migration byte-identical. RESET: settings KEEP.

ALTER TABLE public.pmo_ledger_entries
  ADD COLUMN IF NOT EXISTS project_id uuid REFERENCES public.projects (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS pmo_ledger_entries_project
  ON public.pmo_ledger_entries (project_id, entry_date DESC);

DO $$
DECLARE c text;
BEGIN
  SELECT conname INTO c FROM pg_constraint
   WHERE conrelid = 'public.pmo_ledger_entries'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%source%';
  IF c IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.pmo_ledger_entries DROP CONSTRAINT %I', c);
  END IF;
  ALTER TABLE public.pmo_ledger_entries
    ADD CONSTRAINT pmo_ledger_entries_source_check
    CHECK (source IN ('invoice', 'advance', 'manual', 'payment_milestone'));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_milestone_post_ledger(p_node uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  n public.pmo_wbs_nodes%ROWTYPE; ref text; proj uuid; entry uuid;
BEGIN
  SELECT * INTO n FROM public.pmo_wbs_nodes WHERE id = p_node;
  IF NOT FOUND OR n.payment_status <> 'paid' THEN
    RETURN jsonb_build_object('posted', false, 'reason', 'not_paid');
  END IF;
  IF n.payment_amount IS NULL OR n.payment_amount = 0 THEN
    RAISE EXCEPTION 'payment milestone: amount required to post the ledger'
      USING ERRCODE = 'check_violation';
  END IF;
  IF coalesce(n.payment_currency, '') !~ '^[A-Z]{3}$' THEN
    RAISE EXCEPTION 'payment milestone: currency required to post the ledger'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT s.project_id INTO proj FROM public.sites s WHERE s.id = n.site_id;
  ref := 'PM-' || substr(p_node::text, 1, 8);
  INSERT INTO public.pmo_ledger_entries
    (source, entry_ref, entry_date, amount, currency, description, project_id, created_by)
  VALUES ('payment_milestone', ref, current_date, n.payment_amount, n.payment_currency,
          'Payment milestone ' || coalesce(n.name, ref), proj, public.app_actor())
  ON CONFLICT (source, entry_ref) DO NOTHING
  RETURNING id INTO entry;
  IF entry IS NULL THEN
    SELECT id INTO entry FROM public.pmo_ledger_entries
     WHERE source = 'payment_milestone' AND entry_ref = ref;
  END IF;
  INSERT INTO public.pmo_milestone_ledger_links (node_id, ledger_ref, amount, currency)
    VALUES (p_node, ref, n.payment_amount, n.payment_currency)
  ON CONFLICT (node_id) DO UPDATE SET ledger_ref = EXCLUDED.ledger_ref,
    amount = EXCLUDED.amount, currency = EXCLUDED.currency, posted_at = now();
  RETURN jsonb_build_object('posted', entry IS NOT NULL, 'ledger_entry_id', entry,
    'ledger_ref', ref, 'amount', n.payment_amount, 'currency', n.payment_currency,
    'project_id', proj);
END $$;

CREATE OR REPLACE FUNCTION public.payment_milestone_transition(
  p_node uuid, p_action text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.project_orchestration_settings();
  actor uuid := public.app_actor(); n public.pmo_wbs_nodes%ROWTYPE; v jsonb; proj uuid; ledger jsonb := NULL;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (((st ->> 'enabled')::boolean
          AND coalesce((st #>> '{payment_milestone,enabled}')::boolean, false))
       OR coalesce((public.ui_features_json() -> 'sections' -> 'finance_hub'
                    ->> 'payment_milestones')::boolean, false)) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF p_action NOT IN ('approve', 'pay', 'close') THEN
    RAISE EXCEPTION 'payment milestone: action must be approve, pay or close'
      USING ERRCODE = 'check_violation'; END IF;
  IF length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'payment milestone: reason required' USING ERRCODE = 'check_violation'; END IF;
  SELECT * INTO n FROM public.pmo_wbs_nodes WHERE id = p_node AND removed_at IS NULL FOR UPDATE;
  IF n.id IS NULL OR NOT n.payment_milestone THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_action = 'approve' THEN
    IF n.payment_status <> 'draft' THEN
      RAISE EXCEPTION 'payment milestone: only a draft milestone is approved'
        USING ERRCODE = 'check_violation'; END IF;
    IF actor = n.created_by THEN
      RAISE EXCEPTION 'payment milestone: creator cannot approve their own milestone'
        USING ERRCODE = 'insufficient_privilege'; END IF;
    UPDATE public.pmo_wbs_nodes SET payment_status = 'approved',
      payment_approved_by = actor, payment_approved_at = now(),
      version = version + 1, updated_by = actor, updated_at = now()
     WHERE id = n.id RETURNING * INTO n;
  ELSIF p_action = 'pay' THEN
    IF n.payment_status <> 'approved' THEN
      RAISE EXCEPTION 'payment milestone: only an approved milestone is paid'
        USING ERRCODE = 'check_violation'; END IF;
    v := public.payment_milestone_validate(n.id);
    IF NOT (v ->> 'valid')::boolean THEN
      RAISE EXCEPTION 'payment milestone: payment refused, missing %',
        (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(v -> 'missing') x)
        USING ERRCODE = 'check_violation'; END IF;
    UPDATE public.pmo_wbs_nodes SET payment_status = 'paid', payment_paid_at = now(),
      version = version + 1, updated_by = actor, updated_at = now()
     WHERE id = n.id RETURNING * INTO n;
    -- DOM-20: ledger posting in the same door/transaction; a failure
    -- here rolls the payment back instead of reporting posted:true.
    ledger := public.pmo_milestone_post_ledger(n.id);
  ELSE
    IF n.payment_status <> 'paid' THEN
      RAISE EXCEPTION 'payment milestone: only a paid milestone is closed'
        USING ERRCODE = 'check_violation'; END IF;
    v := public.payment_milestone_validate(n.id);
    IF NOT (v ->> 'valid')::boolean THEN
      RAISE EXCEPTION 'payment milestone: closure refused, missing %',
        (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(v -> 'missing') x)
        USING ERRCODE = 'check_violation'; END IF;
    UPDATE public.pmo_wbs_nodes SET payment_status = 'closed',
      version = version + 1, updated_by = actor, updated_at = now()
     WHERE id = n.id RETURNING * INTO n;
  END IF;
  SELECT s.project_id INTO proj FROM public.sites s WHERE s.id = n.site_id;
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, reason)
  VALUES ('payment_milestone_' || p_action, 'pmo_wbs_node', n.id::text, actor,
          jsonb_build_object('payment_status', n.payment_status, 'can_execute', false),
          btrim(p_reason));
  IF proj IS NOT NULL THEN
    PERFORM public.project_orchestration_emit(proj, 'payment_milestone_' || p_action,
      'orchestration:payment_milestone:' || n.id::text || ':' || p_action || ':' || n.version::text,
      jsonb_build_object('node_id', n.id, 'payment_status', n.payment_status));
  END IF;
  RETURN jsonb_build_object('node_id', n.id, 'payment_status', n.payment_status,
    'validation', public.payment_milestone_validate(n.id), 'ledger', ledger,
    'can_execute', false);
END $$;
