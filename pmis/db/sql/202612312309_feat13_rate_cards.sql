-- 202612312309_feat13_rate_cards (FEAT-13): one price source. Rate cards
-- (item, warehouse item, unit, rate, currency, region, minimum quantity,
-- validity, contractor, BOQ and tender links) are read by price_for and
-- used by PO lines, the automatic purchase request (wh_shortage_to_pr
-- pricing synced from the card), variations and work-order cost. A PO
-- line 10% over the card is flagged. The warehouse.auto_pr finance_role
-- default FINANCE (a role that does not exist) becomes FIN_OFFICER, a
-- role picker in Settings. Settings procurement.rate_cards OFF default.
-- Carriers #3396/#3424/#3465 are Phase B merge choice; this carrier is
-- the reader they lacked.
-- Mirror: apps/api/prisma/migrations/202612312309_feat13_rate_cards/migration.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.rate_cards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_text text NOT NULL, warehouse_item_id uuid, item_code text,
  unit text NOT NULL DEFAULT 'each', rate numeric NOT NULL CHECK (rate >= 0),
  currency text NOT NULL DEFAULT 'LYD', region text,
  min_qty numeric NOT NULL DEFAULT 0 CHECK (min_qty >= 0),
  valid_from date NOT NULL DEFAULT current_date, valid_to date,
  contractor_party_id uuid, boq_ref text, tender_ref text,
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('draft','active','expired')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (valid_to IS NULL OR valid_to >= valid_from));
CREATE INDEX IF NOT EXISTS rate_cards_lookup
  ON public.rate_cards (warehouse_item_id, item_code, contractor_party_id, region, valid_from);
CREATE TABLE IF NOT EXISTS public.rate_card_price_flags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('po_line','variation','work_order','auto_pr')),
  ref text, warehouse_item_id uuid, item_code text,
  card_rate numeric, entered_rate numeric, over_pct numeric,
  flagged boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now());

CREATE OR REPLACE FUNCTION public.rate_card_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: procurement / finance door, audited.
DECLARE v_id uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.rate_cards (id, item_text, warehouse_item_id, item_code, unit,
      rate, currency, region, min_qty, valid_from, valid_to, contractor_party_id,
      boq_ref, tender_ref, state)
  VALUES (coalesce(nullif(p ->> 'id','')::uuid, gen_random_uuid()), p ->> 'item_text',
    nullif(p ->> 'warehouse_item_id','')::uuid, p ->> 'item_code',
    coalesce(p ->> 'unit','each'), (p ->> 'rate')::numeric,
    coalesce(p ->> 'currency','LYD'), p ->> 'region',
    coalesce(nullif(p ->> 'min_qty','')::numeric, 0),
    coalesce(nullif(p ->> 'valid_from','')::date, current_date),
    nullif(p ->> 'valid_to','')::date, nullif(p ->> 'contractor_party_id','')::uuid,
    p ->> 'boq_ref', p ->> 'tender_ref', coalesce(p ->> 'state','active'))
  ON CONFLICT (id) DO UPDATE SET item_text = EXCLUDED.item_text,
    warehouse_item_id = EXCLUDED.warehouse_item_id, item_code = EXCLUDED.item_code,
    unit = EXCLUDED.unit, rate = EXCLUDED.rate, currency = EXCLUDED.currency,
    region = EXCLUDED.region, min_qty = EXCLUDED.min_qty,
    valid_from = EXCLUDED.valid_from, valid_to = EXCLUDED.valid_to,
    contractor_party_id = EXCLUDED.contractor_party_id, boq_ref = EXCLUDED.boq_ref,
    tender_ref = EXCLUDED.tender_ref, state = EXCLUDED.state, updated_at = now()
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) FROM public.rate_cards x WHERE x.id = v_id);
END $$;

-- One price source: the most specific active card wins (item + supplier
-- + region first, then item, then item code), inside validity and at or
-- above the card minimum quantity.
CREATE OR REPLACE FUNCTION public.price_for(p_item uuid, p_item_code text,
  p_supplier uuid, p_region text, p_date date, p_qty numeric)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: pricing read door for BOQ, PO, auto PR, variations, WO.
DECLARE v record;
BEGIN
  SELECT * INTO v FROM public.rate_cards
   WHERE state = 'active'
     AND valid_from <= coalesce(p_date, current_date)
     AND (valid_to IS NULL OR valid_to >= coalesce(p_date, current_date))
     AND min_qty <= coalesce(p_qty, 0)
     AND ((p_item IS NOT NULL AND warehouse_item_id = p_item)
       OR (p_item_code IS NOT NULL AND item_code = p_item_code))
   ORDER BY (contractor_party_id IS NOT DISTINCT FROM p_supplier
             AND p_supplier IS NOT NULL) DESC,
            (region IS NOT DISTINCT FROM p_region AND p_region IS NOT NULL) DESC,
            min_qty DESC, valid_from DESC
   LIMIT 1;
  IF v IS NULL THEN
    RETURN jsonb_build_object('found', false, 'rate', NULL,
      'detail', 'no active rate card for this item, supplier, region, date and quantity');
  END IF;
  RETURN jsonb_build_object('found', true, 'rate', v.rate, 'currency', v.currency,
    'unit', v.unit, 'card_id', v.id, 'item_code', v.item_code,
    'contractor_party_id', v.contractor_party_id, 'region', v.region,
    'valid_from', v.valid_from, 'valid_to', v.valid_to, 'source', 'rate_card');
END $$;

CREATE OR REPLACE FUNCTION public.rate_card_price_check(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: PO / variation / work-order pricing door. A line more
  -- than the tolerance (default 10%) over the card is flagged and logged.
DECLARE
  v_price jsonb; v_card numeric; v_entered numeric := nullif(p ->> 'entered_rate','')::numeric;
  v_tol numeric := coalesce(nullif(p ->> 'tolerance_pct','')::numeric, 10);
  v_over numeric; v_flagged boolean := false; v_flag uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  v_price := public.price_for(nullif(p ->> 'warehouse_item_id','')::uuid,
    p ->> 'item_code', nullif(p ->> 'supplier_party_id','')::uuid, p ->> 'region',
    nullif(p ->> 'date','')::date, nullif(p ->> 'qty','')::numeric);
  v_card := nullif(v_price ->> 'rate','')::numeric;
  IF v_card IS NOT NULL AND v_card > 0 AND v_entered IS NOT NULL THEN
    v_over := round(100 * (v_entered - v_card) / v_card, 2);
    v_flagged := v_over > v_tol;
  END IF;
  INSERT INTO public.rate_card_price_flags (kind, ref, warehouse_item_id, item_code,
      card_rate, entered_rate, over_pct, flagged)
  VALUES (coalesce(p ->> 'kind','po_line'), p ->> 'ref',
    nullif(p ->> 'warehouse_item_id','')::uuid, p ->> 'item_code',
    v_card, v_entered, v_over, v_flagged)
  RETURNING id INTO v_flag;
  RETURN jsonb_build_object('price', v_price, 'card_rate', v_card,
    'entered_rate', v_entered, 'over_pct', v_over, 'tolerance_pct', v_tol,
    'flagged', v_flagged, 'flag_id', v_flag,
    'line_value', CASE WHEN coalesce(v_entered, v_card) IS NOT NULL
      THEN coalesce(v_entered, v_card) * coalesce(nullif(p ->> 'qty','')::numeric, 1) END);
END $$;

-- Automatic purchase request pricing: wh_shortage_to_pr reads
-- warehouse.auto_pr unit_prices; sync them from the active rate cards so
-- the automatic request is priced from the card, one source only.
CREATE OR REPLACE FUNCTION public.rate_card_sync_auto_pr(p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: procurement door, audited.
DECLARE v_prices jsonb; v_count int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT coalesce(jsonb_object_agg(item_code, rate), '{}'::jsonb), count(*)
    INTO v_prices, v_count
    FROM (SELECT DISTINCT ON (item_code) item_code, rate FROM public.rate_cards
           WHERE state = 'active' AND item_code IS NOT NULL
             AND valid_from <= current_date
             AND (valid_to IS NULL OR valid_to >= current_date)
           ORDER BY item_code, min_qty DESC, valid_from DESC) latest;
  IF to_regclass('public.settings') IS NOT NULL THEN
    UPDATE public.settings
       SET value = jsonb_set(coalesce(value, '{}'::jsonb), '{unit_prices}', v_prices),
           updated_at = now()
     WHERE key = 'warehouse.auto_pr';
  END IF;
  RETURN jsonb_build_object('synced_items', v_count, 'unit_prices', v_prices,
    'source', 'rate_cards');
END $$;

CREATE OR REPLACE FUNCTION public.rate_cards_dashboard_json()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: pricing read door.
BEGIN
  RETURN jsonb_build_object(
    'cards', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.item_text)
      FROM public.rate_cards x), '[]'::jsonb),
    'flags', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC)
      FROM (SELECT * FROM public.rate_card_price_flags ORDER BY created_at DESC LIMIT 100) x),
      '[]'::jsonb),
    'kpi', jsonb_build_object(
      'active_cards', (SELECT count(*) FROM public.rate_cards WHERE state = 'active'),
      'flagged_lines', (SELECT count(*) FROM public.rate_card_price_flags WHERE flagged)));
END $$;

-- finance_role: FINANCE does not exist; FIN_OFFICER does. Fix the stored
-- value, the registry default and the config function default, and make
-- it a role picker in the editor metadata.
DO $$ BEGIN
  IF to_regclass('public.settings') IS NOT NULL THEN
    UPDATE public.settings
       SET value = jsonb_set(value, '{finance_role}', '"FIN_OFFICER"'::jsonb),
           updated_at = now()
     WHERE key = 'warehouse.auto_pr' AND value ->> 'finance_role' = 'FINANCE';
  END IF;
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    UPDATE public.settings_registry
       SET default_value = jsonb_set(default_value, '{finance_role}',
             '"FIN_OFFICER"'::jsonb),
           editor = jsonb_set(coalesce(editor, '{}'::jsonb), '{finance_role_control}',
             '"role_picker"'::jsonb),
           updated_at = now()
     WHERE key = 'warehouse.auto_pr'
       AND default_value ->> 'finance_role' = 'FINANCE';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.warehouse_auto_pr_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
  d jsonb := '{"enabled":false,"scope":"CW","max_value_per_draft":0,"finance_role":"FIN_OFFICER","unit_prices":{}}'::jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'warehouse.auto_pr';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  IF v ->> 'finance_role' = 'FINANCE' THEN
    v := jsonb_set(v, '{finance_role}', '"FIN_OFFICER"'::jsonb);
  END IF;
  RETURN d || v;
END $$;

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['rate_cards','rate_card_price_flags'] LOOP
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

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('procurement.rate_cards','procurement','object',
   '{"enabled":false,"over_price_tolerance_pct":10,"finance_role":"FIN_OFFICER","finance_role_control":"role_picker"}'::jsonb,
   NULL,'/settings/procurement/rate-cards',
   'One price source: rate cards for BOQ, PO, automatic requests and variations; finance role picker.',
   '202612312309 FEAT-13',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"procurement/rate-cards","label_en":"Rate cards","label_ar":"بطاقات الأسعار","order":44}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/warehouse","en":"Warehouse","ar":"المستودع"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['rate_card_save(jsonb,text)','price_for(uuid,text,uuid,text,date,numeric)','rate_card_price_check(jsonb,text)','rate_card_sync_auto_pr(text)','rate_cards_dashboard_json()','warehouse_auto_pr_cfg()'] LOOP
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
