-- 202701021900_reset_outbox_journal
-- Mirror: db/sql/202701021900_reset_outbox_journal.sql (byte-identical).
-- The contract of the reset is docs/ops/data-reset.md.
--
-- WHY. automation_event_outbox is classified log (KEEP journal, 4297): the
-- reset never deletes its rows. But the deletes themselves fire the event
-- emitters, which enqueue one outbox row per system event the reset causes
-- (16 rows in the failing main run of 2027-01-02). The KEEP check compared
-- the global row count and rolled the whole reset back, the same defect
-- 202701021130 fixed for security_log. The outbox has uuid ids, so there is
-- no max-id mark: the ids present before the deletes are snapshotted, every
-- one of them must still exist afterwards (no kept row lost), and the rows
-- the system itself enqueued meanwhile are counted as outbox_system_rows in
-- the reset audit row. Nothing is exempted blindly and no grant changes:
-- the reset role already holds SELECT on the outbox (4297).
--
-- data_reset_core is an accumulating function, so the stored text is patched
-- in place, idempotently, and every anchor raises when it is gone.

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE def text; a text;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('reset_outbox_journal_20270102' IN def) > 0 THEN RETURN; END IF;

  a := 's_before bigint; s_after bigint; s_mark bigint; n_sec_side bigint := 0;';
  IF position(a IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the security-count declaration anchor was not found'; END IF;
  def := replace(def, a, a || ' n_outbox_side bigint := 0;');

  a := 'SELECT coalesce(max(id), 0) INTO s_mark FROM public.security_log; -- reset_site_gate_order_20270102';
  IF position(a IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the security-mark anchor was not found'; END IF;
  def := replace(def, a, a
    || E'\n  -- The outbox journal before the deletes: uuid ids, so the kept rows are snapshotted by id (reset_outbox_journal_20270102).'
    || E'\n  DROP TABLE IF EXISTS pg_temp.reset_outbox_ids;'
    || E'\n  CREATE TEMP TABLE reset_outbox_ids ON COMMIT DROP AS SELECT id FROM public.automation_event_outbox;');

  a := 'exempt := exempt || ARRAY[''security_log''];';
  IF position(a IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the security exempt anchor was not found'; END IF;
  def := replace(def, a, 'exempt := exempt || ARRAY[''security_log'', ''automation_event_outbox''];');

  a := 'IF total <> (SELECT rows_before FROM pg_temp.reset_plan WHERE tbl = ''security_log'') THEN'
    || E'\n    RAISE EXCEPTION ''reset-project-data: a kept security log row was lost, nothing was reset'';'
    || E'\n  END IF;';
  IF position(a IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the security kept-row anchor was not found'; END IF;
  def := replace(def, a, a
    || E'\n  -- The outbox is exempt from the global count above and checked by id instead: no kept row lost, growth only by the events the deletes enqueue.'
    || E'\n  IF EXISTS (SELECT 1 FROM pg_temp.reset_outbox_ids k WHERE NOT EXISTS (SELECT 1 FROM public.automation_event_outbox o WHERE o.id = k.id)) THEN'
    || E'\n    RAISE EXCEPTION ''reset-project-data: a kept automation outbox row was lost, nothing was reset'';'
    || E'\n  END IF;'
    || E'\n  SELECT count(*) INTO n_outbox_side FROM public.automation_event_outbox o'
    || E'\n  WHERE NOT EXISTS (SELECT 1 FROM pg_temp.reset_outbox_ids k WHERE k.id = o.id);');

  a := '''system_rows'', n_side, ''security_system_rows'', n_sec_side,';
  IF position(a IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the system-rows anchor was not found'; END IF;
  def := replace(def, a, a || ' ''outbox_system_rows'', n_outbox_side,');

  EXECUTE def;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('data_reset_outbox_journal_applied', 'workflow', NULL,
        jsonb_build_object('automation_event_outbox', 'counted by id snapshot: no kept row lost, events the deletes enqueue counted as outbox_system_rows'),
        'Data reset: the automation outbox journal no longer rolls the reset back when the deletes enqueue system events (migration 202701021900).');
