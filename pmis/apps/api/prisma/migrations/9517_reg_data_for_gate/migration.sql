-- 9517_reg_data_for_gate (tighten only): reg_data_for returned register enrichment (fleet readiness, bookable,
-- out_of_region home_region compare, advance balance/currency) to any caller, including pmis_app before a session;
-- only the financial_advances amounts were shielded (fin_amounts_visible). Same signature, owner and results;
-- the door rule now runs before any data is read or returned.
-- Mirror: db/sql/9517_reg_data_for_gate.sql (byte-identical to prisma/migrations/9517_reg_data_for_gate/migration.sql).

CREATE OR REPLACE FUNCTION reg_data_for(p_id uuid, p_key text, p_type text, p_entity uuid, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE out jsonb := p_data; c jsonb; veh public.register_records%ROWTYPE; hr text; sc int;
BEGIN
  -- door rule (9517, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'reg_data_for: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_key = 'procurement' THEN
    IF public.fa_field_work(p_data) THEN
      c := public.fleet_readiness(p_entity);
      out := p_data || jsonb_strip_nulls(jsonb_build_object('readiness', c ->> 'readiness', 'ready_date', c ->> 'ready_date')) || jsonb_build_object('open_advances_after_close', (c ->> 'open_advances_after_close')::boolean);
    END IF;
  ELSIF p_key = 'car_dispatcher' THEN
    IF p_type = 'vehicle' THEN out := p_data || jsonb_build_object('bookable', public.fleet_vehicle_bookable(p_data, public.cal_today()));
    ELSIF p_type = 'booking' THEN
      SELECT * INTO veh FROM public.fa_latest('car_dispatcher') v WHERE v.record_type = 'vehicle' AND v.entity_id::text = p_data ->> 'vehicle_id';
      SELECT s.region_id INTO sc FROM public.sites s WHERE s.id::text = p_data ->> 'site_id';
      SELECT rg.code INTO hr FROM public.regions rg WHERE rg.id = sc;
      out := p_data || jsonb_build_object('out_of_region', veh.id IS NOT NULL AND hr IS NOT NULL AND coalesce(veh.data ->> 'home_region', hr) <> hr);
    END IF;
  ELSIF p_key = 'financial_advances' THEN
    IF p_type = 'advance' THEN out := p_data || jsonb_build_object('balance', public.fin_balance(p_entity)); END IF;
    out := out || '{"currency": "LYD"}'::jsonb;
    IF NOT public.fin_amounts_visible(p_id, p_type, p_data) THEN
      out := (out - 'requested_amount' - 'approved_amount' - 'disbursed_amount' - 'amount' - 'returned_amount' - 'balance') || '{"amounts_hidden": true}'::jsonb;
    END IF;
  END IF;
  RETURN out;
END $$;
