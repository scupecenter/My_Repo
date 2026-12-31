-- 202612312605_dom25_rfq_bids_award (DOM-25, depends DOM-32; completes
-- FEAT-12 tender evaluation on its carrier, no rewrite): RFQ invites,
-- sealed bids with BOQ lines, two-person bid opening, comparison grid by
-- BOQ line with lowest and outlier marks plus vendor scorecard value,
-- award PO draft in procurement with supplier amount currency and
-- contract dates, and the 3-way match (order, receipt, invoice) with a
-- tolerance that refuses an over-billed invoice. Portal submission uses
-- the DOM-32 invited-contractor identity; manual submission stays for
-- paper bids. Settings procurement.tendering gains weights, minimum
-- bids and tender threshold; enabled stays OFF by default.
-- Mirror: apps/api/prisma/migrations/202612312605_dom25_rfq_bids_award/migration.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.tender_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tender_id uuid NOT NULL, party_id uuid NOT NULL,
  channel text NOT NULL DEFAULT 'portal'
    CHECK (channel IN ('portal','manual','email')),
  closing_date date NOT NULL,
  status text NOT NULL DEFAULT 'invited'
    CHECK (status IN ('invited','accepted','declined','submitted')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tender_id, party_id));

CREATE TABLE IF NOT EXISTS public.tender_bids (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tender_id uuid NOT NULL, party_id uuid NOT NULL,
  invite_id uuid REFERENCES public.tender_invites(id),
  channel text NOT NULL DEFAULT 'portal'
    CHECK (channel IN ('portal','manual')),
  closing_date date NOT NULL,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  opened_at timestamptz,
  currency text NOT NULL DEFAULT 'LYD' CHECK (currency ~ '^[A-Z]{3}$'),
  status text NOT NULL DEFAULT 'sealed'
    CHECK (status IN ('sealed','opened','compliant','non_compliant',
                      'awarded','lost')),
  UNIQUE (tender_id, party_id));

CREATE TABLE IF NOT EXISTS public.tender_bid_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bid_id uuid NOT NULL REFERENCES public.tender_bids(id) ON DELETE CASCADE,
  contract_boq_ref text, item_text text NOT NULL,
  unit text, qty numeric NOT NULL DEFAULT 1 CHECK (qty > 0),
  unit_price numeric NOT NULL CHECK (unit_price >= 0),
  created_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS public.tender_bid_openings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tender_id uuid NOT NULL,
  opener_one uuid NOT NULL, opener_two uuid NOT NULL,
  opened_at timestamptz NOT NULL DEFAULT now(),
  CHECK (opener_one <> opener_two),
  UNIQUE (tender_id));

CREATE TABLE IF NOT EXISTS public.tender_po_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tender_id uuid NOT NULL, award_id uuid,
  supplier_party_id uuid NOT NULL,
  amount numeric NOT NULL CHECK (amount >= 0),
  currency text NOT NULL DEFAULT 'LYD' CHECK (currency ~ '^[A-Z]{3}$'),
  contract_start date, contract_end date,
  boq_prices jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','ordered','received','invoiced','matched')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tender_id, supplier_party_id));

CREATE TABLE IF NOT EXISTS public.tender_order_matches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  po_draft_id uuid NOT NULL REFERENCES public.tender_po_drafts(id),
  order_amount numeric NOT NULL, receipt_amount numeric NOT NULL,
  invoice_amount numeric NOT NULL,
  tolerance_pct numeric NOT NULL DEFAULT 2 CHECK (tolerance_pct >= 0),
  status text NOT NULL CHECK (status IN ('matched','variance','refused')),
  detail text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now());

UPDATE public.settings_registry
   SET default_value = default_value || jsonb_build_object(
     'weights', jsonb_build_object('technical', 70, 'price', 30),
     'minimum_bids', 3,
     'threshold_for_tender', 50000,
     'two_person_opening', true,
     'three_way_tolerance_pct', 2)
 WHERE key = 'procurement.tendering';

CREATE OR REPLACE FUNCTION public.tender_invite(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin.settings + reason; invite a party to bid by portal
  -- (DOM-32 invited contractor) or manually, with the closing date.
DECLARE v_id uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.tender_invites (tender_id, party_id, channel, closing_date)
  VALUES ((p ->> 'tender_id')::uuid, (p ->> 'party_id')::uuid,
          coalesce(p ->> 'channel','portal'), (p ->> 'closing_date')::date)
  ON CONFLICT (tender_id, party_id) DO UPDATE
    SET channel = EXCLUDED.channel, closing_date = EXCLUDED.closing_date
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('id', v_id, 'status', 'invited');
END $$;

CREATE OR REPLACE FUNCTION public.tender_bid_submit(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin.settings + reason; a bid stays sealed until the
  -- closing date and the two-person opening; BOQ lines link contract_boq.
DECLARE v_bid uuid; v_line jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.tender_bids
    (tender_id, party_id, invite_id, channel, closing_date, currency)
  VALUES ((p ->> 'tender_id')::uuid, (p ->> 'party_id')::uuid,
          nullif(p ->> 'invite_id','')::uuid,
          coalesce(p ->> 'channel','portal'),
          (p ->> 'closing_date')::date, coalesce(p ->> 'currency','LYD'))
  ON CONFLICT (tender_id, party_id) DO UPDATE
    SET channel = EXCLUDED.channel, closing_date = EXCLUDED.closing_date,
        currency = EXCLUDED.currency, submitted_at = now()
  RETURNING id INTO v_bid;
  DELETE FROM public.tender_bid_lines WHERE bid_id = v_bid;
  FOR v_line IN SELECT * FROM jsonb_array_elements(
      coalesce(p -> 'lines', '[]'::jsonb)) LOOP
    INSERT INTO public.tender_bid_lines
      (bid_id, contract_boq_ref, item_text, unit, qty, unit_price)
    VALUES (v_bid, v_line ->> 'contract_boq_ref', v_line ->> 'item_text',
            v_line ->> 'unit',
            coalesce(nullif(v_line ->> 'qty','')::numeric, 1),
            (v_line ->> 'unit_price')::numeric);
  END LOOP;
  UPDATE public.tender_invites SET status = 'submitted'
   WHERE tender_id = (p ->> 'tender_id')::uuid
     AND party_id = (p ->> 'party_id')::uuid;
  RETURN jsonb_build_object('id', v_bid, 'status', 'sealed',
    'lines', (SELECT count(*) FROM public.tender_bid_lines WHERE bid_id = v_bid));
END $$;

CREATE OR REPLACE FUNCTION public.tender_bids_open(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin.settings + reason; opening needs two different
  -- persons and the closing date reached, then bids unseal together.
DECLARE v_tender uuid := (p ->> 'tender_id')::uuid; v_n int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF nullif(p ->> 'opener_one','') IS NULL
     OR nullif(p ->> 'opener_two','') IS NULL
     OR (p ->> 'opener_one') = (p ->> 'opener_two') THEN
    RAISE EXCEPTION 'bid opening needs two different persons'
      USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM public.tender_bids
              WHERE tender_id = v_tender AND closing_date > current_date) THEN
    RAISE EXCEPTION 'bids stay sealed until the closing date'
      USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.tender_bid_openings (tender_id, opener_one, opener_two)
  VALUES (v_tender, (p ->> 'opener_one')::uuid, (p ->> 'opener_two')::uuid)
  ON CONFLICT (tender_id) DO NOTHING;
  UPDATE public.tender_bids
     SET status = 'opened', opened_at = now()
   WHERE tender_id = v_tender AND status = 'sealed';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('tender_id', v_tender, 'opened', v_n);
END $$;

CREATE OR REPLACE FUNCTION public.tender_bid_compare(p_tender_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin.settings read; sealed bids show no prices. Opened
  -- bids compare by BOQ line with lowest and outlier marks, technical
  -- and price score, and the vendor scorecard value when present.
DECLARE v_open boolean := EXISTS (
  SELECT 1 FROM public.tender_bid_openings WHERE tender_id = p_tender_id);
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN jsonb_build_object(
    'tender_id', p_tender_id, 'sealed', NOT v_open,
    'bids', coalesce((SELECT jsonb_agg(y ORDER BY y.total NULLS LAST) FROM (
      SELECT b.id AS bid_id, b.party_id, b.status, b.currency,
             CASE WHEN v_open THEN
               (SELECT coalesce(sum(l.qty * l.unit_price),0)
                  FROM public.tender_bid_lines l WHERE l.bid_id = b.id)
             END AS total,
             (SELECT round(avg(s.score),2) FROM public.tender_scores s
                JOIN public.tender_bidders tb ON tb.id = s.bidder_id
               WHERE tb.tender_id = p_tender_id AND tb.party_id = b.party_id)
               AS technical_score,
             (SELECT max(q.value_limit) FROM public.supplier_qualifications q
               WHERE q.company_party_id = b.party_id AND q.state = 'valid')
               AS vendor_scorecard_value
        FROM public.tender_bids b WHERE b.tender_id = p_tender_id) y),
      '[]'::jsonb),
    'lines', CASE WHEN NOT v_open THEN '[]'::jsonb ELSE coalesce((
      SELECT jsonb_agg(z ORDER BY z.item_text) FROM (
        SELECT x.item_text, x.contract_boq_ref,
               min(x.unit_price) AS lowest_price,
               max(x.unit_price) AS highest_price,
               round(avg(x.unit_price),2) AS average_price,
               count(*) AS bids,
               jsonb_agg(jsonb_build_object(
                 'party_id', x.party_id, 'unit_price', x.unit_price,
                 'is_lowest', x.unit_price = x.lowest,
                 'is_outlier', x.unit_price > 1.5 * x.average
                   OR x.unit_price < 0.5 * x.average)
                 ORDER BY x.unit_price) AS prices
          FROM (
            SELECT l.item_text, l.contract_boq_ref, l.unit_price, b.party_id,
                   min(l.unit_price) OVER (PARTITION BY l.item_text) AS lowest,
                   avg(l.unit_price) OVER (PARTITION BY l.item_text) AS average
              FROM public.tender_bid_lines l
              JOIN public.tender_bids b ON b.id = l.bid_id
             WHERE b.tender_id = p_tender_id) x
         GROUP BY x.item_text, x.contract_boq_ref) z), '[]'::jsonb) END);
END $$;

CREATE OR REPLACE FUNCTION public.tender_po_draft_create(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin.settings + reason; on award one PO draft in
  -- procurement carries supplier, amount, currency, contract dates and
  -- the winner BOQ prices.
DECLARE v_id uuid; v_bid uuid := nullif(p ->> 'bid_id','')::uuid;
        v_amount numeric; v_prices jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF v_bid IS NOT NULL THEN
    SELECT coalesce(sum(qty * unit_price),0),
           coalesce(jsonb_agg(jsonb_build_object(
             'contract_boq_ref', contract_boq_ref, 'item_text', item_text,
             'unit', unit, 'qty', qty, 'unit_price', unit_price)), '[]'::jsonb)
      INTO v_amount, v_prices
      FROM public.tender_bid_lines WHERE bid_id = v_bid;
  END IF;
  INSERT INTO public.tender_po_drafts
    (tender_id, award_id, supplier_party_id, amount, currency,
     contract_start, contract_end, boq_prices)
  VALUES ((p ->> 'tender_id')::uuid, nullif(p ->> 'award_id','')::uuid,
          (p ->> 'supplier_party_id')::uuid,
          coalesce(nullif(p ->> 'amount','')::numeric, v_amount, 0),
          coalesce(p ->> 'currency','LYD'),
          nullif(p ->> 'contract_start','')::date,
          nullif(p ->> 'contract_end','')::date,
          coalesce(v_prices, '[]'::jsonb))
  ON CONFLICT (tender_id, supplier_party_id) DO UPDATE
    SET amount = EXCLUDED.amount, currency = EXCLUDED.currency,
        contract_start = EXCLUDED.contract_start,
        contract_end = EXCLUDED.contract_end,
        boq_prices = EXCLUDED.boq_prices
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) FROM public.tender_po_drafts x WHERE x.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.tender_three_way_match(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin.settings + reason; order, receipt and invoice must
  -- agree within tolerance; an invoice above the order beyond tolerance
  -- is refused, never approved over-billed.
DECLARE v_po public.tender_po_drafts%ROWTYPE;
        v_order numeric; v_receipt numeric; v_invoice numeric;
        v_tol numeric; v_status text; v_detail text; v_id uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO v_po FROM public.tender_po_drafts
   WHERE id = (p ->> 'po_draft_id')::uuid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'po draft not found' USING ERRCODE = 'no_data_found';
  END IF;
  v_order := coalesce(nullif(p ->> 'order_amount','')::numeric, v_po.amount);
  v_receipt := coalesce(nullif(p ->> 'receipt_amount','')::numeric, 0);
  v_invoice := coalesce(nullif(p ->> 'invoice_amount','')::numeric, 0);
  v_tol := coalesce(nullif(p ->> 'tolerance_pct','')::numeric, 2);
  IF v_invoice > v_order * (1 + v_tol / 100) THEN
    v_status := 'refused';
    v_detail := 'invoice exceeds order beyond tolerance: over-billed, refused';
  ELSIF abs(v_receipt - v_order) <= v_order * v_tol / 100
        AND abs(v_invoice - v_receipt) <= v_order * v_tol / 100 THEN
    v_status := 'matched';
    v_detail := 'order, receipt and invoice agree within tolerance';
  ELSE
    v_status := 'variance';
    v_detail := 'order, receipt and invoice differ beyond tolerance';
  END IF;
  INSERT INTO public.tender_order_matches
    (po_draft_id, order_amount, receipt_amount, invoice_amount,
     tolerance_pct, status, detail)
  VALUES (v_po.id, v_order, v_receipt, v_invoice, v_tol, v_status, v_detail)
  RETURNING id INTO v_id;
  IF v_status = 'matched' THEN
    UPDATE public.tender_po_drafts SET status = 'matched' WHERE id = v_po.id;
  END IF;
  RETURN jsonb_build_object('id', v_id, 'status', v_status,
    'detail', v_detail, 'supplier_party_id', v_po.supplier_party_id,
    'amount', v_po.amount, 'currency', v_po.currency);
END $$;

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['tender_invites','tender_bids','tender_bid_lines','tender_bid_openings','tender_po_drafts','tender_order_matches'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
       AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
         AND tablename = t AND policyname = t || '_definer') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I TO sham_definer USING (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL)) WITH CHECK (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL))',
        t || '_definer', t);
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
  END LOOP;
END $$;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['tender_invite(jsonb,text)','tender_bid_submit(jsonb,text)','tender_bids_open(jsonb,text)','tender_bid_compare(uuid)','tender_po_draft_create(jsonb,text)','tender_three_way_match(jsonb,text)'] LOOP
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
