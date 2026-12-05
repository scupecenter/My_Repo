-- 0853_triage_assignee: a record that enters intake triage (0340) is offered to one person by the assignment rules (0622), as a notification only.
-- Mirror: db/sql/0853_triage_assignee.sql (kept identical to prisma/migrations/0853_triage_assignee/migration.sql).
--
--   Automation item m165 (a): when a new record of a triage-enabled register lands `pending`, the existing assignment rules (Settings > Alerts >
--   Automation, applies_to = record) pick the person among the L2 (approve) holders of the register's matrix row. The person is stored in
--   triage_assignee and notified (task_assigned). The rule never accepts, rejects, merges or defers: the decision stays with a person
--   (reg_triage_act is unchanged), and any L2 holder can still decide. No rule, or no eligible rule person: nothing is stored, nobody is notified.
--   Additive: two nullable columns on register_records and one AFTER INSERT trigger. No new permission, no new Settings tab.

SELECT set_config('app.region_ids', '*', true);

ALTER TABLE register_records
  ADD COLUMN triage_assignee uuid REFERENCES users (id),
  ADD COLUMN triage_assigned_at timestamptz;
CREATE INDEX register_records_triage_assignee_idx ON register_records (triage_assignee) WHERE triage_assignee IS NOT NULL AND triage_state IN ('pending', 'deferred');

-- After the insert (the picker reads the stored record). The write goes through pmis_definer like every register write (reg_backstop).
CREATE OR REPLACE FUNCTION reg_triage_assign() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE who uuid;
BEGIN
  IF NEW.triage_state = 'pending' THEN
    who := public.assign_rule_pick_record(NEW.id, 'approve');
    IF who IS NOT NULL THEN
      UPDATE public.register_records SET triage_assignee = who, triage_assigned_at = now() WHERE id = NEW.id;
      PERFORM public.reg_notify(who, 'task_assigned', 'A record waits for your triage', public.reg_label(NEW.id), NEW.id);
    END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER z_register_triage_assign AFTER INSERT ON register_records FOR EACH ROW EXECUTE FUNCTION reg_triage_assign();

DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION reg_triage_assign() OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION reg_triage_assign() FROM PUBLIC';
END $$;
