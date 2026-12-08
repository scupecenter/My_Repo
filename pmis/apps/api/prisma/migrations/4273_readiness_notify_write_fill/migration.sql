-- 4273_readiness_notify_write_fill (G10 of the full-automation review, 2026-12-05): the readiness notice is HLC-only (0174) and the
-- GECOL/HLC readiness the dashboard shows is computed only at read time (dashboard-ops.service.ts gecolSection/hlcSection). This closes both halves.
-- Mirror: db/sql/4273_readiness_notify_write_fill.sql (kept identical to prisma/migrations/4273_readiness_notify_write_fill/migration.sql).
--
-- A. GECOL ready notice (the 0174 mirror): when a Procurement record is approved, every current GECOL row of the site that links to it
--    (register_links 1080: gecol.procurement_record_id) and is not yet powered gets its entry holders told (kind register_assigned, Matrix
--    holders, never the approver). GECOL has no Procurement scope (Q56), so the link — not a scope — is what ties the order to the row.
-- B. Handover-ready notice: when a GECOL record is approved with a power-on date and the site's HLC is already in service, or an HLC record
--    is approved with an in-service date and the site's GECOL is already powered, the readiness_handover entry holders are told the site is
--    ready for handover (power on and fiber in service). Nothing is sent when the site already has a current handover record (nothing waits),
--    mirroring the 0174 rule. The triggering side is read from NEW.data (just approved); the other side from the typed table (the approved
--    projection, the same source the dashboard reads), so the notice never depends on projection order.
-- C. Write-time fill: site_readiness stores one row per site with the same GECOL/HLC readiness the dashboard computes at read time
--    (powered / in service, waiting since, no record, civil-ready-no-power, installed-not-in-service) plus the handover readiness
--    (closure_ready, uplink ready date, power safe). refresh_site_readiness(site_id) recomputes it; triggers on gecol_records, hlc_records,
--    readiness_handover, sites, task_instances (B13) and procurement_records (pr_date, the HLC waiting source) refresh the affected site on
--    every write. The dashboard keeps reading live (it stays the truth); the stored row is what search, export and alerts read without recomputing.
--    Derived only: the application never writes site_readiness directly (pmis_app has SELECT only). A reset deletes through the same triggers
--    and the site FK cascade, so no data_reset_plan row is needed.
-- Additive: one table, seven functions, eight triggers; no grant, permission, kind or contract change. No DROP, no delete of existing data.
-- Related open work, not duplicated: #3155 (G10, mig 4216) turns the HLC notice into a Settings table with the other rules OFF; this PR turns
-- ON the concrete GECOL and handover-ready rules and adds the write-time fill #3155 does not cover. #3092 (RG-RDY, mig 5135) computes the
-- Readiness & Handover register's own columns on read and never stores them; site_readiness is the dashboard GECOL/HLC readiness, different values.

SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------------------------------------------------------------
-- C. The stored readiness of a site (one row per site, derived, never typed by a person)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.site_readiness (
  site_id uuid PRIMARY KEY,
  region_id integer NOT NULL,
  in_scope_gecol boolean NOT NULL DEFAULT false,
  gecol_powered boolean NOT NULL DEFAULT false,
  gecol_waiting_since date,
  gecol_no_record boolean NOT NULL DEFAULT false,
  gecol_civil_ready_no_power boolean NOT NULL DEFAULT false,
  in_scope_hlc boolean NOT NULL DEFAULT false,
  hlc_in_service boolean NOT NULL DEFAULT false,
  hlc_waiting_since date,
  hlc_no_record boolean NOT NULL DEFAULT false,
  hlc_installed_not_in_service boolean NOT NULL DEFAULT false,
  handover_ready boolean NOT NULL DEFAULT false,
  handover_uplink_ready_date date,
  handover_power_safe boolean,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT site_readiness_site_region_uq UNIQUE (site_id, region_id),
  CONSTRAINT site_readiness_site_fk FOREIGN KEY (site_id, region_id) REFERENCES public.sites (id, region_id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS site_readiness_region_idx ON public.site_readiness (region_id);
COMMENT ON TABLE public.site_readiness IS '4273 (G10): the GECOL/HLC/handover readiness of a site, filled at write time by refresh_site_readiness. The dashboard still reads live; this row is the stored copy search, export and alerts read. Consumers apply the same active / not-cancelled / in-scope filters as the dashboard.';

DO $$
BEGIN
  EXECUTE 'ALTER TABLE public.site_readiness OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON TABLE public.site_readiness FROM PUBLIC';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.site_readiness FROM pmis_app';
    EXECUTE 'GRANT SELECT ON public.site_readiness TO pmis_app';
  END IF;
END $$;

-- RLS hardening (audit review 2026-12-07; 0060 precedent): site_readiness is definer-only — the refresh/trigger
-- functions run as pmis_definer (BYPASSRLS), so ENABLE+FORCE cannot block the write-time fill (verified locally:
-- a pmis_migrator-owned SECURITY DEFINER writer is denied, a pmis_definer-owned one succeeds). pmis_app keeps
-- SELECT only and sees no rows (no policy for it); every write goes through the definer doors.
ALTER TABLE public.site_readiness ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_readiness FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_definer ON public.site_readiness FOR ALL TO pmis_definer USING (true) WITH CHECK (true);

-- The recompute: the same predicates as dashboard-ops.service.ts gecolSection/hlcSection (sites LEFT JOIN gecol_records/hlc_records,
-- PAC B13 approved for civil-ready-no-power, the linked Procurement pr_date for the HLC wait), plus the handover row.
CREATE OR REPLACE FUNCTION public.refresh_site_readiness(p_site_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record;
BEGIN
  -- grant-gate: internal, called only by the readiness triggers (owner pmis_definer); pmis_app has no EXECUTE and it recomputes derived data only
  SELECT s.region_id,
         s.scope_gecol_power = 'yes' AS in_scope_gecol,
         g.power_on_date IS NOT NULL AS gecol_powered,
         CASE WHEN g.id IS NOT NULL AND g.power_on_date IS NULL THEN g.request_date END AS gecol_waiting_since,
         g.id IS NULL AS gecol_no_record,
         (g.power_on_date IS NULL AND pac.approved_date IS NOT NULL) AS gecol_civil_ready_no_power,
         s.scope_hlc_fiber = 'yes' AS in_scope_hlc,
         h.in_service_date IS NOT NULL AS hlc_in_service,
         CASE WHEN h.id IS NOT NULL AND h.in_service_date IS NULL THEN coalesce(h.request_date, pr.pr_date) END AS hlc_waiting_since,
         h.id IS NULL AS hlc_no_record,
         (h.in_service_date IS NULL AND h.installation_date IS NOT NULL) AS hlc_installed_not_in_service,
         coalesce(rh.closure_ready, false) AS handover_ready,
         rh.uplink_ready_date AS handover_uplink_ready_date,
         rh.commissioning_power_safe AS handover_power_safe
    INTO r
    FROM public.sites s
    LEFT JOIN public.gecol_records g ON g.site_id = s.id AND g.region_id = s.region_id
    LEFT JOIN public.hlc_records h ON h.site_id = s.id AND h.region_id = s.region_id
    LEFT JOIN public.procurement_records pr ON pr.register_record_id = h.procurement_record_id
    LEFT JOIN public.readiness_handover rh ON rh.site_id = s.id AND rh.region_id = s.region_id
    LEFT JOIN LATERAL (
      SELECT ti.approved_date FROM public.task_instances ti
      JOIN public.task_definitions td ON td.id = ti.task_def_id
      WHERE ti.site_id = s.id AND td.code = 'B13' AND ti.approved_date IS NOT NULL
      LIMIT 1
    ) pac ON true
    WHERE s.id = p_site_id;
  IF r.region_id IS NULL THEN RETURN; END IF;
  INSERT INTO public.site_readiness (site_id, region_id, in_scope_gecol, gecol_powered, gecol_waiting_since, gecol_no_record,
    gecol_civil_ready_no_power, in_scope_hlc, hlc_in_service, hlc_waiting_since, hlc_no_record, hlc_installed_not_in_service,
    handover_ready, handover_uplink_ready_date, handover_power_safe, updated_at)
  VALUES (p_site_id, r.region_id, r.in_scope_gecol, r.gecol_powered, r.gecol_waiting_since, r.gecol_no_record,
    r.gecol_civil_ready_no_power, r.in_scope_hlc, r.hlc_in_service, r.hlc_waiting_since, r.hlc_no_record, r.hlc_installed_not_in_service,
    r.handover_ready, r.handover_uplink_ready_date, r.handover_power_safe, now())
  ON CONFLICT (site_id) DO UPDATE SET region_id = EXCLUDED.region_id, in_scope_gecol = EXCLUDED.in_scope_gecol,
    gecol_powered = EXCLUDED.gecol_powered, gecol_waiting_since = EXCLUDED.gecol_waiting_since, gecol_no_record = EXCLUDED.gecol_no_record,
    gecol_civil_ready_no_power = EXCLUDED.gecol_civil_ready_no_power, in_scope_hlc = EXCLUDED.in_scope_hlc,
    hlc_in_service = EXCLUDED.hlc_in_service, hlc_waiting_since = EXCLUDED.hlc_waiting_since, hlc_no_record = EXCLUDED.hlc_no_record,
    hlc_installed_not_in_service = EXCLUDED.hlc_installed_not_in_service, handover_ready = EXCLUDED.handover_ready,
    handover_uplink_ready_date = EXCLUDED.handover_uplink_ready_date, handover_power_safe = EXCLUDED.handover_power_safe,
    updated_at = EXCLUDED.updated_at;
END $$;

-- A write of a typed register row refreshes its site (tables with a site_id column).
CREATE OR REPLACE FUNCTION public.site_readiness_touch() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN PERFORM public.refresh_site_readiness(OLD.site_id);
  ELSE PERFORM public.refresh_site_readiness(NEW.site_id);
  END IF;
  RETURN NULL;
END $$;

-- A site write refreshes its site (sites keys by id, not site_id).
CREATE OR REPLACE FUNCTION public.site_readiness_site_touch() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN PERFORM public.refresh_site_readiness(OLD.id);
  ELSE PERFORM public.refresh_site_readiness(NEW.id);
  END IF;
  RETURN NULL;
END $$;

-- Only the B13 (CW PAC) approval date feeds the civil-ready-no-power headline; other tasks never touch readiness.
CREATE OR REPLACE FUNCTION public.site_readiness_b13_touch() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.task_definitions td WHERE td.id = NEW.task_def_id AND td.code = 'B13') THEN
    PERFORM public.refresh_site_readiness(NEW.site_id);
  END IF;
  RETURN NULL;
END $$;

-- The HLC wait counts from the linked Procurement pr_date when the HLC row has no request date of its own (0042 legacy).
CREATE OR REPLACE FUNCTION public.site_readiness_pr_touch() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE sid uuid;
BEGIN
  FOR sid IN SELECT h.site_id FROM public.hlc_records h WHERE h.procurement_record_id = NEW.register_record_id LOOP
    PERFORM public.refresh_site_readiness(sid);
  END LOOP;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS z_site_readiness_gecol ON public.gecol_records;
CREATE TRIGGER z_site_readiness_gecol AFTER INSERT OR UPDATE OR DELETE ON public.gecol_records FOR EACH ROW EXECUTE FUNCTION public.site_readiness_touch();
DROP TRIGGER IF EXISTS z_site_readiness_hlc ON public.hlc_records;
CREATE TRIGGER z_site_readiness_hlc AFTER INSERT OR UPDATE OR DELETE ON public.hlc_records FOR EACH ROW EXECUTE FUNCTION public.site_readiness_touch();
DROP TRIGGER IF EXISTS z_site_readiness_handover ON public.readiness_handover;
CREATE TRIGGER z_site_readiness_handover AFTER INSERT OR UPDATE OR DELETE ON public.readiness_handover FOR EACH ROW EXECUTE FUNCTION public.site_readiness_touch();
DROP TRIGGER IF EXISTS z_site_readiness_sites ON public.sites;
CREATE TRIGGER z_site_readiness_sites AFTER INSERT OR UPDATE OF scope_gecol_power, scope_hlc_fiber, is_active, overall_status ON public.sites FOR EACH ROW EXECUTE FUNCTION public.site_readiness_site_touch();
DROP TRIGGER IF EXISTS z_site_readiness_b13 ON public.task_instances;
CREATE TRIGGER z_site_readiness_b13 AFTER UPDATE OF approved_date ON public.task_instances FOR EACH ROW EXECUTE FUNCTION public.site_readiness_b13_touch();
DROP TRIGGER IF EXISTS z_site_readiness_pr ON public.procurement_records;
CREATE TRIGGER z_site_readiness_pr AFTER UPDATE OF pr_date ON public.procurement_records FOR EACH ROW EXECUTE FUNCTION public.site_readiness_pr_touch();

-- ---------------------------------------------------------------------------------------------------------------------
-- A. The GECOL ready notice (the 0174 mirror, via the 1080 link instead of a scope)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.proc_gecol_ready_notify() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE h record; actor uuid := public.app_actor();
BEGIN
  IF public.app_is_seeding() OR NEW.historical_direct_approved THEN RETURN NULL; END IF;
  IF NEW.site_id IS NULL THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM public.gecol_records t WHERE t.site_id = NEW.site_id AND t.power_on_date IS NOT NULL) THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.register_records r
                 WHERE r.register_key = 'gecol' AND r.site_id = NEW.site_id AND r.is_current AND r.state <> 'voided'
                   AND r.data ->> 'procurement_record_id' = NEW.id::text) THEN RETURN NULL; END IF;
  FOR h IN SELECT e.user_id FROM public.reg_entry_holders('gecol', NEW.region_id) e LOOP
    IF actor IS NULL OR h.user_id <> actor THEN
      PERFORM public.reg_notify(h.user_id, 'register_assigned', 'Procurement approved: GECOL power work can proceed', public.reg_label(NEW.id), NEW.id);
    END IF;
  END LOOP;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS z_proc_gecol_ready_notify ON public.register_records;
CREATE TRIGGER z_proc_gecol_ready_notify AFTER UPDATE OF state ON public.register_records FOR EACH ROW
  WHEN (OLD.state IS DISTINCT FROM NEW.state AND NEW.state = 'approved' AND NEW.register_key = 'procurement') EXECUTE FUNCTION public.proc_gecol_ready_notify();

-- ---------------------------------------------------------------------------------------------------------------------
-- B. The handover-ready notice (both utilities ready: power on and fiber in service)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.readiness_handover_ready_notify() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE h record; actor uuid := public.app_actor(); other_ready boolean;
BEGIN
  IF public.app_is_seeding() OR NEW.historical_direct_approved THEN RETURN NULL; END IF;
  IF NEW.site_id IS NULL THEN RETURN NULL; END IF;
  IF NEW.register_key = 'gecol' THEN
    IF NEW.data ->> 'power_on_date' IS NULL THEN RETURN NULL; END IF;
    SELECT EXISTS (SELECT 1 FROM public.hlc_records x WHERE x.site_id = NEW.site_id AND x.in_service_date IS NOT NULL) INTO other_ready;
  ELSIF NEW.register_key = 'hlc' THEN
    IF NEW.data ->> 'in_service_date' IS NULL THEN RETURN NULL; END IF;
    SELECT EXISTS (SELECT 1 FROM public.gecol_records x WHERE x.site_id = NEW.site_id AND x.power_on_date IS NOT NULL) INTO other_ready;
  ELSE
    RETURN NULL;
  END IF;
  IF NOT other_ready THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM public.register_records x WHERE x.register_key = 'readiness_handover' AND x.site_id = NEW.site_id AND x.is_current AND x.state <> 'voided') THEN RETURN NULL; END IF;
  FOR h IN SELECT e.user_id FROM public.reg_entry_holders('readiness_handover', NEW.region_id) e LOOP
    IF actor IS NULL OR h.user_id <> actor THEN
      PERFORM public.reg_notify(h.user_id, 'register_assigned', 'Site ready for handover: power on and fiber in service', public.reg_label(NEW.id), NEW.id);
    END IF;
  END LOOP;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS z_readiness_handover_ready_notify ON public.register_records;
CREATE TRIGGER z_readiness_handover_ready_notify AFTER UPDATE OF state ON public.register_records FOR EACH ROW
  WHEN (OLD.state IS DISTINCT FROM NEW.state AND NEW.state = 'approved' AND NEW.register_key IN ('gecol', 'hlc')) EXECUTE FUNCTION public.readiness_handover_ready_notify();

-- ---------------------------------------------------------------------------------------------------------------------
-- Ownership and grants (the 0174 / 7220 pattern: owner pmis_definer, nothing public; refresh is callable, triggers are not)
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.proc_gecol_ready_notify()', 'public.readiness_handover_ready_notify()',
    'public.refresh_site_readiness(uuid)', 'public.site_readiness_touch()', 'public.site_readiness_site_touch()',
    'public.site_readiness_b13_touch()', 'public.site_readiness_pr_touch()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  -- refresh_site_readiness(uuid) is called only by the triggers above (all owned by pmis_definer) and takes a site id from them: pmis_app gets no EXECUTE, so no session can recompute a chosen site.
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Backfill: every site gets its stored row (the triggers keep it current from here on)
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT id FROM public.sites LOOP
    PERFORM public.refresh_site_readiness(r.id);
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('readiness_notify_write_fill_applied', 'register_definitions', NULL,
        jsonb_build_object('decision', 'G10 full-automation review 2026-12-05: readiness notice beyond HLC (GECOL link, handover-ready) and readiness filled at write time'),
        'Migration 4273: GECOL ready notice, handover-ready notice and the site_readiness write-time fill.');

-- Data reset coverage (verdict 1449): the stored readiness is derived and goes with its site through the FK cascade,
-- so it needs no data_reset_plan row; pmis_reset_owner still reads it for the plan's counts.
GRANT SELECT ON public.site_readiness TO pmis_reset_owner;
