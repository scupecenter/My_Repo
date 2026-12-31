-- 202612312352_contract_securities (FEAT-14): contract securities:
-- guarantees, bonds, insurance and advance recovery. Mirror:
-- db/sql/202612312352_contract_securities.sql (byte-identical).
--
-- An expired performance or advance guarantee is a direct loss, and a
-- contract often has several securities; #4482 adds one bond set per
-- contract, so two guarantees cannot be stored. This adds the
-- contract_securities register table (many rows per contract: bid /
-- performance / advance / retention guarantee, insurance), the check
-- door (required kinds by value and type from Settings
-- contracts.securities), the advance-payment gate (no advance payment
-- without a valid advance guarantee covering it), the expiring list
-- for 60/30-day extension letters, and release proposal after closure.
-- The #4482 bond columns, if that carrier lands, migrate into rows
-- here; nothing here depends on them.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.contract_securities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id uuid NOT NULL REFERENCES public.pmo_contracts (id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN
    ('bid','performance','advance','retention','insurance')),
  issuer text,
  number text,
  amount numeric(19,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  currency text NOT NULL DEFAULT 'LYD' CHECK (currency ~ '^[A-Z]{3}$'),
  valid_from date,
  valid_to date,
  original_held_by text,
  file_ref text,
  state text NOT NULL DEFAULT 'held'
    CHECK (state IN ('held','extended','claimed','released')),
  created_by uuid REFERENCES public.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (valid_to IS NULL OR valid_from IS NULL OR valid_to >= valid_from)
);
CREATE INDEX IF NOT EXISTS contract_securities_contract
  ON public.contract_securities (contract_id, kind, state);
CREATE INDEX IF NOT EXISTS contract_securities_expiry
  ON public.contract_securities (valid_to) WHERE state IN ('held','extended');

DO $$
BEGIN
  ALTER TABLE public.contract_securities ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.contract_securities FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS contract_securities_definer ON public.contract_securities;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    CREATE POLICY contract_securities_definer ON public.contract_securities
      TO sham_definer USING (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL)) WITH CHECK (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL));
  END IF;
  DROP POLICY IF EXISTS contract_securities_signed_in ON public.contract_securities;
  CREATE POLICY contract_securities_signed_in ON public.contract_securities
    FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
  REVOKE ALL ON public.contract_securities FROM PUBLIC;
END $$;

CREATE OR REPLACE FUNCTION public.contract_securities_settings() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(
    (SELECT default_value FROM public.settings_registry WHERE key = 'contracts.securities'),
    '{"enabled":true,"warn_days":[60,30],"advance_cover_pct":100,
      "performance_min_value":0,"required_kinds":["performance"]}'::jsonb) $$;

CREATE OR REPLACE FUNCTION public.contract_securities_json(p_contract uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: contract securities read for the contract page tab.
DECLARE c record;
BEGIN
  SELECT * INTO c FROM public.pmo_contracts WHERE id = p_contract;
  IF c IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object(
    'contract_id', c.id, 'contract_ref', c.contract_ref,
    'contract_value', c.contract_value, 'currency', c.currency,
    'advance_amount', c.advance_amount,
    'securities', coalesce((SELECT jsonb_agg(to_jsonb(s) || jsonb_build_object(
        'valid_now', s.state IN ('held','extended')
          AND (s.valid_to IS NULL OR s.valid_to >= current_date),
        'days_to_expiry', CASE WHEN s.valid_to IS NULL THEN NULL
                               ELSE s.valid_to - current_date END)
      ORDER BY s.kind, s.valid_to NULLS LAST)
      FROM public.contract_securities s WHERE s.contract_id = c.id), '[]'::jsonb),
    'secured_amount', coalesce((SELECT sum(amount) FROM public.contract_securities s
      WHERE s.contract_id = c.id AND s.state IN ('held','extended')
        AND (s.valid_to IS NULL OR s.valid_to >= current_date)), 0),
    'settings', public.contract_securities_settings());
END $$;

CREATE OR REPLACE FUNCTION public.contract_security_save(p jsonb, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: contract security write, audited, reason required.
DECLARE v_id uuid := nullif(p ->> 'id','')::uuid; a uuid := public.app_actor();
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF a IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  INSERT INTO public.contract_securities (id, contract_id, kind, issuer, number,
      amount, currency, valid_from, valid_to, original_held_by, file_ref, state, created_by)
  VALUES (coalesce(v_id, gen_random_uuid()), (p ->> 'contract_id')::uuid, p ->> 'kind',
    p ->> 'issuer', p ->> 'number', coalesce((p ->> 'amount')::numeric, 0),
    coalesce(nullif(p ->> 'currency',''), 'LYD'),
    nullif(p ->> 'valid_from','')::date, nullif(p ->> 'valid_to','')::date,
    p ->> 'original_held_by', p ->> 'file_ref',
    coalesce(nullif(p ->> 'state',''), 'held'), a)
  ON CONFLICT (id) DO UPDATE SET kind = EXCLUDED.kind, issuer = EXCLUDED.issuer,
    number = EXCLUDED.number, amount = EXCLUDED.amount, currency = EXCLUDED.currency,
    valid_from = EXCLUDED.valid_from, valid_to = EXCLUDED.valid_to,
    original_held_by = EXCLUDED.original_held_by, file_ref = EXCLUDED.file_ref,
    state = EXCLUDED.state, updated_at = now()
  RETURNING id INTO v_id;
  PERFORM public.log_audit_write('contract_security_save', 'contract_security',
    v_id::text, NULL, jsonb_build_object('kind', p ->> 'kind', 'state', p ->> 'state'),
    btrim(p_reason));
  RETURN (SELECT to_jsonb(s) FROM public.contract_securities s WHERE s.id = v_id);
END $$;

-- The check door: required kinds present and valid, expired-in-force
-- count, and the advance gate. purpose='advance' with an amount refuses
-- (allowed=false with the reason) when no valid advance guarantee
-- covers the payment; callers must not pay an advance on allowed=false.
CREATE OR REPLACE FUNCTION public.contract_securities_check(
  p_contract uuid, p_purpose text, p_amount numeric) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: securities check + advance gate read.
DECLARE
  c record; cfg jsonb := public.contract_securities_settings();
  required text[]; missing text[]; expired int; advance_cover numeric;
  allowed boolean := true; reasons text[] := ARRAY[]::text[];
BEGIN
  SELECT * INTO c FROM public.pmo_contracts WHERE id = p_contract;
  IF c IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  required := ARRAY(SELECT jsonb_array_elements_text(
    coalesce(cfg -> 'required_kinds', '["performance"]'::jsonb)));
  IF c.contract_value < coalesce((cfg ->> 'performance_min_value')::numeric, 0) THEN
    required := array_remove(required, 'performance');
  END IF;
  IF c.advance_amount > 0 AND NOT ('advance' = ANY (required)) THEN
    required := required || 'advance';
  END IF;
  SELECT coalesce(array_agg(k), ARRAY[]::text[]) INTO missing
    FROM unnest(required) k
   WHERE NOT EXISTS (SELECT 1 FROM public.contract_securities s
      WHERE s.contract_id = c.id AND s.kind = k
        AND s.state IN ('held','extended')
        AND (s.valid_to IS NULL OR s.valid_to >= current_date));
  SELECT count(*)::int INTO expired FROM public.contract_securities s
   WHERE s.contract_id = c.id AND s.state IN ('held','extended')
     AND s.valid_to IS NOT NULL AND s.valid_to < current_date;
  SELECT coalesce(sum(amount), 0) INTO advance_cover
    FROM public.contract_securities s
   WHERE s.contract_id = c.id AND s.kind = 'advance'
     AND s.state IN ('held','extended')
     AND (s.valid_to IS NULL OR s.valid_to >= current_date);
  IF coalesce((cfg ->> 'enabled')::boolean, true) THEN
    IF cardinality(missing) > 0 THEN
      allowed := false;
      reasons := reasons || ('missing or expired required securities: '
                             || array_to_string(missing, ', '));
    END IF;
    IF p_purpose = 'advance' THEN
      IF advance_cover < coalesce(p_amount, c.advance_amount)
           * coalesce((cfg ->> 'advance_cover_pct')::numeric, 100) / 100 THEN
        allowed := false;
        reasons := reasons || 'advance payment refused: no valid advance guarantee covering it';
      END IF;
    END IF;
  END IF;
  RETURN jsonb_build_object(
    'contract_id', c.id, 'allowed', allowed, 'reasons', to_jsonb(reasons),
    'required_kinds', to_jsonb(required), 'missing_kinds', to_jsonb(missing),
    'expired_in_force', expired, 'advance_cover', advance_cover,
    'advance_amount', c.advance_amount,
    'secured_pct', CASE WHEN c.contract_value > 0 THEN round(
      100 * coalesce((SELECT sum(amount) FROM public.contract_securities s
        WHERE s.contract_id = c.id AND s.state IN ('held','extended')
          AND (s.valid_to IS NULL OR s.valid_to >= current_date)), 0)
      / c.contract_value, 2) ELSE NULL END);
END $$;

-- Expiring securities for the 60/30-day extension letters + card.
CREATE OR REPLACE FUNCTION public.contract_securities_expiring_json(p_days int)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: expiring securities read.
  SELECT jsonb_build_object(
    'within_days', coalesce(p_days, 60),
    'items', coalesce((SELECT jsonb_agg(to_jsonb(s) || jsonb_build_object(
        'contract_ref', c.contract_ref,
        'days_to_expiry', s.valid_to - current_date,
        'letter_due', CASE WHEN s.valid_to - current_date <= 30 THEN 30 ELSE 60 END)
      ORDER BY s.valid_to)
      FROM public.contract_securities s
      JOIN public.pmo_contracts c ON c.id = s.contract_id
     WHERE s.state IN ('held','extended') AND s.valid_to IS NOT NULL
       AND s.valid_to < current_date + coalesce(p_days, 60)), '[]'::jsonb)) $$;

-- Release is proposed, never automatic: after contract closure (FAC /
-- final account recorded by closing the contract) list what may be
-- released for a human decision through contract_security_save.
CREATE OR REPLACE FUNCTION public.contract_securities_release_propose(p_contract uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: release proposal read.
DECLARE c record;
BEGIN
  SELECT * INTO c FROM public.pmo_contracts WHERE id = p_contract;
  IF c IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object(
    'contract_id', c.id, 'contract_state', c.state,
    'proposed', c.state IN ('closed','expired'),
    'securities', coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.kind)
      FROM public.contract_securities s
     WHERE s.contract_id = c.id AND s.state IN ('held','extended')), '[]'::jsonb));
END $$;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('contracts.securities', 'contracts', 'object',
   '{"enabled":true,"warn_days":[60,30],"advance_cover_pct":100,"performance_min_value":0,"required_kinds":["performance"]}'::jsonb,
   NULL, '/settings/contracts-securities',
   'Required contract security kinds by value, advance cover percent and expiry warning days (FEAT-14).',
   '202612312352 FEAT-14', now(), ARRAY['global'], '{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"contracts-securities","label_en":"Contract securities","label_ar":"ضمانات العقود","order":50}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/contracts/securities","en":"Contract securities","ar":"ضمانات العقود"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'contract_securities_settings()', 'contract_securities_json(uuid)',
    'contract_security_save(jsonb,text)',
    'contract_securities_check(uuid,text,numeric)',
    'contract_securities_expiring_json(int)',
    'contract_securities_release_propose(uuid)'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app, pmis_app', f);
    END IF;
  END LOOP;
END $$;
