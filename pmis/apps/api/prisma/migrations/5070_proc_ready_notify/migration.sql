-- 5070_proc_ready_notify: F6 (deep review 2026-12-05, area 4). Notifications only; no record is ever written, no new table, no grant or permission change.
-- Mirror: db/sql/5070_proc_ready_notify.sql (kept identical to prisma/migrations/5070_proc_ready_notify/migration.sql).
--
-- F6: z_proc_hlc_ready_notify (0174) fires only for optical fiber (HLC) scope; the other 11 procurement-linked registers get no signal that their work
--   can start. This applies the same pattern to the four registers whose entry waits on an approved order and already copy from it at write time
--   (warehouse, issues, quality, dismantle): when a Procurement record is approved, the entry holders of each of those registers on the site are told,
--   but only when the site has no current record of that register yet (nothing waits). Same doors as 0174: the Matrix decides the holders, the existing
--   register_assigned kind is reused (notification preferences and policy apply as for every register notification), nothing is sent when the site is
--   unknown, the load is seeding, the approval is a historical direct approval, or the holder is the person who approved it.
-- Grid power stays PARKED per Q56 ("no Procurement scope"): no gecol notify is built here, and the 0174 HLC trigger is untouched.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION proc_ready_notify_targets() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  t record; h record; actor uuid := public.app_actor();
  titles jsonb := '{"warehouse": "Procurement approved: warehouse receipts can be entered", "issues": "Procurement approved: issues can be entered", "quality": "Procurement approved: quality inspections can be entered", "dismantle": "Procurement approved: dismantle work can be entered"}'::jsonb;
BEGIN
  IF public.app_is_seeding() OR NEW.historical_direct_approved THEN RETURN NULL; END IF;
  IF NEW.site_id IS NULL THEN RETURN NULL; END IF;
  FOR t IN SELECT v.register_key FROM (VALUES ('warehouse'), ('issues'), ('quality'), ('dismantle')) v(register_key) LOOP
    IF EXISTS (SELECT 1 FROM public.register_records x WHERE x.register_key = t.register_key AND x.site_id = NEW.site_id AND x.is_current AND x.state <> 'voided') THEN CONTINUE; END IF;
    FOR h IN SELECT e.user_id FROM public.reg_entry_holders(t.register_key, NEW.region_id) e LOOP
      IF actor IS NULL OR h.user_id <> actor THEN
        PERFORM public.reg_notify(h.user_id, 'register_assigned', titles ->> t.register_key, public.reg_label(NEW.id), NEW.id);
      END IF;
    END LOOP;
  END LOOP;
  RETURN NULL;
END $$;

DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION proc_ready_notify_targets() OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION proc_ready_notify_targets() FROM PUBLIC';
END $$;

DROP TRIGGER IF EXISTS z_proc_ready_notify ON register_records;
CREATE TRIGGER z_proc_ready_notify AFTER UPDATE OF state ON register_records FOR EACH ROW
  WHEN (OLD.state IS DISTINCT FROM NEW.state AND NEW.state = 'approved' AND NEW.register_key = 'procurement') EXECUTE FUNCTION proc_ready_notify_targets();

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('proc_ready_notify_applied', 'register_definitions', NULL,
        jsonb_build_object('decision', 'F6 (deep review 2026-12-05): an approved Procurement record tells the warehouse, issues, quality and dismantle entry holders their work can start, when the site has no current record of that register yet (0174 pattern; grid power parked per Q56)'),
        'Migration 5070: ready-notify for the non-optical-fiber procurement-linked registers.');
