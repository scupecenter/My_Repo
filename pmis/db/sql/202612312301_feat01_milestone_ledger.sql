-- 202612312301_feat01_milestone_ledger (FEAT-01): a paid payment milestone
-- really reaches the ledger. 202612310704 inserted into columns that do not
-- exist (reference/entry_kind) and swallowed the error, answering
-- posted:true with zero ledger rows. This migration widens the source
-- CHECK, posts source='payment_milestone' with entry_ref/entry_date,
-- removes the silent handler (failure rolls the whole door back), backfills
-- link rows that never landed, and adds a daily reconciliation check.
-- The ledger also carries project_id (from the milestone's site) so
-- project cost sums read it directly; this is the sole owner of the
-- payment-milestone ledger (same_as DOM-20).
-- Mirror: db/sql/202612312301_feat01_milestone_ledger.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

-- 1) Widen the ledger source CHECK first: a corrected insert would fail on
--    the old invoice/advance/manual list too.
DO $$ DECLARE c text;
BEGIN
  IF to_regclass('public.pmo_ledger_entries') IS NULL THEN RETURN; END IF;
  SELECT conname INTO c FROM pg_constraint
   WHERE conrelid = 'public.pmo_ledger_entries'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%source%invoice%';
  IF c IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.pmo_ledger_entries DROP CONSTRAINT %I', c);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conrelid = 'public.pmo_ledger_entries'::regclass
                    AND conname = 'pmo_ledger_entries_source_check') THEN
    ALTER TABLE public.pmo_ledger_entries
      ADD CONSTRAINT pmo_ledger_entries_source_check
      CHECK (source IN ('invoice','advance','manual','payment_milestone'));
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS pmo_ledger_entries_source_ref
  ON public.pmo_ledger_entries (source, entry_ref);
ALTER TABLE public.pmo_ledger_entries
  ADD COLUMN IF NOT EXISTS project_id uuid
    REFERENCES public.projects (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS pmo_ledger_entries_project
  ON public.pmo_ledger_entries (project_id, entry_date DESC);

-- 2) The posting door: exactly one ledger row per paid milestone, idempotent
--    on repeat, and any failure raises so the caller rolls back and the
--    milestone is never left "posted" without money in the ledger.
CREATE OR REPLACE FUNCTION public.pmo_milestone_post_ledger(p_node uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: finance payment-milestone door; the transition door checks
  -- the caller's right and reason, EXECUTE is revoked from PUBLIC below and
  -- granted to sham_app/sham_definer only, and the only writes are the link
  -- row, the one ledger row and the audit row for this milestone.
DECLARE n public.pmo_wbs_nodes%ROWTYPE; ref text; lid uuid; inserted boolean; proj uuid;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO n FROM public.pmo_wbs_nodes WHERE id = p_node;
  IF NOT FOUND OR n.payment_status <> 'paid' THEN
    RETURN jsonb_build_object('posted', false, 'reason', 'not_paid'); END IF;
  IF n.payment_amount IS NULL OR n.payment_amount = 0
     OR n.payment_currency IS NULL OR n.payment_currency !~ '^[A-Z]{3}$' THEN
    RAISE EXCEPTION 'payment milestone % has no valid amount/currency to post', p_node
      USING ERRCODE = 'validation_failed';
  END IF;
  SELECT s.project_id INTO proj FROM public.sites s WHERE s.id = n.site_id;
  ref := 'PM-' || substr(p_node::text, 1, 8);
  INSERT INTO public.pmo_milestone_ledger_links (node_id, ledger_ref, amount, currency)
    VALUES (p_node, ref, n.payment_amount, n.payment_currency)
    ON CONFLICT (node_id) DO NOTHING;
  INSERT INTO public.pmo_ledger_entries
    (source, entry_ref, entry_date, amount, currency, description, project_id, created_by)
  VALUES ('payment_milestone', ref, current_date, round(n.payment_amount, 2),
          n.payment_currency,
          'Payment milestone ' || coalesce(n.name, ref), proj, public.app_actor())
  ON CONFLICT (source, entry_ref) DO NOTHING
  RETURNING id INTO lid;
  inserted := lid IS NOT NULL;
  IF NOT inserted THEN
    SELECT id INTO lid FROM public.pmo_ledger_entries
     WHERE source = 'payment_milestone' AND entry_ref = ref;
  END IF;
  IF lid IS NOT NULL AND proj IS NOT NULL THEN
    UPDATE public.pmo_ledger_entries SET project_id = proj
     WHERE id = lid AND project_id IS NULL;
  END IF;
  IF lid IS NULL THEN
    RAISE EXCEPTION 'ledger entry for payment milestone % was not created', ref
      USING ERRCODE = 'internal_error';
  END IF;
  IF inserted THEN
    PERFORM public.log_audit_write('pmo_milestone_ledger_posted', 'pmo_ledger_entry',
      lid::text, NULL,
      jsonb_build_object('node_id', p_node, 'ledger_ref', ref,
        'amount', n.payment_amount, 'currency', n.payment_currency),
      'FEAT-01 milestone ledger posting');
  END IF;
  RETURN jsonb_build_object('posted', true, 'ledger_ref', ref, 'ledger_entry_id', lid,
    'amount', n.payment_amount, 'currency', n.payment_currency,
    'project_id', proj, 'created', inserted);
END $$;

-- 3) One door for transition + posting: paying and posting commit or roll
--    back together, so a forced posting failure leaves the milestone unposted
--    and returns the real error to the caller.
CREATE OR REPLACE FUNCTION public.pmo_milestone_transition_and_post(
  p_node uuid, p_action text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: same finance door as payment_milestone_transition (right and
  -- reason checked inside it); EXECUTE revoked from PUBLIC below.
DECLARE t jsonb; l jsonb := NULL;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  t := public.payment_milestone_transition(p_node, p_action, p_reason);
  IF p_action = 'pay' THEN
    l := public.pmo_milestone_post_ledger(p_node);
    IF NOT coalesce((l ->> 'posted')::boolean, false) THEN
      RAISE EXCEPTION 'payment milestone % paid but ledger posting refused: %', p_node, l
        USING ERRCODE = 'internal_error';
    END IF;
  END IF;
  RETURN t || jsonb_build_object('ledger', l);
END $$;

-- 4) Backfill: link rows whose ledger row never landed (the silent-failure
--    victims). Only rows with a valid amount/currency can post; the rest are
--    reported by the reconciliation check below, never invented.
DO $$ DECLARE n int;
BEGIN
  IF to_regclass('public.pmo_milestone_ledger_links') IS NULL
     OR to_regclass('public.pmo_ledger_entries') IS NULL THEN RETURN; END IF;
  INSERT INTO public.pmo_ledger_entries
    (source, entry_ref, entry_date, amount, currency, description, project_id, created_by)
  SELECT 'payment_milestone', l.ledger_ref, l.posted_at::date,
         round(l.amount, 2), l.currency,
         'Payment milestone ' || l.ledger_ref || ' (backfill FEAT-01)',
         (SELECT s.project_id FROM public.pmo_wbs_nodes n
            JOIN public.sites s ON s.id = n.site_id WHERE n.id = l.node_id),
         NULL
    FROM public.pmo_milestone_ledger_links l
   WHERE l.amount IS NOT NULL AND l.amount <> 0
     AND l.currency ~ '^[A-Z]{3}$'
     AND NOT EXISTS (SELECT 1 FROM public.pmo_ledger_entries e
                      WHERE e.source = 'payment_milestone' AND e.entry_ref = l.ledger_ref)
  ON CONFLICT (source, entry_ref) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE 'FEAT-01 backfilled % milestone ledger entries', n;
END $$;

-- 5) Daily reconciliation: links and ledger must agree both ways.
CREATE OR REPLACE FUNCTION public.pmo_milestone_ledger_reconcile() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: finance read door; EXECUTE revoked from PUBLIC below.
DECLARE missing jsonb; orphan jsonb; mismatch jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object('node_id', l.node_id,
           'ledger_ref', l.ledger_ref, 'amount', l.amount, 'currency', l.currency)
           ORDER BY l.posted_at), '[]'::jsonb) INTO missing
    FROM public.pmo_milestone_ledger_links l
   WHERE NOT EXISTS (SELECT 1 FROM public.pmo_ledger_entries e
                      WHERE e.source = 'payment_milestone' AND e.entry_ref = l.ledger_ref);
  SELECT coalesce(jsonb_agg(jsonb_build_object('ledger_entry_id', e.id,
           'entry_ref', e.entry_ref, 'amount', e.amount, 'currency', e.currency)
           ORDER BY e.entry_date), '[]'::jsonb) INTO orphan
    FROM public.pmo_ledger_entries e
   WHERE e.source = 'payment_milestone'
     AND NOT EXISTS (SELECT 1 FROM public.pmo_milestone_ledger_links l
                      WHERE l.ledger_ref = e.entry_ref);
  SELECT coalesce(jsonb_agg(jsonb_build_object('ledger_ref', l.ledger_ref,
           'link_amount', l.amount, 'ledger_amount', e.amount,
           'link_currency', l.currency, 'ledger_currency', e.currency)), '[]'::jsonb)
    INTO mismatch
    FROM public.pmo_milestone_ledger_links l
    JOIN public.pmo_ledger_entries e
      ON e.source = 'payment_milestone' AND e.entry_ref = l.ledger_ref
   WHERE l.amount IS DISTINCT FROM e.amount OR l.currency IS DISTINCT FROM e.currency;
  RETURN jsonb_build_object('ok',
      jsonb_array_length(missing) = 0 AND jsonb_array_length(orphan) = 0
      AND jsonb_array_length(mismatch) = 0,
    'missing_ledger_rows', missing, 'orphan_ledger_rows', orphan,
    'amount_mismatches', mismatch, 'checked_at', now());
END $$;

-- Daily check job, seeded OFF: an admin turns it on from Settings; the
-- reconciliation door above is also readable on demand from Finance hub.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname = 'public' AND c.relname = 'job_registry'
                AND c.relkind IN ('r','p')) THEN
    INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active)
    VALUES ('milestone_ledger_reconcile', 'Milestone ledger reconciliation',
            'مطابقة دفتر أستاذ مراحل الدفع', 'daily', false)
    ON CONFLICT (code) DO NOTHING;
  END IF;
END $$;

-- RLS: link rows are reached only through the definer doors above.
ALTER TABLE public.pmo_milestone_ledger_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_milestone_ledger_links FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
       AND tablename = 'pmo_milestone_ledger_links'
       AND policyname = 'pmo_milestone_ledger_links_definer') THEN
    CREATE POLICY pmo_milestone_ledger_links_definer
      ON public.pmo_milestone_ledger_links TO sham_definer
      USING (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL)) WITH CHECK (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL));
  END IF;
END $$;
REVOKE ALL ON public.pmo_milestone_ledger_links FROM PUBLIC;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'pmo_milestone_post_ledger(uuid)',
    'pmo_milestone_transition_and_post(uuid,text,text)',
    'pmo_milestone_ledger_reconcile()'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
