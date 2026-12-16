-- 9675_pmo_demand_threshold: PMO bundle J-2, item 2f (the PMO-02 minimum-score threshold).
-- Mirror: db/sql/9675_pmo_demand_threshold.sql (kept byte-identical to prisma/migrations/9675_pmo_demand_threshold/migration.sql).
--
-- WHAT THIS ADDS. A minimum for the weighted demand score. The weights already sum to 100 — that
-- is enforced in the canonical admin_save_pmo_settings (9677, this bundle), which
-- preserves min_total_score on every demand save, so there is nothing to do there. The threshold
-- itself lives in the pmo.demand document as min_total_score (default 3.00 on the 0–5 scale) and is
-- enforced in two places: the accept seams check it first (9670's pmo_demand_accept and #3863's
-- pmo_demand_decide, which must call pmo_demand_min_score() at rebase), and this migration's
-- BEFORE UPDATE trigger binds every path, including a direct UPDATE — a demand whose total score is
-- missing or below the minimum cannot become accepted, by any route. Setting the threshold to 0
-- disables the minimum (a score is still required to accept: an unscored demand has no total).
-- The setting update is idempotent (it only writes when the key is absent), and it is a no-op
-- until #3863's pmo.demand document exists — the reader defaults to 3.00 either way. #3863's
-- rebase adds "min_total_score": 3.00 to its pmo.demand seed so the value is visible from the start.
-- DEPENDENCIES. #3863 (pmo.demand document), 9677 (canonical admin_save_pmo_settings), 9670 (pmo_demand_min_score).
-- RESET. None: this migration changes a setting value and adds a trigger, no table.

SELECT set_config('app.region_ids', '*', true);

UPDATE public.settings SET value = value || '{"min_total_score": 3.00}'::jsonb, updated_at = now()
  WHERE key = 'pmo.demand' AND NOT (value ? 'min_total_score');

-- The backstop: no demand becomes accepted below the minimum, by any route.
CREATE OR REPLACE FUNCTION public.pmo_demand_accept_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE min_score numeric := public.pmo_demand_min_score();
BEGIN
  IF NEW.status = 'accepted' AND OLD.status IS DISTINCT FROM 'accepted' THEN
    IF NEW.total_score IS NULL OR NEW.total_score < min_score THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object(
        'path', '/total_score', 'code', 'invalid',
        'message', 'A demand is accepted only with a total score of ' || min_score || ' or more.'))));
    END IF;
  END IF;
  RETURN NEW;
END $$;
DO $g$ BEGIN IF to_regclass('public.pmo_demands') IS NOT NULL THEN EXECUTE 'DROP TRIGGER IF EXISTS pmo_demand_accept_guard_trg ON public.pmo_demands'; END IF; END $g$;
DO $g$ BEGIN IF to_regclass('public.pmo_demands') IS NOT NULL THEN EXECUTE 'CREATE TRIGGER pmo_demand_accept_guard_trg BEFORE UPDATE ON public.pmo_demands
  FOR EACH ROW EXECUTE FUNCTION public.pmo_demand_accept_guard()'; END IF; END $g$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_demand_accept_guard()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_path_threshold_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'pmo.demand.min_total_score', 'default', 3.00,
          'doors', jsonb_build_array('pmo_demand_min_score', 'pmo_demand_accept_guard')),
        'PMO path: the minimum demand score threshold, enforced by the accept seams and the accept guard trigger (migration 9675).');
