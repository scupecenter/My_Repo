-- 12735_automation_expansion (items 332+340): automation expansion on the
-- one outbox. queue_enqueue is migration 12734 (PR1); triggers check for
-- it and stay inert until it lands, so merge order cannot break writes. Notifications/mail/integrations enqueue by channel;
-- delete/retention, warehouse shortage, snags and custody PAC/DLP/FAC
-- emit dotted domain events. Emitters never fail the writing transaction
-- and never write a parallel queue. Activation stays the existing
-- automation.orchestration settings (OFF by default): events queue only
-- while event_intake+outbox are on, checked inside queue consumers.

-- No channel-door wrappers: queue_enqueue (PR1) is the one door; dead
-- notify/integration/retention wrappers were removed in audit (no caller).

-- Domain emitter for register records: snags -> corrective-work event,
-- PAC/DLP/FAC custody/acceptance milestones, generic delete/retention.
-- Register keys are matched by pattern so renamed registers still emit;
-- the subject carries register_key + entity/state for flow conditions.
CREATE OR REPLACE FUNCTION public.automation_register_domain_emit() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record; ev text; occ text;
BEGIN
  r := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  ev := CASE
    WHEN r.register_key ~* '(^|_)snags?(_|$)' THEN 'snag.' || lower(TG_OP)
    WHEN r.register_key ~* '(^|_)pac(_|$)' THEN 'custody.pac_' || lower(TG_OP)
    WHEN r.register_key ~* '(^|_)fac(_|$)' THEN 'custody.fac_' || lower(TG_OP)
    WHEN r.register_key ~* '(^|_)(dlp|warranty)(_|$)'
      THEN 'custody.dlp_' || lower(TG_OP)
    WHEN r.register_key ~* '(^|_)(custody|advance)(_|$)'
      THEN 'custody.' || lower(TG_OP)
    ELSE NULL END;
  IF ev IS NULL AND TG_OP <> 'DELETE' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  ev := coalesce(ev, 'register.deleted');
  occ := 'domain:' || r.register_key || ':' || r.entity_id::text || ':'
         || lower(TG_OP) || ':'
         || floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint::text;
  BEGIN
    PERFORM public.queue_enqueue('automation', ev,
      jsonb_build_object('register_key', r.register_key, 'entity_id', r.entity_id,
        'record_id', r.id, 'state', r.state, 'site_id', r.site_id,
        'region_id', r.region_id, 'op', lower(TG_OP), 'occurrence_key', occ),
      occ, NULL, 5, 'register');
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'domain emit % % failed: %', r.register_key, TG_OP, SQLERRM;
  END;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
DROP TRIGGER IF EXISTS zz_register_domain_emit ON public.register_records;
CREATE TRIGGER zz_register_domain_emit AFTER INSERT OR UPDATE OR DELETE
  ON public.register_records FOR EACH ROW
  EXECUTE FUNCTION public.automation_register_domain_emit();

-- Warehouse shortage: movement lines emit warehouse.movement_changed;
-- the shortage scan (job-called) enqueues warehouse.stock_low once per
-- item per day when available stock is at/under the reorder level.
-- Stock availability is read through wh_movement_lines net quantity;
-- verify against the live stock view before upload (unseen locally).
CREATE OR REPLACE FUNCTION public.automation_warehouse_emit() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE occ text;
BEGIN
  occ := 'warehouse:movement:' || coalesce(NEW.movement_id, OLD.movement_id)::text
         || ':' || lower(TG_OP) || ':'
         || floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint::text;
  BEGIN
    PERFORM public.queue_enqueue('automation', 'warehouse.movement_changed',
      jsonb_build_object('movement_id', coalesce(NEW.movement_id, OLD.movement_id),
        'op', lower(TG_OP), 'occurrence_key', occ), occ, NULL, 5, 'warehouse');
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'warehouse emit failed: %', SQLERRM;
  END;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
DO $$
BEGIN
  IF to_regclass('public.wh_movement_lines') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS zz_warehouse_emit ON public.wh_movement_lines;
    CREATE TRIGGER zz_warehouse_emit AFTER INSERT OR UPDATE OR DELETE
      ON public.wh_movement_lines FOR EACH ROW
      EXECUTE FUNCTION public.automation_warehouse_emit();
  END IF;
END $$;

-- Warehouse shortage scan: called hourly from jobs.service before the
-- outbox drain; enqueues warehouse.stock_low once per item per day
-- (occurrence dedupe in queue_enqueue makes re-runs no-ops).
CREATE OR REPLACE FUNCTION public.warehouse_stock_low_scan() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record; n int := 0; id uuid;
BEGIN
  -- Inert until PR1 12734 lands: the job caller must never fail on a
  -- missing queue door when this carrier merges first.
  IF to_regprocedure('public.queue_enqueue(text,text,jsonb,text,uuid,integer,text)') IS NULL THEN RETURN 0; END IF;
  IF to_regclass('public.warehouse_reorder_limits') IS NULL THEN RETURN 0; END IF;
  FOR r IN
    SELECT l.item_id, i.item_code, l.reorder_level,
           coalesce(st.available, 0) AS available
      FROM public.warehouse_reorder_limits l
      JOIN public.warehouse_items i ON i.id = l.item_id AND i.is_active
      LEFT JOIN public.wh_stock_levels(NULL::uuid, NULL::uuid) st
        ON st.item_id = l.item_id
     WHERE coalesce(st.available, 0) <= l.reorder_level
     ORDER BY l.item_id LIMIT 500
  LOOP
    id := public.queue_enqueue('automation', 'warehouse.stock_low',
      jsonb_build_object('item_id', r.item_id, 'item_code', r.item_code,
        'available', r.available, 'reorder_level', r.reorder_level,
        'occurrence_key', 'warehouse:stock_low:' || r.item_id::text || ':' || current_date::text),
      'warehouse:stock_low:' || r.item_id::text || ':' || current_date::text,
      NULL, 5, 'warehouse');
    IF id IS NOT NULL THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    ALTER FUNCTION public.warehouse_stock_low_scan() OWNER TO pmis_definer;
    ALTER FUNCTION public.automation_register_domain_emit() OWNER TO pmis_definer;
    ALTER FUNCTION public.automation_warehouse_emit() OWNER TO pmis_definer;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.warehouse_stock_low_scan() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.warehouse_stock_low_scan() TO pmis_definer;
REVOKE ALL ON FUNCTION public.automation_register_domain_emit() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.automation_register_domain_emit() TO pmis_definer;
REVOKE ALL ON FUNCTION public.automation_warehouse_emit() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.automation_warehouse_emit() TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.warehouse_stock_low_scan() TO pmis_app;
  END IF;
END $$;
