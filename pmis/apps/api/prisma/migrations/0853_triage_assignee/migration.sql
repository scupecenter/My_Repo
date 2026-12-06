-- 0853_triage_assignee: a record that enters intake triage (0340) is offered to one person by the assignment rules (0622), as a notification only.
-- Mirror: db/sql/0853_triage_assignee.sql (kept identical to prisma/migrations/0853_triage_assignee/migration.sql).
--
--   Automation item m165 (a): when a new record of a triage-enabled register lands `pending`, the existing assignment rules (Settings > Alerts >
--   Automation, applies_to = record) pick the person among the L2 (approve) holders of the register's matrix row. The person is stored in
--   triage_assignee and notified (task_assigned). The rule never accepts, rejects, merges or defers: the decision stays with a person
--   (reg_triage_act is unchanged), and any L2 holder can still decide. No rule, or no eligible rule person: nothing is stored, nobody is notified.
--   Additive: two nullable columns on register_records and one helper function. No new permission, no new Settings tab.
--   No new row trigger on register_records (the save trigger budget, docs/ops/trigger-budget.json, stays as it is): the helper runs from the existing
--   AFTER INSERT trigger doc_record_opened (0056), which this migration re-creates with one more call at its end.

SELECT set_config('app.region_ids', '*', true);

ALTER TABLE register_records
  ADD COLUMN triage_assignee uuid REFERENCES users (id),
  ADD COLUMN triage_assigned_at timestamptz;
CREATE INDEX register_records_triage_assignee_idx ON register_records (triage_assignee) WHERE triage_assignee IS NOT NULL AND triage_state IN ('pending', 'deferred');

-- After the insert (the picker reads the stored record). The write goes through pmis_definer like every register write (reg_backstop).
-- A helper, not a trigger: doc_record_opened (AFTER INSERT, 0056) calls it, so register_records gets no extra row trigger.
CREATE OR REPLACE FUNCTION reg_triage_assign_row(p_id uuid, p_triage_state text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE who uuid;
BEGIN
  IF p_triage_state = 'pending' THEN
    who := public.assign_rule_pick_record(p_id, 'approve');
    IF who IS NOT NULL THEN
      UPDATE public.register_records SET triage_assignee = who, triage_assigned_at = now() WHERE id = p_id;
      PERFORM public.reg_notify(who, 'task_assigned', 'A record waits for your triage', public.reg_label(p_id), p_id);
    END IF;
  END IF;
END $$;

-- doc_record_opened (0056) unchanged except for the last call before RETURN NULL.
CREATE OR REPLACE FUNCTION doc_record_opened() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE inherit boolean := coalesce((public.calc_setting('documents.new_version_inherit', 'false'::jsonb) #>> '{}')::boolean, false); ids uuid[];
BEGIN
  IF NEW.version_no > 1 THEN
    IF inherit THEN
      WITH u AS (UPDATE public.document_slots SET inherited_at = now(), updated_at = now() WHERE register_entity_id = NEW.entity_id AND status = 'approved' RETURNING id)
      SELECT array_agg(u.id ORDER BY u.id) INTO ids FROM u;
      IF ids IS NOT NULL THEN
        PERFORM public.p6_audit('document_slot_approval_inherited', 'register_record', NEW.id::text, NULL,
          jsonb_build_object('slot_ids', to_jsonb(ids), 'version_no', NEW.version_no, 'policy', 'documents.new_version_inherit'),
          'The unchanged documents keep their approval in the new version (setting documents.new_version_inherit).', NEW.site_id, NEW.region_id);
      END IF;
    ELSE
      UPDATE public.document_slots SET status = 'uploaded', updated_at = now() WHERE register_entity_id = NEW.entity_id AND status = 'approved';
    END IF;
  END IF;
  PERFORM public.doc_sync_record_slots_core(NEW.entity_id);
  PERFORM public.reg_triage_assign_row(NEW.id, NEW.triage_state);
  RETURN NULL;
END $$;

DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION reg_triage_assign_row(uuid,text) OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION reg_triage_assign_row(uuid,text) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION reg_triage_assign_row(uuid,text) TO pmis_definer';
END $$;
