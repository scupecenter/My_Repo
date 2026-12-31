-- 202612312310_feat12_tender_evaluation (FEAT-12, same as DOM-25):
-- tender evaluation, award and supplier prequalification. Lots, bidders,
-- criteria, evaluator scores with conflict declaration, sealed prices
-- (hidden until technical scores close), clarifications, supplier
-- qualifications by category/region/value limit. Invitation list comes
-- from valid qualifications; recommendation is weighted and goes to the
-- delegation limits; an award over the limit needs the higher approver;
-- award creates contract, BOQ and rate-card outputs; losing bidders get
-- a notice. Settings procurement.tendering OFF by default.
-- Depends FEAT-13 (rate card output written when that table is present).
-- Mirror: apps/api/prisma/migrations/202612312310_feat12_tender_evaluation/migration.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.supplier_qualifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_party_id uuid NOT NULL, category text NOT NULL, region text,
  value_limit numeric, currency text NOT NULL DEFAULT 'LYD',
  valid_from date NOT NULL DEFAULT current_date, valid_to date NOT NULL,
  evidence_file_id uuid,
  state text NOT NULL DEFAULT 'valid' CHECK (state IN ('valid','expired','suspended')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (valid_to >= valid_from));
CREATE INDEX IF NOT EXISTS supplier_qualifications_lookup
  ON public.supplier_qualifications (category, region, valid_to);
CREATE TABLE IF NOT EXISTS public.tender_lots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tender_id uuid NOT NULL, lot_no int NOT NULL CHECK (lot_no >= 1),
  title text NOT NULL, estimate_value numeric, currency text NOT NULL DEFAULT 'LYD',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tender_id, lot_no));
CREATE TABLE IF NOT EXISTS public.tender_bidders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tender_id uuid NOT NULL, lot_id uuid REFERENCES public.tender_lots(id),
  party_id uuid NOT NULL, invited_at timestamptz, received_at timestamptz,
  compliant boolean, qualification_id uuid REFERENCES public.supplier_qualifications(id),
  state text NOT NULL DEFAULT 'invited'
    CHECK (state IN ('invited','submitted','compliant','non_compliant','awarded','lost')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tender_id, party_id));
CREATE TABLE IF NOT EXISTS public.tender_criteria (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tender_id uuid NOT NULL, kind text NOT NULL CHECK (kind IN ('technical','commercial')),
  name text NOT NULL, weight numeric NOT NULL CHECK (weight > 0),
  min_score numeric, max_score numeric NOT NULL DEFAULT 100,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.tender_scores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bidder_id uuid NOT NULL REFERENCES public.tender_bidders(id) ON DELETE CASCADE,
  criterion_id uuid NOT NULL REFERENCES public.tender_criteria(id) ON DELETE CASCADE,
  evaluator_id uuid, evaluator_name text, score numeric NOT NULL,
  note text, conflict_declared boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (bidder_id, criterion_id, evaluator_id));
CREATE TABLE IF NOT EXISTS public.tender_prices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bidder_id uuid NOT NULL REFERENCES public.tender_bidders(id) ON DELETE CASCADE,
  boq_line_ref text, item_text text, unit text, qty numeric,
  unit_price numeric NOT NULL, currency text NOT NULL DEFAULT 'LYD',
  opening_at timestamptz, submitted_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.tender_clarifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tender_id uuid NOT NULL, bidder_id uuid REFERENCES public.tender_bidders(id),
  question text NOT NULL, answer text, asked_at timestamptz NOT NULL DEFAULT now(),
  answered_at timestamptz);
CREATE TABLE IF NOT EXISTS public.tender_evaluation_state (
  tender_id uuid PRIMARY KEY,
  technical_closed_at timestamptz, technical_closed_by text,
  price_opened_at timestamptz, estimate_value numeric,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.tender_awards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tender_id uuid NOT NULL, bidder_id uuid NOT NULL REFERENCES public.tender_bidders(id),
  award_value numeric NOT NULL, currency text NOT NULL DEFAULT 'LYD',
  delegation_limit numeric, approval_level text NOT NULL
    CHECK (approval_level IN ('proc_team','steering','higher')),
  status text NOT NULL DEFAULT 'pending_approval'
    CHECK (status IN ('pending_approval','pending_higher_approval','approved','rejected')),
  approved_by text, approved_at timestamptz, saving_vs_estimate numeric,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.tender_award_outputs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  award_id uuid NOT NULL REFERENCES public.tender_awards(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('contract','boq','rate_card')),
  ref text, detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','created')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (award_id, kind));
CREATE TABLE IF NOT EXISTS public.tender_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tender_id uuid NOT NULL, bidder_id uuid REFERENCES public.tender_bidders(id),
  kind text NOT NULL CHECK (kind IN ('invitation','award','losing','clarification')),
  message text NOT NULL, status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','sent')),
  created_at timestamptz NOT NULL DEFAULT now());

CREATE OR REPLACE FUNCTION public.supplier_qualification_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: procurement door, audited.
DECLARE v_id uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.supplier_qualifications (id, company_party_id, category, region,
      value_limit, currency, valid_from, valid_to, evidence_file_id, state)
  VALUES (coalesce(nullif(p ->> 'id','')::uuid, gen_random_uuid()),
    (p ->> 'company_party_id')::uuid, p ->> 'category', p ->> 'region',
    nullif(p ->> 'value_limit','')::numeric, coalesce(p ->> 'currency','LYD'),
    coalesce(nullif(p ->> 'valid_from','')::date, current_date),
    (p ->> 'valid_to')::date, nullif(p ->> 'evidence_file_id','')::uuid,
    coalesce(p ->> 'state','valid'))
  ON CONFLICT (id) DO UPDATE SET category = EXCLUDED.category, region = EXCLUDED.region,
    value_limit = EXCLUDED.value_limit, currency = EXCLUDED.currency,
    valid_from = EXCLUDED.valid_from, valid_to = EXCLUDED.valid_to,
    evidence_file_id = EXCLUDED.evidence_file_id, state = EXCLUDED.state,
    updated_at = now()
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) FROM public.supplier_qualifications x WHERE x.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.tender_record_save(p_kind text, p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: procurement door for lots, bidders, criteria, scores,
  -- sealed prices and clarifications, audited.
DECLARE v_id uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_kind = 'lots' THEN
    INSERT INTO public.tender_lots (id, tender_id, lot_no, title, estimate_value, currency)
    VALUES (coalesce(nullif(p ->> 'id','')::uuid, gen_random_uuid()),
      (p ->> 'tender_id')::uuid, (p ->> 'lot_no')::int, p ->> 'title',
      nullif(p ->> 'estimate_value','')::numeric, coalesce(p ->> 'currency','LYD'))
    ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title,
      estimate_value = EXCLUDED.estimate_value RETURNING id INTO v_id;
    RETURN (SELECT to_jsonb(x) FROM public.tender_lots x WHERE x.id = v_id);
  ELSIF p_kind = 'bidders' THEN
    INSERT INTO public.tender_bidders (id, tender_id, lot_id, party_id, invited_at,
        received_at, compliant, qualification_id, state)
    VALUES (coalesce(nullif(p ->> 'id','')::uuid, gen_random_uuid()),
      (p ->> 'tender_id')::uuid, nullif(p ->> 'lot_id','')::uuid,
      (p ->> 'party_id')::uuid, nullif(p ->> 'invited_at','')::timestamptz,
      nullif(p ->> 'received_at','')::timestamptz,
      nullif(p ->> 'compliant','')::boolean,
      nullif(p ->> 'qualification_id','')::uuid, coalesce(p ->> 'state','invited'))
    ON CONFLICT (id) DO UPDATE SET received_at = EXCLUDED.received_at,
      compliant = EXCLUDED.compliant, state = EXCLUDED.state
    RETURNING id INTO v_id;
    RETURN (SELECT to_jsonb(x) FROM public.tender_bidders x WHERE x.id = v_id);
  ELSIF p_kind = 'criteria' THEN
    INSERT INTO public.tender_criteria (id, tender_id, kind, name, weight, min_score, max_score)
    VALUES (coalesce(nullif(p ->> 'id','')::uuid, gen_random_uuid()),
      (p ->> 'tender_id')::uuid, p ->> 'kind', p ->> 'name',
      (p ->> 'weight')::numeric, nullif(p ->> 'min_score','')::numeric,
      coalesce(nullif(p ->> 'max_score','')::numeric, 100))
    ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, weight = EXCLUDED.weight,
      min_score = EXCLUDED.min_score, max_score = EXCLUDED.max_score
    RETURNING id INTO v_id;
    RETURN (SELECT to_jsonb(x) FROM public.tender_criteria x WHERE x.id = v_id);
  ELSIF p_kind = 'scores' THEN
    IF coalesce((p ->> 'conflict_declared')::boolean, false) IS NOT TRUE
       AND coalesce((p ->> 'conflict_declaration_required')::boolean, true) THEN
      RAISE EXCEPTION 'evaluator conflict declaration is required before scoring'
        USING ERRCODE = 'validation_failed';
    END IF;
    INSERT INTO public.tender_scores (id, bidder_id, criterion_id, evaluator_id,
        evaluator_name, score, note, conflict_declared)
    VALUES (coalesce(nullif(p ->> 'id','')::uuid, gen_random_uuid()),
      (p ->> 'bidder_id')::uuid, (p ->> 'criterion_id')::uuid,
      nullif(p ->> 'evaluator_id','')::uuid, p ->> 'evaluator_name',
      (p ->> 'score')::numeric, p ->> 'note',
      coalesce((p ->> 'conflict_declared')::boolean, false))
    ON CONFLICT (id) DO UPDATE SET score = EXCLUDED.score, note = EXCLUDED.note
    RETURNING id INTO v_id;
    RETURN (SELECT to_jsonb(x) FROM public.tender_scores x WHERE x.id = v_id);
  ELSIF p_kind = 'prices' THEN
    INSERT INTO public.tender_prices (id, bidder_id, boq_line_ref, item_text, unit,
        qty, unit_price, currency, opening_at)
    VALUES (coalesce(nullif(p ->> 'id','')::uuid, gen_random_uuid()),
      (p ->> 'bidder_id')::uuid, p ->> 'boq_line_ref', p ->> 'item_text', p ->> 'unit',
      nullif(p ->> 'qty','')::numeric, (p ->> 'unit_price')::numeric,
      coalesce(p ->> 'currency','LYD'), nullif(p ->> 'opening_at','')::timestamptz)
    RETURNING id INTO v_id;
    RETURN jsonb_build_object('id', v_id, 'sealed', true,
      'detail', 'price envelope sealed until technical scores close');
  ELSIF p_kind = 'clarifications' THEN
    INSERT INTO public.tender_clarifications (id, tender_id, bidder_id, question, answer,
        answered_at)
    VALUES (coalesce(nullif(p ->> 'id','')::uuid, gen_random_uuid()),
      (p ->> 'tender_id')::uuid, nullif(p ->> 'bidder_id','')::uuid,
      p ->> 'question', p ->> 'answer',
      CASE WHEN p ? 'answer' THEN now() END)
    ON CONFLICT (id) DO UPDATE SET answer = EXCLUDED.answer, answered_at = now()
    RETURNING id INTO v_id;
    RETURN (SELECT to_jsonb(x) FROM public.tender_clarifications x WHERE x.id = v_id);
  END IF;
  RAISE EXCEPTION 'unknown tender record kind %', p_kind USING ERRCODE = 'validation_failed';
END $$;

CREATE OR REPLACE FUNCTION public.tender_invitation_list(p_category text,
  p_region text, p_value numeric)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: procurement read door; valid qualifications only.
BEGIN
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.valid_to)
    FROM public.supplier_qualifications q
   WHERE q.state = 'valid' AND q.valid_from <= current_date AND q.valid_to >= current_date
     AND (p_category IS NULL OR q.category = p_category)
     AND (p_region IS NULL OR q.region IS NULL OR q.region = p_region)
     AND (p_value IS NULL OR q.value_limit IS NULL OR q.value_limit >= p_value)),
    '[]'::jsonb);
END $$;

-- Comparison: weighted technical totals always; prices are sealed (null)
-- until technical scores close, then totals and ranking appear.
CREATE OR REPLACE FUNCTION public.tender_compare(p_tender uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: evaluation read door; two-envelope rule enforced here.
DECLARE v_closed timestamptz;
BEGIN
  SELECT technical_closed_at INTO v_closed FROM public.tender_evaluation_state
   WHERE tender_id = p_tender;
  RETURN jsonb_build_object('tender_id', p_tender,
    'technical_closed', v_closed IS NOT NULL,
    'prices_sealed', v_closed IS NULL,
    'bidders', coalesce((SELECT jsonb_agg(row ORDER BY (row ->> 'weighted_score')::numeric DESC NULLS LAST)
      FROM (
        SELECT jsonb_build_object(
          'bidder_id', b.id, 'party_id', b.party_id, 'state', b.state,
          'compliant', b.compliant,
          'weighted_score', (SELECT CASE WHEN sum(c.weight) > 0
              THEN round(sum(s.score / c.max_score * c.weight) / sum(c.weight) * 100, 2) END
            FROM public.tender_scores s
            JOIN public.tender_criteria c ON c.id = s.criterion_id
           WHERE s.bidder_id = b.id AND c.kind = 'technical'),
          'below_minimum', EXISTS (SELECT 1 FROM public.tender_scores s
            JOIN public.tender_criteria c ON c.id = s.criterion_id
           WHERE s.bidder_id = b.id AND c.min_score IS NOT NULL AND s.score < c.min_score),
          'price_total', CASE WHEN v_closed IS NULL THEN NULL
            ELSE (SELECT coalesce(sum(coalesce(qty,1) * unit_price),0)
                    FROM public.tender_prices WHERE bidder_id = b.id) END,
          'prices', CASE WHEN v_closed IS NULL THEN '[]'::jsonb
            ELSE coalesce((SELECT jsonb_agg(to_jsonb(pr)) FROM public.tender_prices pr
                            WHERE pr.bidder_id = b.id), '[]'::jsonb) END) AS row
          FROM public.tender_bidders b WHERE b.tender_id = p_tender) rows), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.tender_technical_close(p_tender uuid, p jsonb,
  p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: evaluation chair door; opens the price envelope.
DECLARE v_bidders int; v_min int := coalesce(nullif(p ->> 'minimum_bidders','')::int, 3);
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT count(*) INTO v_bidders FROM public.tender_bidders
   WHERE tender_id = p_tender AND received_at IS NOT NULL;
  IF v_bidders < v_min AND NOT coalesce((p ->> 'waive_minimum_bidders')::boolean, false) THEN
    RAISE EXCEPTION 'minimum bidders not met: % received, % required', v_bidders, v_min
      USING ERRCODE = 'validation_failed';
  END IF;
  INSERT INTO public.tender_evaluation_state (tender_id, technical_closed_at,
      technical_closed_by, price_opened_at, estimate_value)
  VALUES (p_tender, now(), p ->> 'closed_by', now(),
    nullif(p ->> 'estimate_value','')::numeric)
  ON CONFLICT (tender_id) DO UPDATE SET technical_closed_at = now(),
    technical_closed_by = EXCLUDED.technical_closed_by, price_opened_at = now(),
    estimate_value = coalesce(EXCLUDED.estimate_value,
      public.tender_evaluation_state.estimate_value);
  RETURN public.tender_compare(p_tender);
END $$;

CREATE OR REPLACE FUNCTION public.tender_recommend(p_tender uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: recommendation read door; compliant, above minimum,
  -- highest weighted score, then lowest price.
DECLARE v_compare jsonb := public.tender_compare(p_tender); v_best jsonb;
BEGIN
  IF (v_compare ->> 'prices_sealed')::boolean THEN
    RAISE EXCEPTION 'prices are sealed until technical scores close'
      USING ERRCODE = 'validation_failed';
  END IF;
  SELECT row INTO v_best FROM jsonb_array_elements(v_compare -> 'bidders') row
   WHERE coalesce((row ->> 'compliant')::boolean, true)
     AND NOT coalesce((row ->> 'below_minimum')::boolean, false)
   ORDER BY (row ->> 'weighted_score')::numeric DESC NULLS LAST,
            (row ->> 'price_total')::numeric ASC NULLS LAST
   LIMIT 1;
  RETURN jsonb_build_object('tender_id', p_tender, 'recommended', v_best,
    'comparison', v_compare);
END $$;

-- Award: delegation limits decide the approver; over the limit needs the
-- higher approver. Outputs are contract, BOQ and rate-card drafts;
-- losing bidders are notified. Awards to unqualified suppliers are
-- refused when a qualification is required.
CREATE OR REPLACE FUNCTION public.tender_award(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: award door (PROC_TEAM / STEERING_MEMBER), audited.
DECLARE
  v_award uuid; v_value numeric := (p ->> 'award_value')::numeric;
  v_proc numeric := coalesce(nullif(p ->> 'proc_team_limit','')::numeric, 100000);
  v_steer numeric := coalesce(nullif(p ->> 'steering_limit','')::numeric, 1000000);
  v_level text; v_status text; v_estimate numeric; v_qualified boolean;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT estimate_value INTO v_estimate FROM public.tender_evaluation_state
   WHERE tender_id = (p ->> 'tender_id')::uuid;
  SELECT EXISTS (SELECT 1 FROM public.tender_bidders b
    JOIN public.supplier_qualifications q ON q.id = b.qualification_id
   WHERE b.id = (p ->> 'bidder_id')::uuid AND q.state = 'valid'
     AND q.valid_to >= current_date
     AND (q.value_limit IS NULL OR q.value_limit >= v_value)) INTO v_qualified;
  IF coalesce((p ->> 'qualification_required')::boolean, true) AND NOT v_qualified THEN
    RAISE EXCEPTION 'award to an unqualified supplier is refused (missing or expired supplier_qualification)'
      USING ERRCODE = 'validation_failed';
  END IF;
  v_level := CASE WHEN v_value <= v_proc THEN 'proc_team'
                  WHEN v_value <= v_steer THEN 'steering' ELSE 'higher' END;
  v_status := CASE WHEN v_level = 'higher' AND p ->> 'approved_by' IS NULL
                   THEN 'pending_higher_approval'
                   WHEN p ->> 'approved_by' IS NOT NULL THEN 'approved'
                   ELSE 'pending_approval' END;
  INSERT INTO public.tender_awards (tender_id, bidder_id, award_value, currency,
      delegation_limit, approval_level, status, approved_by, approved_at,
      saving_vs_estimate)
  VALUES ((p ->> 'tender_id')::uuid, (p ->> 'bidder_id')::uuid, v_value,
    coalesce(p ->> 'currency','LYD'),
    CASE v_level WHEN 'proc_team' THEN v_proc WHEN 'steering' THEN v_steer END,
    v_level, v_status, p ->> 'approved_by',
    CASE WHEN v_status = 'approved' THEN now() END,
    CASE WHEN v_estimate IS NOT NULL THEN v_estimate - v_value END)
  RETURNING id INTO v_award;
  INSERT INTO public.tender_award_outputs (award_id, kind, ref, detail, status)
  VALUES (v_award, 'contract', 'CONTRACT-' || left(v_award::text, 8),
      jsonb_build_object('tender_id', p ->> 'tender_id', 'value', v_value), 'draft'),
    (v_award, 'boq', 'BOQ-' || left(v_award::text, 8),
      jsonb_build_object('source', 'tender_prices of winning bidder'), 'draft'),
    (v_award, 'rate_card', 'RATE-CARD-' || left(v_award::text, 8),
      jsonb_build_object('source', 'winning tender prices'), 'draft')
  ON CONFLICT (award_id, kind) DO NOTHING;
  IF to_regclass('public.rate_cards') IS NOT NULL THEN
    EXECUTE 'INSERT INTO public.rate_cards (item_text, item_code, unit, rate, currency,
               contractor_party_id, tender_ref, state)
             SELECT coalesce(pr.item_text, pr.boq_line_ref, ''tender item''),
               pr.boq_line_ref, coalesce(pr.unit, ''each''), pr.unit_price, pr.currency,
               b.party_id, $1::text, ''active''
               FROM public.tender_prices pr
               JOIN public.tender_bidders b ON b.id = pr.bidder_id
              WHERE pr.bidder_id = $2'
      USING (p ->> 'tender_id'), (p ->> 'bidder_id')::uuid;
    UPDATE public.tender_award_outputs SET status = 'created'
     WHERE award_id = v_award AND kind = 'rate_card';
  END IF;
  UPDATE public.tender_bidders SET state = 'awarded'
   WHERE id = (p ->> 'bidder_id')::uuid;
  INSERT INTO public.tender_notices (tender_id, bidder_id, kind, message)
  SELECT (p ->> 'tender_id')::uuid, b.id, 'losing',
    'Thank you for bidding; the tender was awarded to another bidder.'
    FROM public.tender_bidders b
   WHERE b.tender_id = (p ->> 'tender_id')::uuid
     AND b.id <> (p ->> 'bidder_id')::uuid;
  UPDATE public.tender_bidders SET state = 'lost'
   WHERE tender_id = (p ->> 'tender_id')::uuid
     AND id <> (p ->> 'bidder_id')::uuid AND state <> 'awarded';
  RETURN (SELECT to_jsonb(x) || jsonb_build_object(
      'outputs', coalesce((SELECT jsonb_agg(to_jsonb(o)) FROM public.tender_award_outputs o
        WHERE o.award_id = v_award), '[]'::jsonb),
      'losing_notices', (SELECT count(*) FROM public.tender_notices
        WHERE tender_id = (p ->> 'tender_id')::uuid AND kind = 'losing'))
    FROM public.tender_awards x WHERE x.id = v_award);
END $$;

CREATE OR REPLACE FUNCTION public.tender_dashboard_json()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: procurement read door.
BEGIN
  RETURN jsonb_build_object(
    'qualifications', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.valid_to)
      FROM public.supplier_qualifications x), '[]'::jsonb),
    'bidders', coalesce((SELECT jsonb_agg(to_jsonb(x)) FROM public.tender_bidders x), '[]'::jsonb),
    'criteria', coalesce((SELECT jsonb_agg(to_jsonb(x)) FROM public.tender_criteria x), '[]'::jsonb),
    'clarifications', coalesce((SELECT jsonb_agg(to_jsonb(x))
      FROM public.tender_clarifications x), '[]'::jsonb),
    'awards', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC)
      FROM public.tender_awards x), '[]'::jsonb),
    'kpi', jsonb_build_object(
      'bidders_per_tender', (SELECT CASE WHEN count(DISTINCT tender_id) = 0 THEN NULL
          ELSE round(count(*)::numeric / count(DISTINCT tender_id), 1) END
        FROM public.tender_bidders),
      'saving_vs_estimate', (SELECT coalesce(sum(saving_vs_estimate),0)
        FROM public.tender_awards WHERE status = 'approved'),
      'awards_to_unqualified', (SELECT count(*) FROM public.tender_awards a
        JOIN public.tender_bidders b ON b.id = a.bidder_id
        WHERE b.qualification_id IS NULL)));
END $$;

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['supplier_qualifications','tender_lots','tender_bidders','tender_criteria','tender_scores','tender_prices','tender_clarifications','tender_evaluation_state','tender_awards','tender_award_outputs','tender_notices'] LOOP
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
  ('procurement.tendering','procurement','object',
   '{"enabled":false,"two_envelope":true,"minimum_bidders":3,"conflict_declaration":true,"score_rules":{"technical_weight":70,"commercial_weight":30},"delegation_limits":{"proc_team":100000,"steering":1000000},"roles":["PROC_TEAM","STEERING_MEMBER"]}'::jsonb,
   NULL,'/settings/procurement/tendering',
   'Tender evaluation and award: two envelope, minimum bidders, conflict declaration, score rules, delegation limits.',
   '202612312310 FEAT-12',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"procurement/tendering","label_en":"Tendering","label_ar":"المناقصات","order":45}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/companies","en":"Companies","ar":"الشركات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['supplier_qualification_save(jsonb,text)','tender_record_save(text,jsonb,text)','tender_invitation_list(text,text,numeric)','tender_compare(uuid)','tender_technical_close(uuid,jsonb,text)','tender_recommend(uuid)','tender_award(jsonb,text)','tender_dashboard_json()'] LOOP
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
