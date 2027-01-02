-- 202701021100_queue_unification_d10_d22 (queues15 D10/D22): migrate the last
-- two trigger-written parallel queues into the one automation_event_outbox
-- and replace each table with an updatable view (INSTEAD OF trigger), the
-- 12734 pattern. Mirror: db/sql/202701021100_queue_unification_d10_d22.sql
-- (byte-identical). Timestamp phase (ARC-05): runs after every legacy
-- migration, so 9572/9902 (integration_outbox), 99988 (zoom_sync_queue),
-- 12734/4297/4298 (the one outbox, channel, seq, subject_key), 99994
-- (dead_at/replays) and 202612311100 (consumer) all exist; the merge order
-- after LINK-09 (#4635, event registry) and LINK-14 (#4640) is also safe:
-- the zoom (source,event) pairs are registered below before any converted
-- row is inserted, guarded so this migration also applies before LINK-09.
--
-- D10 integration_outbox -> automation_event_outbox
--   channel='integration', source='integration' (consumer='integration' by
--   the int03 writer trigger, so automation_outbox_drain never consumes
--   these rows), event='integration.deleted' for op='delete', else
--   'integration.changed' (the registered LINK-09 pairs); the exact op is
--   kept in subject. Field map: id(bigint) -> subject.legacy_id, allocated
--   from integration_outbox_legacy_id_seq seeded at the converted max, so
--   claim order, delta-feed cursors and integration_deliveries.outbox_id
--   keep their meaning; register_key/record_id/op/payload/batch_id/
--   dedupe_key/last_attempt_at -> subject (payload nested exact);
--   occurred_at -> created_at, next_attempt_at -> available_at,
--   attempts/last_error/processed_at/dead_at -> same-name columns;
--   status: pending (not processed, not dead) / done / dead. The survivor
--   dedupe_key is 'integration_outbox:<legacy_id>' (globally unique);
--   pending-only dedup of the original dedupe_key (9902: a processed or
--   dead effect may be enqueued again) is enforced by the partial unique
--   index on subject->>'dedupe_key' for status='pending', and the enqueue
--   door returns the existing pending row. subject_key is namespaced
--   'integration:...' so a pending fanout row can never block the
--   automation drain's per-subject ordering (its earlier-pending check is
--   not consumer-filtered).
--   Doors rewritten on the survivor: integration_outbox_enqueue, _claim
--   (attempt counted, 2-minute lease, SKIP LOCKED), _done (ack, idempotent),
--   _fail (settings backoff, dead-letter at cap), admin_integration_outbox_
--   requeue (reason, audited), _purge (retention, done rows only).
--   integration_outbox_since and integration_deadletter_json read the view
--   unchanged; the register/link triggers keep calling the enqueue door in
--   the writing transaction, so atomicity is unchanged (same transaction,
--   one insert; switch off still returns before any write). Direct
--   inserters (9574 link track legacy body, 99986 teams, 999686 share
--   links) land through the view trigger.
--
-- D22 zoom_sync_queue -> automation_event_outbox
--   channel='integration', source='zoom', consumer='zoom_sync' explicit
--   (the int03 trigger only derives when consumer is null/'automation', so
--   the drain never steals zoom work and outbox_consumer_alerts sees the
--   registered zoom_sync job), event='zoom.create_meeting' /
--   'zoom.decision_link'. Field map: id(uuid) -> id exact; kind/payload/
--   dedup_key/note/claimed_at/next_attempt_at -> subject (payload exact,
--   next_attempt_at exact incl. NULL); connect_meeting_id and decision_id
--   -> new same-name columns on the survivor, connect_meeting_id with the
--   original FK ON UPDATE CASCADE ON DELETE CASCADE, so deleting a Connect
--   meeting still cascades its queued rows in the same transaction;
--   created_at/attempts/processed_at -> same-name columns,
--   available_at = coalesce(next_attempt_at, created_at),
--   locked_until = claimed_at + 15 minutes; status queued->pending,
--   processing->processing, processed->done, failed->dead (dead_at set).
--   Survivor dedupe_key is 'zoom:<dedup_key>' (hashed tail past 235 chars);
--   its global uniqueness is the original dedup_key uniqueness.
--   Doors rewritten: zoom_sync_enqueue (new internal door; a duplicate
--   resurrects only a failed/dead row to queued with attempts reset, the
--   exact ON CONFLICT ... WHERE status='failed' semantics of the three
--   producer triggers, which now call it in the meeting/decision/settings
--   transaction), zoom_queue_claim (SKIP LOCKED, 15-minute reclaim),
--   zoom_queue_mark (ack processed; retry 30s*2^attempts up to 5, then
--   terminal failed with note kept). zoom_meetings_json reads the view
--   unchanged.
--
-- Known classification delta (for the reviewer): zoom rows now share the
-- survivor's data-reset LOG class and retention policy instead of the old
-- zoom KEEP class; meetings/decisions/links stay KEEP, and a pending zoom
-- row wiped by a factory reset is re-enqueued by zoom_enqueue_existing on
-- the next enabled settings save. No other semantics change.
-- Additive and safe to repeat: conversion is guarded on relkind='r'.
SELECT set_config('app.region_ids', '*', true);

-- LINK-09 registry pairs for zoom, before any converted row lands (the
-- unknown-pair trigger only logs, but registered is the contract). Guarded:
-- the registry table exists only after #4635 merges.
DO $$ BEGIN
  IF to_regclass('public.automation_event_registry') IS NOT NULL THEN
    INSERT INTO public.automation_event_registry(source, event, label_en, label_ar, subject_fields) VALUES
      ('zoom', 'zoom.create_meeting', 'zoom create meeting', 'Zoom — إنشاء اجتماع',
       '["connect_meeting_id", "decision_id", "kind"]'::jsonb),
      ('zoom', 'zoom.decision_link', 'zoom decision link', 'Zoom — ربط قرار',
       '["connect_meeting_id", "decision_id", "kind"]'::jsonb)
    ON CONFLICT (source, event) DO NOTHING;
  END IF;
END $$;

-- Survivor columns for D22: the FK cascade is preserved exactly, not
-- emulated. decision_id had no FK in 99988 and still has none.
ALTER TABLE public.automation_event_outbox
  ADD COLUMN IF NOT EXISTS connect_meeting_id uuid
    REFERENCES public.connect_meetings(id) ON UPDATE CASCADE ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS decision_id uuid;
CREATE INDEX IF NOT EXISTS automation_event_outbox_connect_meeting_idx
  ON public.automation_event_outbox (connect_meeting_id)
  WHERE connect_meeting_id IS NOT NULL;

-- D10 legacy bigint identity: one sequence for enqueue door and view
-- trigger, seeded from the converted rows below.
CREATE SEQUENCE IF NOT EXISTS public.integration_outbox_legacy_id_seq;

-- D10 pending-only dedup (9902) on the survivor.
CREATE UNIQUE INDEX IF NOT EXISTS automation_event_outbox_integration_pending_dedupe
  ON public.automation_event_outbox ((subject ->> 'dedupe_key'))
  WHERE channel = 'integration' AND source = 'integration'
    AND status = 'pending' AND subject ->> 'dedupe_key' IS NOT NULL;
CREATE INDEX IF NOT EXISTS automation_event_outbox_integration_legacy_idx
  ON public.automation_event_outbox (((subject ->> 'legacy_id')::bigint))
  WHERE channel = 'integration' AND source = 'integration'
    AND subject ? 'legacy_id';

-- ---------------------------------------------------------------------------
-- D10 view trigger: direct inserts/updates/deletes on the legacy name land
-- on the survivor. A duplicate pending dedupe_key is skipped (the mail/
-- notice view precedent); the enqueue door is the returning-existing path.
CREATE OR REPLACE FUNCTION public.integration_outbox_io() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE subj jsonb; v_id bigint;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.register_key IS NULL THEN
      RAISE EXCEPTION 'null value in column "register_key" of relation "integration_outbox" violates not-null constraint'
        USING ERRCODE = 'not_null_violation';
    END IF;
    IF coalesce(NEW.op, '') NOT IN ('upsert', 'delete', 'link_changed') THEN
      RAISE EXCEPTION 'new row for relation "integration_outbox" violates check constraint "integration_outbox_op_check"'
        USING ERRCODE = 'check_violation';
    END IF;
    v_id := coalesce(NEW.id, nextval('public.integration_outbox_legacy_id_seq'));
    subj := jsonb_build_object(
      'legacy_id', v_id, 'register_key', NEW.register_key,
      'record_id', NEW.record_id, 'op', NEW.op,
      'payload', coalesce(NEW.payload, '{}'::jsonb),
      'batch_id', NEW.batch_id, 'dedupe_key', NEW.dedupe_key,
      'last_attempt_at', NEW.last_attempt_at);
    INSERT INTO public.automation_event_outbox
      (dedupe_key, source, event, subject, subject_key, status, attempts,
       available_at, last_error, channel, consumer, created_at, updated_at,
       processed_at, dead_at, outcome)
    VALUES ('integration_outbox:' || v_id::text, 'integration',
      CASE WHEN NEW.op = 'delete' THEN 'integration.deleted' ELSE 'integration.changed' END,
      subj,
      left('integration:' || coalesce(NEW.record_id::text, NEW.dedupe_key, v_id::text), 240),
      CASE WHEN NEW.dead_at IS NOT NULL THEN 'dead'
           WHEN NEW.processed_at IS NOT NULL THEN 'done' ELSE 'pending' END,
      coalesce(NEW.attempts, 0), coalesce(NEW.next_attempt_at, now()),
      NEW.last_error, 'integration', 'integration',
      coalesce(NEW.occurred_at, now()), now(), NEW.processed_at, NEW.dead_at,
      CASE WHEN NEW.dead_at IS NOT NULL THEN 'dead'
           WHEN NEW.processed_at IS NOT NULL THEN 'done' END)
    ON CONFLICT DO NOTHING
    RETURNING (subject ->> 'legacy_id')::bigint INTO NEW.id;
    IF NEW.id IS NULL THEN RETURN NULL; END IF;
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    UPDATE public.automation_event_outbox SET
      subject = subject || jsonb_build_object(
        'register_key', NEW.register_key, 'record_id', NEW.record_id,
        'op', NEW.op, 'payload', coalesce(NEW.payload, '{}'::jsonb),
        'batch_id', NEW.batch_id, 'dedupe_key', NEW.dedupe_key,
        'last_attempt_at', NEW.last_attempt_at),
      event = CASE WHEN NEW.op = 'delete' THEN 'integration.deleted' ELSE 'integration.changed' END,
      status = CASE WHEN NEW.dead_at IS NOT NULL THEN 'dead'
                    WHEN NEW.processed_at IS NOT NULL THEN 'done' ELSE 'pending' END,
      attempts = coalesce(NEW.attempts, 0),
      available_at = coalesce(NEW.next_attempt_at, available_at),
      last_error = NEW.last_error,
      processed_at = NEW.processed_at, dead_at = NEW.dead_at,
      outcome = CASE WHEN NEW.dead_at IS NOT NULL THEN 'dead'
                     WHEN NEW.processed_at IS NOT NULL THEN 'done' END,
      updated_at = now()
     WHERE channel = 'integration' AND source = 'integration'
       AND (subject ->> 'legacy_id')::bigint = OLD.id;
    RETURN NEW;
  ELSE
    DELETE FROM public.automation_event_outbox
     WHERE channel = 'integration' AND source = 'integration'
       AND (subject ->> 'legacy_id')::bigint = OLD.id;
    RETURN OLD;
  END IF;
END $$;

-- D22 view trigger.
CREATE OR REPLACE FUNCTION public.zoom_sync_queue_io() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE subj jsonb; dk text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF coalesce(NEW.kind, '') NOT IN ('create_meeting', 'decision_link') THEN
      RAISE EXCEPTION 'new row for relation "zoom_sync_queue" violates check constraint "zoom_sync_queue_kind_check"'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.dedup_key IS NULL OR char_length(btrim(NEW.dedup_key)) NOT BETWEEN 1 AND 512 THEN
      RAISE EXCEPTION 'new row for relation "zoom_sync_queue" violates check constraint "zoom_sync_queue_dedup_key_check"'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.payload IS NOT NULL AND jsonb_typeof(NEW.payload) <> 'object' THEN
      RAISE EXCEPTION 'new row for relation "zoom_sync_queue" violates check constraint "zoom_sync_queue_payload_check"'
        USING ERRCODE = 'check_violation';
    END IF;
    dk := CASE WHEN char_length(NEW.dedup_key) <= 235 THEN 'zoom:' || NEW.dedup_key
               ELSE 'zoom:' || left(NEW.dedup_key, 180) || ':' || md5(NEW.dedup_key) END;
    subj := jsonb_build_object(
      'kind', NEW.kind, 'connect_meeting_id', NEW.connect_meeting_id,
      'decision_id', NEW.decision_id,
      'payload', coalesce(NEW.payload, '{}'::jsonb),
      'dedup_key', NEW.dedup_key, 'note', NEW.note,
      'claimed_at', NEW.claimed_at, 'next_attempt_at', NEW.next_attempt_at);
    INSERT INTO public.automation_event_outbox
      (id, dedupe_key, source, event, subject, subject_key, status, attempts,
       available_at, locked_until, channel, consumer, connect_meeting_id,
       decision_id, created_at, updated_at, processed_at, dead_at, outcome)
    VALUES (coalesce(NEW.id, gen_random_uuid()), dk, 'zoom',
      'zoom.' || NEW.kind, subj,
      left('zoom:' || coalesce(NEW.connect_meeting_id::text,
        NEW.decision_id::text, NEW.dedup_key), 240),
      CASE coalesce(NEW.status, 'queued') WHEN 'processing' THEN 'processing'
           WHEN 'processed' THEN 'done' WHEN 'failed' THEN 'dead'
           ELSE 'pending' END,
      coalesce(NEW.attempts, 0),
      coalesce(NEW.next_attempt_at, NEW.created_at, now()),
      CASE WHEN NEW.claimed_at IS NULL THEN NULL
           ELSE NEW.claimed_at + interval '15 minutes' END,
      'integration', 'zoom_sync', NEW.connect_meeting_id, NEW.decision_id,
      coalesce(NEW.created_at, now()), now(), NEW.processed_at,
      CASE WHEN coalesce(NEW.status, 'queued') = 'failed'
           THEN coalesce(NEW.processed_at, now()) END,
      CASE coalesce(NEW.status, 'queued') WHEN 'processed' THEN 'done'
           WHEN 'failed' THEN 'dead' END)
    ON CONFLICT (dedupe_key) DO NOTHING
    RETURNING automation_event_outbox.id INTO NEW.id;
    IF NEW.id IS NULL THEN RETURN NULL; END IF;
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    UPDATE public.automation_event_outbox SET
      subject = subject || jsonb_build_object(
        'kind', NEW.kind, 'connect_meeting_id', NEW.connect_meeting_id,
        'decision_id', NEW.decision_id,
        'payload', coalesce(NEW.payload, '{}'::jsonb),
        'dedup_key', NEW.dedup_key, 'note', NEW.note,
        'claimed_at', NEW.claimed_at, 'next_attempt_at', NEW.next_attempt_at),
      event = 'zoom.' || NEW.kind,
      status = CASE NEW.status WHEN 'processing' THEN 'processing'
                    WHEN 'processed' THEN 'done' WHEN 'failed' THEN 'dead'
                    ELSE 'pending' END,
      attempts = coalesce(NEW.attempts, 0),
      available_at = coalesce(NEW.next_attempt_at, created_at),
      locked_until = CASE WHEN NEW.claimed_at IS NULL THEN NULL
                          ELSE NEW.claimed_at + interval '15 minutes' END,
      connect_meeting_id = NEW.connect_meeting_id,
      decision_id = NEW.decision_id,
      processed_at = NEW.processed_at,
      dead_at = CASE WHEN NEW.status = 'failed'
                     THEN coalesce(NEW.processed_at, now()) END,
      outcome = CASE NEW.status WHEN 'processed' THEN 'done'
                     WHEN 'failed' THEN 'dead' END,
      updated_at = now()
     WHERE automation_event_outbox.id = OLD.id
       AND channel = 'integration' AND source = 'zoom';
    RETURN NEW;
  ELSE
    DELETE FROM public.automation_event_outbox
     WHERE automation_event_outbox.id = OLD.id
       AND channel = 'integration' AND source = 'zoom';
    RETURN OLD;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- D10 conversion: every row, exact fields, then the table becomes the view.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname = 'public' AND c.relname = 'integration_outbox'
                AND c.relkind = 'r') THEN
    INSERT INTO public.automation_event_outbox
      (dedupe_key, source, event, subject, subject_key, status, attempts,
       available_at, last_error, channel, consumer, created_at, updated_at,
       processed_at, dead_at, outcome)
    SELECT 'integration_outbox:' || o.id::text, 'integration',
      CASE WHEN o.op = 'delete' THEN 'integration.deleted' ELSE 'integration.changed' END,
      jsonb_build_object('legacy_id', o.id, 'register_key', o.register_key,
        'record_id', o.record_id, 'op', o.op, 'payload', o.payload,
        'batch_id', o.batch_id, 'dedupe_key', o.dedupe_key,
        'last_attempt_at', o.last_attempt_at),
      left('integration:' || coalesce(o.record_id::text, o.dedupe_key, o.id::text), 240),
      CASE WHEN o.dead_at IS NOT NULL THEN 'dead'
           WHEN o.processed_at IS NOT NULL THEN 'done' ELSE 'pending' END,
      o.attempts, o.next_attempt_at, o.last_error,
      'integration', 'integration', o.occurred_at,
      coalesce(o.last_attempt_at, o.processed_at, o.dead_at, o.occurred_at),
      o.processed_at, o.dead_at,
      CASE WHEN o.dead_at IS NOT NULL THEN 'dead'
           WHEN o.processed_at IS NOT NULL THEN 'done' END
      FROM public.integration_outbox o
    ON CONFLICT (dedupe_key) DO NOTHING;
    PERFORM setval('public.integration_outbox_legacy_id_seq',
      coalesce((SELECT max(id) FROM public.integration_outbox), 1),
      EXISTS (SELECT 1 FROM public.integration_outbox));
    DROP TABLE public.integration_outbox CASCADE;
  END IF;
END $$;

CREATE OR REPLACE VIEW public.integration_outbox AS
SELECT (o.subject ->> 'legacy_id')::bigint AS id,
  o.subject ->> 'register_key' AS register_key,
  nullif(o.subject ->> 'record_id', '')::uuid AS record_id,
  o.subject ->> 'op' AS op,
  coalesce(o.subject -> 'payload', '{}'::jsonb) AS payload,
  nullif(o.subject ->> 'batch_id', '')::uuid AS batch_id,
  o.created_at AS occurred_at,
  o.processed_at AS processed_at,
  o.subject ->> 'dedupe_key' AS dedupe_key,
  o.attempts AS attempts,
  o.last_error AS last_error,
  nullif(o.subject ->> 'last_attempt_at', '')::timestamptz AS last_attempt_at,
  o.available_at AS next_attempt_at,
  o.dead_at AS dead_at
FROM public.automation_event_outbox o
WHERE o.channel = 'integration' AND o.source = 'integration'
  AND o.subject ? 'legacy_id';

-- ---------------------------------------------------------------------------
-- D22 conversion: ids, dedup keys, FK targets and retry state exact.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname = 'public' AND c.relname = 'zoom_sync_queue'
                AND c.relkind = 'r') THEN
    INSERT INTO public.automation_event_outbox
      (id, dedupe_key, source, event, subject, subject_key, status, attempts,
       available_at, locked_until, channel, consumer, connect_meeting_id,
       decision_id, created_at, updated_at, processed_at, dead_at, outcome)
    SELECT q.id,
      CASE WHEN char_length(q.dedup_key) <= 235 THEN 'zoom:' || q.dedup_key
           ELSE 'zoom:' || left(q.dedup_key, 180) || ':' || md5(q.dedup_key) END,
      'zoom', 'zoom.' || q.kind,
      jsonb_build_object('kind', q.kind,
        'connect_meeting_id', q.connect_meeting_id,
        'decision_id', q.decision_id, 'payload', q.payload,
        'dedup_key', q.dedup_key, 'note', q.note,
        'claimed_at', q.claimed_at, 'next_attempt_at', q.next_attempt_at),
      left('zoom:' || coalesce(q.connect_meeting_id::text,
        q.decision_id::text, q.dedup_key), 240),
      CASE q.status WHEN 'processing' THEN 'processing'
           WHEN 'processed' THEN 'done' WHEN 'failed' THEN 'dead'
           ELSE 'pending' END,
      q.attempts, coalesce(q.next_attempt_at, q.created_at),
      CASE WHEN q.claimed_at IS NULL THEN NULL
           ELSE q.claimed_at + interval '15 minutes' END,
      'integration', 'zoom_sync', q.connect_meeting_id, q.decision_id,
      q.created_at, coalesce(q.claimed_at, q.processed_at, q.created_at),
      q.processed_at,
      CASE WHEN q.status = 'failed' THEN coalesce(q.processed_at, now()) END,
      CASE q.status WHEN 'processed' THEN 'done' WHEN 'failed' THEN 'dead' END
      FROM public.zoom_sync_queue q
    ON CONFLICT (dedupe_key) DO NOTHING;
    DROP TABLE public.zoom_sync_queue CASCADE;
  END IF;
END $$;

CREATE OR REPLACE VIEW public.zoom_sync_queue AS
SELECT o.id AS id,
  o.subject ->> 'kind' AS kind,
  o.connect_meeting_id AS connect_meeting_id,
  o.decision_id AS decision_id,
  coalesce(o.subject -> 'payload', '{}'::jsonb) AS payload,
  CASE o.status WHEN 'processing' THEN 'processing'
       WHEN 'done' THEN 'processed' WHEN 'dead' THEN 'failed'
       ELSE 'queued' END AS status,
  o.subject ->> 'dedup_key' AS dedup_key,
  o.subject ->> 'note' AS note,
  o.created_at AS created_at,
  nullif(o.subject ->> 'claimed_at', '')::timestamptz AS claimed_at,
  o.attempts AS attempts,
  nullif(o.subject ->> 'next_attempt_at', '')::timestamptz AS next_attempt_at,
  o.processed_at AS processed_at
FROM public.automation_event_outbox o
WHERE o.channel = 'integration' AND o.source = 'zoom';

-- INSTEAD OF triggers, created dynamically exactly like the 12734 notice
-- views; grants: definer doors write, reset owner keeps its old rights,
-- the app role holds nothing (app_grants re-revokes after blanket grants).
DO $$ DECLARE t text; fn text; r text; BEGIN
  FOREACH t IN ARRAY ARRAY['integration_outbox', 'zoom_sync_queue'] LOOP
    fn := t || '_io';
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', fn, t);
    EXECUTE format('CREATE TRIGGER %I INSTEAD OF INSERT OR UPDATE OR DELETE '
      'ON public.%I FOR EACH ROW EXECUTE FUNCTION public.%I()', fn, t, fn);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    FOREACH r IN ARRAY ARRAY['sham_definer', 'pmis_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO %I', t, r);
      END IF;
    END LOOP;
    FOREACH r IN ARRAY ARRAY['sham_reset_owner', 'pmis_reset_owner'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT SELECT, UPDATE%s ON public.%I TO %I',
          CASE WHEN t = 'integration_outbox' THEN ', DELETE' ELSE '' END, t, r);
      END IF;
    END LOOP;
    FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON public.%I FROM %I', t, r);
      END IF;
    END LOOP;
  END LOOP;
  FOREACH r IN ARRAY ARRAY['sham_definer', 'pmis_definer'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT USAGE, SELECT, UPDATE ON SEQUENCE '
        'public.integration_outbox_legacy_id_seq TO %I', r);
    END IF;
  END LOOP;
  REVOKE ALL ON SEQUENCE public.integration_outbox_legacy_id_seq FROM PUBLIC;
END $$;

-- ---------------------------------------------------------------------------
-- D10 doors on the survivor (signatures and gates unchanged from 9572/9902).
CREATE OR REPLACE FUNCTION public.integration_outbox_enqueue(p_register_key text, p_record_id uuid, p_op text,
  p_payload jsonb, p_dedupe_key text) RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_id bigint; subj jsonb;
BEGIN
  IF p_op NOT IN ('upsert', 'delete', 'link_changed') THEN
    RAISE EXCEPTION 'integration outbox: not an op' USING ERRCODE = 'check_violation';
  END IF;
  IF p_dedupe_key IS NULL OR btrim(p_dedupe_key) = '' THEN
    RAISE EXCEPTION 'integration outbox: a dedupe_key is required' USING ERRCODE = 'check_violation';
  END IF;
  IF p_register_key IS NULL THEN
    RAISE EXCEPTION 'null value in column "register_key" of relation "integration_outbox" violates not-null constraint'
      USING ERRCODE = 'not_null_violation';
  END IF;
  -- One pending row per effect: a repeat returns the existing row and
  -- writes nothing; processed/dead history never suppresses a new enqueue.
  SELECT (o.subject ->> 'legacy_id')::bigint INTO v_id
    FROM public.automation_event_outbox o
   WHERE o.channel = 'integration' AND o.source = 'integration'
     AND o.status = 'pending' AND o.subject ->> 'dedupe_key' = p_dedupe_key;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  v_id := nextval('public.integration_outbox_legacy_id_seq');
  subj := jsonb_build_object('legacy_id', v_id, 'register_key', p_register_key,
    'record_id', p_record_id, 'op', p_op,
    'payload', coalesce(p_payload, '{}'::jsonb), 'batch_id', NULL,
    'dedupe_key', p_dedupe_key, 'last_attempt_at', NULL);
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, status, channel, consumer)
  VALUES ('integration_outbox:' || v_id::text, 'integration',
    CASE WHEN p_op = 'delete' THEN 'integration.deleted' ELSE 'integration.changed' END,
    subj,
    left('integration:' || coalesce(p_record_id::text, p_dedupe_key), 240),
    'pending', 'integration', 'integration')
  ON CONFLICT ((subject ->> 'dedupe_key'))
    WHERE channel = 'integration' AND source = 'integration'
      AND status = 'pending' AND subject ->> 'dedupe_key' IS NOT NULL
  DO NOTHING
  RETURNING (subject ->> 'legacy_id')::bigint INTO v_id;
  IF v_id IS NULL THEN
    SELECT (o.subject ->> 'legacy_id')::bigint INTO v_id
      FROM public.automation_event_outbox o
     WHERE o.channel = 'integration' AND o.source = 'integration'
       AND o.status = 'pending' AND o.subject ->> 'dedupe_key' = p_dedupe_key;
  END IF;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.integration_outbox_claim(p_limit integer)
RETURNS TABLE (id bigint, register_key text, record_id uuid, op text, payload jsonb, occurred_at timestamptz,
  dedupe_key text, attempts integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'integration_fanout' THEN
    RAISE EXCEPTION 'permission denied: integration_outbox_claim runs only as the signed integration_fanout job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
  WITH due AS (
    SELECT o.id FROM public.automation_event_outbox o
     WHERE o.channel = 'integration' AND o.source = 'integration'
       AND o.subject ? 'legacy_id'
       AND o.status = 'pending' AND o.available_at <= now()
     ORDER BY (o.subject ->> 'legacy_id')::bigint
     LIMIT least(greatest(coalesce(p_limit, 50), 1), 500)
     FOR UPDATE SKIP LOCKED)
  UPDATE public.automation_event_outbox o
     SET attempts = o.attempts + 1,
         subject = o.subject || jsonb_build_object('last_attempt_at', now()),
         available_at = now() + interval '2 minutes', updated_at = now()
    FROM due WHERE o.id = due.id
  RETURNING (o.subject ->> 'legacy_id')::bigint,
    o.subject ->> 'register_key',
    nullif(o.subject ->> 'record_id', '')::uuid,
    o.subject ->> 'op',
    coalesce(o.subject -> 'payload', '{}'::jsonb),
    o.created_at, o.subject ->> 'dedupe_key', o.attempts;
END $$;

CREATE OR REPLACE FUNCTION public.integration_outbox_done(p_ids bigint[]) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'integration_fanout' THEN
    RAISE EXCEPTION 'permission denied: integration_outbox_done runs only as the signed integration_fanout job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  WITH u AS (UPDATE public.automation_event_outbox
              SET status = 'done', processed_at = now(), last_error = NULL,
                  outcome = 'done', updated_at = now()
              WHERE channel = 'integration' AND source = 'integration'
                AND (subject ->> 'legacy_id')::bigint = ANY (p_ids)
                AND status = 'pending' RETURNING 1)
  SELECT count(*)::int INTO n FROM u;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.integration_outbox_fail(p_id bigint, p_error text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o public.automation_event_outbox%ROWTYPE; cfg jsonb; maxa int; base int; delay int;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'integration_fanout' THEN
    RAISE EXCEPTION 'permission denied: integration_outbox_fail runs only as the signed integration_fanout job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO o FROM public.automation_event_outbox
   WHERE channel = 'integration' AND source = 'integration'
     AND (subject ->> 'legacy_id')::bigint = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'missing'; END IF;
  IF o.status = 'done' THEN RETURN 'processed'; END IF;
  IF o.status = 'dead' THEN RETURN 'dead'; END IF;
  SELECT value -> 'outbox' INTO cfg FROM public.settings WHERE key = 'integrations.global';
  maxa := CASE WHEN coalesce(cfg ->> 'max_attempts', '') ~ '^[0-9]+$' THEN (cfg ->> 'max_attempts')::int ELSE 5 END;
  base := CASE WHEN coalesce(cfg ->> 'base_seconds', '') ~ '^[0-9]+$' THEN (cfg ->> 'base_seconds')::int ELSE 60 END;
  maxa := least(greatest(maxa, 1), 20);
  base := least(greatest(base, 1), 3600);
  IF greatest(o.attempts, 1) >= maxa THEN
    UPDATE public.automation_event_outbox
       SET attempts = greatest(attempts, 1), status = 'dead', dead_at = now(),
           outcome = 'dead', updated_at = now(),
           subject = subject || jsonb_build_object('last_attempt_at', now()),
           last_error = left(coalesce(nullif(btrim(p_error), ''), 'fanout failed'), 500)
     WHERE id = o.id;
    RETURN 'dead';
  END IF;
  delay := least(base * (2 ^ greatest(o.attempts - 1, 0))::int, 3600);
  UPDATE public.automation_event_outbox
     SET attempts = greatest(attempts, 1), outcome = 'retry', updated_at = now(),
         subject = subject || jsonb_build_object('last_attempt_at', now()),
         available_at = now() + make_interval(secs => delay),
         last_error = left(coalesce(nullif(btrim(p_error), ''), 'fanout failed'), 500)
   WHERE id = o.id;
  RETURN 'retry';
END $$;

CREATE OR REPLACE FUNCTION public.admin_integration_outbox_requeue(p_id bigint, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.integration_outbox%ROWTYPE; v_uuid uuid;
BEGIN
  IF a IS NULL OR NOT (public.app_actor_is_admin('admin.integrations', 'edit') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT id INTO v_uuid FROM public.automation_event_outbox
   WHERE channel = 'integration' AND source = 'integration'
     AND (subject ->> 'legacy_id')::bigint = p_id FOR UPDATE;
  IF v_uuid IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO cur FROM public.integration_outbox WHERE id = p_id;
  IF cur.dead_at IS NULL THEN PERFORM public.wf_err('conflict'); END IF;
  UPDATE public.automation_event_outbox
     SET status = 'pending', dead_at = NULL, attempts = 0, last_error = NULL,
         outcome = NULL, available_at = now(), updated_at = now()
   WHERE id = v_uuid;
  PERFORM public.log_audit_write('integration_outbox_requeued', 'integration_outbox', p_id::text, to_jsonb(cur),
    to_jsonb((SELECT v FROM public.integration_outbox v WHERE v.id = p_id)), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'status', 'queued', 'dedupe_key', cur.dedupe_key);
END $$;

CREATE OR REPLACE FUNCTION public.integration_outbox_purge() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'integration_tick' THEN
    RAISE EXCEPTION 'permission denied: integration_outbox_purge runs only as the signed integration_tick job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  WITH d AS (DELETE FROM public.automation_event_outbox
    WHERE channel = 'integration' AND source = 'integration'
      AND subject ? 'legacy_id' AND status = 'done'
      AND processed_at IS NOT NULL AND processed_at < now() - make_interval(days => coalesce(((SELECT value FROM public.settings WHERE key = 'integrations.global') -> 'outbox' ->> 'retention_days')::int, 30))
    RETURNING 1)
  SELECT count(*)::int INTO n FROM d;
  RETURN n;
END $$;

-- ---------------------------------------------------------------------------
-- D22 doors on the survivor (signatures and gates unchanged from 99988).
-- The one enqueue door: duplicate dedup resurrects only a failed row.
CREATE OR REPLACE FUNCTION public.zoom_sync_enqueue(p_kind text,
  p_connect_meeting_id uuid, p_decision_id uuid, p_payload jsonb,
  p_dedup_key text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE dk text; subj jsonb; v_id uuid;
BEGIN
  IF p_kind NOT IN ('create_meeting', 'decision_link') THEN
    RAISE EXCEPTION 'zoom sync queue: not a kind' USING ERRCODE = 'check_violation';
  END IF;
  IF p_dedup_key IS NULL OR char_length(btrim(p_dedup_key)) NOT BETWEEN 1 AND 512 THEN
    RAISE EXCEPTION 'zoom sync queue: a dedup_key is required' USING ERRCODE = 'check_violation';
  END IF;
  dk := CASE WHEN char_length(p_dedup_key) <= 235 THEN 'zoom:' || p_dedup_key
             ELSE 'zoom:' || left(p_dedup_key, 180) || ':' || md5(p_dedup_key) END;
  subj := jsonb_build_object('kind', p_kind,
    'connect_meeting_id', p_connect_meeting_id, 'decision_id', p_decision_id,
    'payload', coalesce(p_payload, '{}'::jsonb), 'dedup_key', p_dedup_key,
    'note', NULL, 'claimed_at', NULL, 'next_attempt_at', NULL);
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, status, channel,
     consumer, connect_meeting_id, decision_id)
  VALUES (dk, 'zoom', 'zoom.' || p_kind, subj,
    left('zoom:' || coalesce(p_connect_meeting_id::text,
      p_decision_id::text, p_dedup_key), 240),
    'pending', 'integration', 'zoom_sync', p_connect_meeting_id, p_decision_id)
  ON CONFLICT (dedupe_key) DO UPDATE SET
    status = 'pending', attempts = 0, available_at = now(), dead_at = NULL,
    outcome = NULL, updated_at = now(),
    subject = public.automation_event_outbox.subject
      || jsonb_build_object('note', NULL, 'next_attempt_at', NULL)
  WHERE public.automation_event_outbox.status = 'dead'
  RETURNING automation_event_outbox.id INTO v_id;
  IF v_id IS NULL THEN
    SELECT id INTO v_id FROM public.automation_event_outbox WHERE dedupe_key = dk;
  END IF;
  RETURN v_id;
END $$;

-- Producer triggers: same gates, same payloads, same dedup keys; the write
-- is the enqueue door inside the meeting/decision/settings transaction.
CREATE OR REPLACE FUNCTION public.zoom_enqueue_meeting() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb;
BEGIN
  IF NEW.provider = 'zoom' AND NEW.status = 'scheduled' AND NEW.join_url IS NULL
     AND public.ext_enabled('zoom') THEN
    SELECT config INTO cfg FROM public.ext_integration_settings WHERE kind = 'zoom';
    IF COALESCE((cfg->>'auto_create_on_meeting')::boolean, false) THEN
      PERFORM public.zoom_sync_enqueue('create_meeting', NEW.id, NULL,
        jsonb_build_object('topic', NEW.title, 'agenda', NEW.body,
          'starts_at', NEW.starts_at, 'ends_at', NEW.ends_at),
        'create:' || NEW.id::text);
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.zoom_enqueue_decision() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; v_steering boolean := false;
BEGIN
  IF to_regclass('public.steering_meeting_links') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.steering_meeting_links '
      || 'WHERE meeting_id = $1 AND status IN (''linked'', ''completed''))'
      INTO v_steering USING NEW.meeting_id;
    IF v_steering THEN RETURN NEW; END IF;
  END IF;
  IF public.ext_enabled('zoom') THEN
    SELECT config INTO cfg FROM public.ext_integration_settings WHERE kind = 'zoom';
    IF COALESCE((cfg->>'decision_notify')::boolean, false) THEN
      PERFORM public.zoom_sync_enqueue('decision_link', NEW.meeting_id, NEW.id,
        jsonb_build_object('decision', NEW.body, 'position', NEW.position),
        'decision:' || NEW.id::text);
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.zoom_enqueue_existing() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m record;
BEGIN
  IF NEW.kind = 'zoom' AND NEW.enabled
     AND COALESCE((NEW.config->>'auto_create_on_meeting')::boolean, false) THEN
    FOR m IN SELECT id, title, body, starts_at, ends_at
               FROM public.connect_meetings
              WHERE provider = 'zoom' AND status = 'scheduled' AND join_url IS NULL
                AND starts_at > now() - interval '1 day' LOOP
      PERFORM public.zoom_sync_enqueue('create_meeting', m.id, NULL,
        jsonb_build_object('topic', m.title, 'agenda', m.body,
          'starts_at', m.starts_at, 'ends_at', m.ends_at),
        'create:' || m.id::text);
    END LOOP;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.zoom_queue_claim(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE items jsonb;
BEGIN
  PERFORM public.ext_require_enabled('zoom');
  PERFORM public.zoom_require_write_or_job();
  WITH picked AS (
      SELECT id FROM public.automation_event_outbox
       WHERE channel = 'integration' AND source = 'zoom'
         AND ((status = 'pending' AND available_at <= now())
           OR (status = 'processing'
               AND nullif(subject ->> 'claimed_at', '')::timestamptz
                   < now() - interval '15 minutes'))
       ORDER BY created_at, seq
       LIMIT greatest(1, least(coalesce(p_limit, 50), 200))
       FOR UPDATE SKIP LOCKED),
    claimed AS (
      UPDATE public.automation_event_outbox o
         SET status = 'processing', locked_until = now() + interval '15 minutes',
             subject = o.subject || jsonb_build_object('claimed_at', now()),
             updated_at = now()
        FROM picked WHERE o.id = picked.id
      RETURNING o.*)
    SELECT jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.subject ->> 'kind',
        'connect_meeting_id', c.connect_meeting_id, 'decision_id', c.decision_id,
        'payload', coalesce(c.subject -> 'payload', '{}'::jsonb),
        'status', 'processing', 'dedup_key', c.subject ->> 'dedup_key',
        'attempts', c.attempts, 'created_at', c.created_at)
        ORDER BY c.created_at)
      INTO items
      FROM claimed c;
  RETURN jsonb_build_object('items', COALESCE(items, '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.zoom_queue_mark(p_id uuid, p_status text, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.zoom_sync_queue%ROWTYPE; v_id uuid;
BEGIN
  PERFORM public.zoom_require_write_or_job();
  IF p_status NOT IN ('processed', 'failed') THEN PERFORM public.wf_err('validation_failed'); END IF;
  -- Transient failure is retried, never dropped: up to 5 attempts with
  -- backoff (30s, 1m, 2m, 4m), then terminal failed with the note kept.
  UPDATE public.automation_event_outbox SET
    attempts = CASE WHEN p_status = 'failed' THEN attempts + 1 ELSE attempts END,
    status = CASE WHEN p_status = 'failed' AND attempts + 1 < 5 THEN 'pending'
                  WHEN p_status = 'processed' THEN 'done' ELSE 'dead' END,
    available_at = CASE WHEN p_status = 'failed' AND attempts + 1 < 5
      THEN now() + (interval '30 seconds' * power(2, attempts))
      ELSE available_at END,
    subject = subject || jsonb_build_object('note', p_note,
      'next_attempt_at', CASE WHEN p_status = 'failed' AND attempts + 1 < 5
        THEN now() + (interval '30 seconds' * power(2, attempts)) END),
    processed_at = CASE WHEN p_status = 'processed' OR attempts + 1 >= 5
      THEN now() END,
    dead_at = CASE WHEN p_status = 'failed' AND attempts + 1 >= 5
      THEN now() END,
    outcome = CASE WHEN p_status = 'processed' THEN 'done'
                   WHEN attempts + 1 >= 5 THEN 'dead' ELSE 'retry' END,
    updated_at = now()
   WHERE id = p_id AND channel = 'integration' AND source = 'zoom'
     AND status IN ('pending', 'processing')
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    SELECT * INTO row FROM public.zoom_sync_queue WHERE id = p_id;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    RETURN jsonb_build_object('id', row.id, 'kind', row.kind, 'status', row.status,
      'note', row.note, 'duplicate', true);
  END IF;
  SELECT * INTO row FROM public.zoom_sync_queue WHERE id = p_id;
  PERFORM public.ext_audit('zoom_queue_mark', 'zoom_sync_queue', row.id::text, NULL,
    jsonb_build_object('kind', row.kind, 'status', row.status, 'attempts', row.attempts), 'Zoom queue result.');
  RETURN jsonb_build_object('id', row.id, 'kind', row.kind, 'status', row.status, 'note', row.note,
    'attempts', row.attempts, 'next_attempt_at', row.next_attempt_at,
    'retry_scheduled', row.status = 'queued');
END $$;

-- New internal doors: definer-owned, never PUBLIC, never the app role.
-- Replaced doors keep their existing owner/ACL through CREATE OR REPLACE.
DO $$ DECLARE f text; r text; definer_role text; BEGIN
  SELECT rolname INTO definer_role FROM pg_roles
   WHERE rolname IN ('sham_definer', 'pmis_definer') ORDER BY rolname LIMIT 1;
  FOREACH f IN ARRAY ARRAY['integration_outbox_io()', 'zoom_sync_queue_io()',
      'zoom_sync_enqueue(text,uuid,uuid,jsonb,text)'] LOOP
    IF definer_role IS NOT NULL THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO %I', f, definer_role);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_definer', 'pmis_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
    FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- Self-check: both names are views over the one outbox, the FK cascade is
-- real, and no parallel physical queue remains under either name.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname = 'public'
                AND c.relname IN ('integration_outbox', 'zoom_sync_queue')
                AND c.relkind <> 'v') THEN
    RAISE EXCEPTION 'queue unification D10/D22: a legacy queue is still a table';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint k
                  WHERE k.conrelid = 'public.automation_event_outbox'::regclass
                    AND k.contype = 'f' AND k.confdeltype = 'c'
                    AND k.confrelid = 'public.connect_meetings'::regclass) THEN
    RAISE EXCEPTION 'queue unification D22: connect_meeting_id FK cascade missing';
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('queue_unification_d10_d22_applied', 'workflow', NULL,
        jsonb_build_object('migration', '202701021100',
          'views', jsonb_build_array('integration_outbox', 'zoom_sync_queue'),
          'survivor', 'automation_event_outbox'),
        'Queues D10/D22 migrated into automation_event_outbox; legacy names are updatable views.');
