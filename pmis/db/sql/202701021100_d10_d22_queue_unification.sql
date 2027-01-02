-- 202701021100_d10_d22_queue_unification (D10 + D22, one carrier).
-- Mirror: db/sql/202701021100_d10_d22_queue_unification.sql (byte-identical).
--
-- D10 integration_outbox (9572/9902) and D22 zoom_sync_queue (99988) stop
-- being physical queues. Every row is copied, in this one transaction, into
-- the one physical queue automation_event_outbox (4297/12734), the two old
-- tables are dropped, and their names survive only as updatable views
-- (INSTEAD OF triggers, the 12734 legacy-view pattern) so existing definer
-- functions that read a row by id (integration_outbound_build/fanout,
-- rollback batch reads, teams/share-link direct inserts) keep working with
-- no parallel store. All claim/ack/retry/dead-letter doors below operate
-- directly on automation_event_outbox with SKIP LOCKED.
--
-- Consumers are explicit so the automation drain never claims these rows
-- (INT-03): integration rows carry consumer='integration', channel=
-- 'integration', source='integration'; zoom rows carry consumer='zoom_sync'
-- (the seeded job code), channel='integration', source='zoom'. Enqueue is
-- in the producer's own transaction (record/link/meeting/decision triggers
-- call the same doors), so atomicity is unchanged: a rolled-back write
-- queues nothing, a committed write queues exactly one row.
--
-- Field mapping is typed, not buried: integration register_key/record_id/
-- op/batch_id and zoom kind/connect_meeting_id/decision_id/note/claimed_at
-- are columns on the one outbox; payload and the original dedupe/dedup key
-- ride in subject (payload, dedupe_key). connect_meeting_id keeps its
-- ON UPDATE/DELETE CASCADE foreign key, so deleting a Connect meeting
-- deletes its queued zoom work exactly as 99988 did. decision_id had no
-- foreign key in 99988 and keeps none.
--
-- Dedupe semantics are preserved per queue, not flattened:
--   * integration: one PENDING row per dedupe_key; a processed or dead
--     effect may be enqueued again as a new row (9902). The automation
--     dedupe_key is globally unique, so each integration occurrence gets a
--     unique automation key and the original key is matched in subject
--     under an advisory transaction lock (same key, one pending row).
--   * zoom: one row per dedup_key forever; re-enqueue of a terminally
--     failed row requeues it (attempts reset), any other state is a no-op
--     (99988 ON CONFLICT ... WHERE status='failed').
-- Integration ids become the automation seq; integration_deliveries.outbox_id
-- is remapped in the same transaction so fanout idempotency and rollback
-- batch reads keep pointing at the same effect. Zoom ids are uuid and are
-- preserved exactly.
--
-- Merge gate (owner/Gemini): this carrier merges only after #4635
-- (event registry) and #4640 (automation unification) are resolved. The
-- registry rows below are therefore guarded: they land when the registry
-- exists and are skipped before it. No applied migration is edited, no
-- baseline is raised, no permissive policy is added: the one outbox keeps
-- its existing ENABLE+FORCE row level security and definer-only grants.

-- 1. Typed queue fields on the one outbox.
ALTER TABLE public.automation_event_outbox
  ADD COLUMN IF NOT EXISTS integration_register_key text,
  ADD COLUMN IF NOT EXISTS integration_record_id uuid,
  ADD COLUMN IF NOT EXISTS integration_op text,
  ADD COLUMN IF NOT EXISTS integration_batch_id uuid,
  ADD COLUMN IF NOT EXISTS zoom_kind text,
  ADD COLUMN IF NOT EXISTS connect_meeting_id uuid,
  ADD COLUMN IF NOT EXISTS decision_id uuid,
  ADD COLUMN IF NOT EXISTS queue_note text,
  ADD COLUMN IF NOT EXISTS claimed_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_attempt_at timestamptz;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'automation_event_outbox_integration_op_check'
                    AND conrelid = 'public.automation_event_outbox'::regclass) THEN
    ALTER TABLE public.automation_event_outbox
      ADD CONSTRAINT automation_event_outbox_integration_op_check
      CHECK (integration_op IS NULL OR integration_op IN ('upsert', 'delete', 'link_changed'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'automation_event_outbox_zoom_kind_check'
                    AND conrelid = 'public.automation_event_outbox'::regclass) THEN
    ALTER TABLE public.automation_event_outbox
      ADD CONSTRAINT automation_event_outbox_zoom_kind_check
      CHECK (zoom_kind IS NULL OR zoom_kind IN ('create_meeting', 'decision_link'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'automation_event_outbox_connect_meeting_fk'
                    AND conrelid = 'public.automation_event_outbox'::regclass)
     AND to_regclass('public.connect_meetings') IS NOT NULL THEN
    ALTER TABLE public.automation_event_outbox
      ADD CONSTRAINT automation_event_outbox_connect_meeting_fk
      FOREIGN KEY (connect_meeting_id) REFERENCES public.connect_meetings(id)
      ON UPDATE CASCADE ON DELETE CASCADE;
  END IF;
END $$;
ALTER TABLE public.automation_event_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_event_outbox FORCE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS automation_event_outbox_integration_pending_dedupe
  ON public.automation_event_outbox ((subject ->> 'dedupe_key'))
  WHERE consumer = 'integration' AND status = 'pending';
CREATE INDEX IF NOT EXISTS automation_event_outbox_integration_register
  ON public.automation_event_outbox (integration_register_key, seq)
  WHERE consumer = 'integration';
CREATE UNIQUE INDEX IF NOT EXISTS automation_event_outbox_zoom_dedup
  ON public.automation_event_outbox ((subject ->> 'dedup_key'))
  WHERE consumer = 'zoom_sync';
CREATE INDEX IF NOT EXISTS automation_event_outbox_connect_meeting
  ON public.automation_event_outbox (connect_meeting_id)
  WHERE connect_meeting_id IS NOT NULL;

-- Event registry rows when #4635 has landed (guarded; see header), before
-- any backfill insert so the unknown-event trigger never logs these pairs.
DO $$ BEGIN
  IF to_regclass('public.automation_event_registry') IS NOT NULL THEN
    INSERT INTO public.automation_event_registry
      (source, event, label_en, label_ar, subject_fields, alias_of) VALUES
      ('integration', 'integration.changed', 'integration changed',
       'التكامل — تغيّر', '["register_key", "record_id", "op", "dedupe_key"]'::jsonb, NULL),
      ('integration', 'integration.deleted', 'integration deleted',
       'التكامل — حُذف', '["register_key", "record_id", "op", "dedupe_key"]'::jsonb, NULL),
      ('zoom', 'zoom.sync_requested', 'zoom sync requested',
       'Zoom — طلب مزامنة', '["kind", "connect_meeting_id", "decision_id", "dedup_key"]'::jsonb, NULL)
    ON CONFLICT (source, event) DO NOTHING;
  END IF;
END $$;


-- 2. Backfill D10, remap delivery references, then drop the physical table.
DO $$
DECLARE n_old bigint; n_new bigint;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
              WHERE ns.nspname = 'public' AND c.relname = 'integration_outbox'
                AND c.relkind IN ('r', 'p')) THEN
    CREATE TEMP TABLE d10_id_map (old_id bigint PRIMARY KEY, new_id bigint NOT NULL)
      ON COMMIT DROP;
    WITH ins AS (
      INSERT INTO public.automation_event_outbox
        (dedupe_key, source, event, subject, subject_key, status, attempts,
         available_at, last_error, channel, consumer, max_attempts,
         integration_register_key, integration_record_id, integration_op,
         integration_batch_id, last_attempt_at, created_at, updated_at,
         processed_at, dead_at)
      SELECT 'integration:legacy:' || o.id::text,
             'integration',
             CASE WHEN o.op = 'delete' THEN 'integration.deleted'
                  ELSE 'integration.changed' END,
             jsonb_build_object('register_key', o.register_key,
               'record_id', o.record_id, 'op', o.op, 'payload', o.payload,
               'dedupe_key', o.dedupe_key, 'batch_id', o.batch_id,
               'legacy_id', o.id,
               'occurrence_key', 'integration:' || coalesce(o.dedupe_key, 'legacy:' || o.id::text)),
             left(coalesce(o.record_id::text, o.dedupe_key,
                           'integration:' || o.id::text), 240),
             CASE WHEN o.dead_at IS NOT NULL THEN 'dead'
                  WHEN o.processed_at IS NOT NULL THEN 'done'
                  ELSE 'pending' END,
             o.attempts, o.next_attempt_at, o.last_error,
             'integration', 'integration', 5,
             o.register_key, o.record_id, o.op, o.batch_id,
             o.last_attempt_at, o.occurred_at,
             coalesce(o.dead_at, o.processed_at, o.occurred_at),
             o.processed_at, o.dead_at
        FROM public.integration_outbox o
      RETURNING seq, (subject ->> 'legacy_id')::bigint AS old_id)
    INSERT INTO d10_id_map (old_id, new_id) SELECT old_id, seq FROM ins;
    SELECT count(*) INTO n_old FROM public.integration_outbox;
    SELECT count(*) INTO n_new FROM d10_id_map;
    IF n_old <> n_new THEN
      RAISE EXCEPTION 'D10 backfill count mismatch: % old, % copied', n_old, n_new;
    END IF;
    IF to_regclass('public.integration_deliveries') IS NOT NULL THEN
      -- Two phases so the (link_id, subscription_id, outbox_id) unique key
      -- can never collide transiently with a not-yet-remapped old id.
      UPDATE public.integration_deliveries d SET outbox_id = -d.outbox_id
        FROM d10_id_map m WHERE d.outbox_id = m.old_id;
      UPDATE public.integration_deliveries d SET outbox_id = m.new_id
        FROM d10_id_map m WHERE d.outbox_id = -m.old_id;
    END IF;
    DROP TABLE public.integration_outbox;
  END IF;
END $$;

-- 3. Backfill D22 preserving uuid ids, then drop the physical table.
DO $$
DECLARE n_old bigint; n_new bigint;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
              WHERE ns.nspname = 'public' AND c.relname = 'zoom_sync_queue'
                AND c.relkind IN ('r', 'p')) THEN
    WITH ins AS (
      INSERT INTO public.automation_event_outbox
        (id, dedupe_key, source, event, subject, subject_key, status, attempts,
         available_at, last_error, channel, consumer, max_attempts,
         zoom_kind, connect_meeting_id, decision_id, queue_note, claimed_at,
         created_at, updated_at, processed_at, dead_at)
      SELECT q.id, 'zoom:legacy:' || q.id::text, 'zoom', 'zoom.sync_requested',
             jsonb_build_object('kind', q.kind,
               'connect_meeting_id', q.connect_meeting_id,
               'decision_id', q.decision_id, 'payload', q.payload,
               'dedup_key', q.dedup_key,
               'next_attempt_at', q.next_attempt_at,
               'occurrence_key', 'zoom:' || q.dedup_key),
             left(coalesce(q.decision_id::text, q.connect_meeting_id::text,
                           q.dedup_key), 240),
             CASE q.status WHEN 'queued' THEN 'pending'
                           WHEN 'processing' THEN 'processing'
                           WHEN 'processed' THEN 'done'
                           ELSE 'dead' END,
             q.attempts, coalesce(q.next_attempt_at, q.created_at), q.note,
             'integration', 'zoom_sync', 5,
             q.kind, q.connect_meeting_id, q.decision_id, q.note, q.claimed_at,
             q.created_at, coalesce(q.processed_at, q.created_at),
             CASE WHEN q.status = 'processed' THEN q.processed_at END,
             CASE WHEN q.status = 'failed' THEN q.processed_at END
        FROM public.zoom_sync_queue q
      RETURNING id)
    SELECT count(*) INTO n_new FROM ins;
    SELECT count(*) INTO n_old FROM public.zoom_sync_queue;
    IF n_old <> n_new THEN
      RAISE EXCEPTION 'D22 backfill count mismatch: % old, % copied', n_old, n_new;
    END IF;
    DROP TABLE public.zoom_sync_queue;
  END IF;
END $$;

-- 4. Compatibility views (no parallel store; every row lives above).
CREATE OR REPLACE VIEW public.integration_outbox AS
SELECT o.seq AS id,
       o.integration_register_key AS register_key,
       o.integration_record_id AS record_id,
       o.integration_op AS op,
       coalesce(o.subject -> 'payload', '{}'::jsonb) AS payload,
       o.integration_batch_id AS batch_id,
       o.created_at AS occurred_at,
       CASE WHEN o.status = 'done' THEN o.processed_at END AS processed_at,
       o.subject ->> 'dedupe_key' AS dedupe_key,
       o.attempts,
       o.last_error,
       o.last_attempt_at,
       o.available_at AS next_attempt_at,
       o.dead_at
  FROM public.automation_event_outbox o
 WHERE o.consumer = 'integration';

CREATE OR REPLACE VIEW public.zoom_sync_queue AS
SELECT o.id,
       o.zoom_kind AS kind,
       o.connect_meeting_id,
       o.decision_id,
       coalesce(o.subject -> 'payload', '{}'::jsonb) AS payload,
       CASE o.status WHEN 'pending' THEN 'queued'
                     WHEN 'processing' THEN 'processing'
                     WHEN 'done' THEN 'processed'
                     ELSE 'failed' END AS status,
       o.subject ->> 'dedup_key' AS dedup_key,
       o.queue_note AS note,
       o.created_at,
       o.claimed_at,
       o.attempts,
       (o.subject ->> 'next_attempt_at')::timestamptz AS next_attempt_at,
       CASE WHEN o.status IN ('done', 'dead')
            THEN coalesce(o.processed_at, o.dead_at) END AS processed_at
  FROM public.automation_event_outbox o
 WHERE o.consumer = 'zoom_sync';

-- Direct writes through the views (teams/share-link inserts, test and reset
-- updates/deletes) land on the one outbox with the same field mapping.
CREATE OR REPLACE FUNCTION public.integration_outbox_io() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_seq bigint;
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.automation_event_outbox
      (dedupe_key, source, event, subject, subject_key, status, attempts,
       available_at, last_error, channel, consumer, max_attempts,
       integration_register_key, integration_record_id, integration_op,
       integration_batch_id, last_attempt_at, created_at, processed_at, dead_at)
    VALUES ('integration:direct:' || gen_random_uuid()::text, 'integration',
      CASE WHEN NEW.op = 'delete' THEN 'integration.deleted' ELSE 'integration.changed' END,
      jsonb_build_object('register_key', NEW.register_key, 'record_id', NEW.record_id,
        'op', NEW.op, 'payload', coalesce(NEW.payload, '{}'::jsonb),
        'dedupe_key', NEW.dedupe_key, 'batch_id', NEW.batch_id,
        'occurrence_key', 'integration:' || coalesce(NEW.dedupe_key, 'direct')),
      left(coalesce(NEW.record_id::text, NEW.dedupe_key, 'integration:direct'), 240),
      CASE WHEN NEW.dead_at IS NOT NULL THEN 'dead'
           WHEN NEW.processed_at IS NOT NULL THEN 'done' ELSE 'pending' END,
      coalesce(NEW.attempts, 0), coalesce(NEW.next_attempt_at, now()), NEW.last_error,
      'integration', 'integration', 5,
      NEW.register_key, NEW.record_id, NEW.op, NEW.batch_id, NEW.last_attempt_at,
      coalesce(NEW.occurred_at, now()), NEW.processed_at, NEW.dead_at)
    RETURNING seq INTO v_seq;
    NEW.id := v_seq;
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    UPDATE public.automation_event_outbox SET
      integration_register_key = NEW.register_key,
      integration_record_id = NEW.record_id,
      integration_op = NEW.op,
      integration_batch_id = NEW.batch_id,
      subject = subject || jsonb_build_object('register_key', NEW.register_key,
        'record_id', NEW.record_id, 'op', NEW.op,
        'payload', coalesce(NEW.payload, '{}'::jsonb),
        'dedupe_key', NEW.dedupe_key, 'batch_id', NEW.batch_id),
      status = CASE WHEN NEW.dead_at IS NOT NULL THEN 'dead'
                    WHEN NEW.processed_at IS NOT NULL THEN 'done'
                    ELSE 'pending' END,
      attempts = NEW.attempts, last_error = NEW.last_error,
      last_attempt_at = NEW.last_attempt_at,
      available_at = coalesce(NEW.next_attempt_at, available_at),
      processed_at = NEW.processed_at, dead_at = NEW.dead_at,
      updated_at = now()
     WHERE seq = OLD.id AND consumer = 'integration';
    RETURN NEW;
  ELSE
    DELETE FROM public.automation_event_outbox
     WHERE seq = OLD.id AND consumer = 'integration';
    RETURN OLD;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.zoom_sync_queue_io() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.kind NOT IN ('create_meeting', 'decision_link')
       OR NEW.dedup_key IS NULL
       OR char_length(btrim(NEW.dedup_key)) NOT BETWEEN 1 AND 512 THEN
      RAISE EXCEPTION 'zoom_sync_queue: kind and a 1..512 dedup_key are required'
        USING ERRCODE = 'check_violation';
    END IF;
    INSERT INTO public.automation_event_outbox
      (id, dedupe_key, source, event, subject, subject_key, status, attempts,
       available_at, last_error, channel, consumer, max_attempts,
       zoom_kind, connect_meeting_id, decision_id, queue_note, claimed_at,
       created_at, processed_at, dead_at)
    VALUES (coalesce(NEW.id, gen_random_uuid()),
      'zoom:direct:' || gen_random_uuid()::text, 'zoom', 'zoom.sync_requested',
      jsonb_build_object('kind', NEW.kind, 'connect_meeting_id', NEW.connect_meeting_id,
        'decision_id', NEW.decision_id, 'payload', coalesce(NEW.payload, '{}'::jsonb),
        'dedup_key', NEW.dedup_key, 'next_attempt_at', NEW.next_attempt_at,
        'occurrence_key', 'zoom:' || NEW.dedup_key),
      left(coalesce(NEW.decision_id::text, NEW.connect_meeting_id::text,
                    NEW.dedup_key), 240),
      CASE coalesce(NEW.status, 'queued') WHEN 'queued' THEN 'pending'
        WHEN 'processing' THEN 'processing' WHEN 'processed' THEN 'done'
        ELSE 'dead' END,
      coalesce(NEW.attempts, 0), coalesce(NEW.next_attempt_at, now()), NEW.note,
      'integration', 'zoom_sync', 5,
      NEW.kind, NEW.connect_meeting_id, NEW.decision_id, NEW.note, NEW.claimed_at,
      coalesce(NEW.created_at, now()),
      CASE WHEN coalesce(NEW.status, 'queued') = 'processed' THEN NEW.processed_at END,
      CASE WHEN coalesce(NEW.status, 'queued') = 'failed' THEN NEW.processed_at END)
    RETURNING id INTO v_id;
    NEW.id := v_id;
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    UPDATE public.automation_event_outbox SET
      zoom_kind = NEW.kind, connect_meeting_id = NEW.connect_meeting_id,
      decision_id = NEW.decision_id,
      subject = subject || jsonb_build_object('kind', NEW.kind,
        'connect_meeting_id', NEW.connect_meeting_id, 'decision_id', NEW.decision_id,
        'payload', coalesce(NEW.payload, '{}'::jsonb), 'dedup_key', NEW.dedup_key,
        'next_attempt_at', NEW.next_attempt_at),
      status = CASE NEW.status WHEN 'queued' THEN 'pending'
                 WHEN 'processing' THEN 'processing'
                 WHEN 'processed' THEN 'done' ELSE 'dead' END,
      attempts = NEW.attempts, queue_note = NEW.note, last_error = NEW.note,
      claimed_at = NEW.claimed_at,
      available_at = coalesce(NEW.next_attempt_at, now()),
      processed_at = CASE WHEN NEW.status = 'processed' THEN NEW.processed_at END,
      dead_at = CASE WHEN NEW.status = 'failed' THEN NEW.processed_at END,
      updated_at = now()
     WHERE id = OLD.id AND consumer = 'zoom_sync';
    RETURN NEW;
  ELSE
    DELETE FROM public.automation_event_outbox
     WHERE id = OLD.id AND consumer = 'zoom_sync';
    RETURN OLD;
  END IF;
END $$;

DROP TRIGGER IF EXISTS integration_outbox_io_trg ON public.integration_outbox;
CREATE TRIGGER integration_outbox_io_trg INSTEAD OF INSERT OR UPDATE OR DELETE
  ON public.integration_outbox FOR EACH ROW
  EXECUTE FUNCTION public.integration_outbox_io();
DROP TRIGGER IF EXISTS zoom_sync_queue_io_trg ON public.zoom_sync_queue;
CREATE TRIGGER zoom_sync_queue_io_trg INSTEAD OF INSERT OR UPDATE OR DELETE
  ON public.zoom_sync_queue FOR EACH ROW
  EXECUTE FUNCTION public.zoom_sync_queue_io();

-- 5. D10 doors on the one outbox (signatures and gates unchanged from 9902).
CREATE OR REPLACE FUNCTION public.integration_outbox_enqueue(p_register_key text, p_record_id uuid, p_op text,
  p_payload jsonb, p_dedupe_key text) RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_id bigint;
BEGIN
  IF p_op NOT IN ('upsert', 'delete', 'link_changed') THEN
    RAISE EXCEPTION 'integration outbox: not an op' USING ERRCODE = 'check_violation';
  END IF;
  IF p_dedupe_key IS NULL OR btrim(p_dedupe_key) = '' THEN
    RAISE EXCEPTION 'integration outbox: a dedupe_key is required' USING ERRCODE = 'check_violation';
  END IF;
  -- One pending row per effect, even under concurrent producers; a done or
  -- dead row with the same key never suppresses a new occurrence.
  PERFORM pg_advisory_xact_lock(hashtext('integration_outbox:' || p_dedupe_key));
  SELECT seq INTO v_id FROM public.automation_event_outbox
   WHERE consumer = 'integration' AND status = 'pending'
     AND subject ->> 'dedupe_key' = p_dedupe_key
   ORDER BY seq LIMIT 1;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, status, channel, consumer,
     max_attempts, integration_register_key, integration_record_id, integration_op)
  VALUES ('integration:' || md5(p_dedupe_key) || ':' || gen_random_uuid()::text,
    'integration',
    CASE WHEN p_op = 'delete' THEN 'integration.deleted' ELSE 'integration.changed' END,
    jsonb_build_object('register_key', p_register_key, 'record_id', p_record_id,
      'op', p_op, 'payload', coalesce(p_payload, '{}'::jsonb),
      'dedupe_key', p_dedupe_key, 'occurrence_key', 'integration:' || p_dedupe_key),
    left(coalesce(p_record_id::text, p_dedupe_key), 240),
    'pending', 'integration', 'integration', 5,
    p_register_key, p_record_id, p_op)
  RETURNING seq INTO v_id;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.integration_outbox_claim(p_limit integer)
RETURNS TABLE (id bigint, register_key text, record_id uuid, op text, payload jsonb,
  occurred_at timestamptz, dedupe_key text, attempts integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'integration_fanout' THEN
    RAISE EXCEPTION 'permission denied: integration_outbox_claim runs only as the signed integration_fanout job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
  WITH due AS (
    SELECT o.seq FROM public.automation_event_outbox o
     WHERE o.consumer = 'integration' AND o.status = 'pending'
       AND o.available_at <= now()
     ORDER BY o.seq LIMIT least(greatest(coalesce(p_limit, 50), 1), 500)
     FOR UPDATE SKIP LOCKED)
  UPDATE public.automation_event_outbox o
     SET attempts = o.attempts + 1, last_attempt_at = now(),
         available_at = now() + interval '2 minutes', updated_at = now()
    FROM due WHERE o.seq = due.seq
  RETURNING o.seq, o.integration_register_key, o.integration_record_id,
            o.integration_op, coalesce(o.subject -> 'payload', '{}'::jsonb),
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
                  updated_at = now()
              WHERE seq = ANY (p_ids) AND consumer = 'integration'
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
   WHERE seq = p_id AND consumer = 'integration' FOR UPDATE;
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
       SET status = 'dead', attempts = greatest(attempts, 1), dead_at = now(),
           last_attempt_at = now(), updated_at = now(),
           last_error = left(coalesce(nullif(btrim(p_error), ''), 'fanout failed'), 500)
     WHERE seq = p_id;
    RETURN 'dead';
  END IF;
  delay := least(base * (2 ^ greatest(o.attempts - 1, 0))::int, 3600);
  UPDATE public.automation_event_outbox
     SET attempts = greatest(attempts, 1), last_attempt_at = now(),
         available_at = now() + make_interval(secs => delay), updated_at = now(),
         last_error = left(coalesce(nullif(btrim(p_error), ''), 'fanout failed'), 500)
   WHERE seq = p_id;
  RETURN 'retry';
END $$;

CREATE OR REPLACE FUNCTION public.integration_outbox_since(p_register text, p_cursor bigint, p_limit integer, p_op text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lim int := least(greatest(coalesce(p_limit, 500), 1), 5000); res jsonb;
BEGIN
  PERFORM public.integration_feed_gate();
  SELECT jsonb_build_object(
    'rows', coalesce((SELECT jsonb_agg(row) FROM (
      SELECT jsonb_build_object('id', o.seq, 'record_id', o.integration_record_id,
        'op', o.integration_op, 'payload', coalesce(o.subject -> 'payload', '{}'::jsonb),
        'occurred_at', o.created_at, 'dedupe_key', o.subject ->> 'dedupe_key',
        'attempts', o.attempts, 'last_error', o.last_error, 'dead_at', o.dead_at) AS row
      FROM public.automation_event_outbox o
      WHERE o.consumer = 'integration'
        AND (p_register IS NULL OR o.integration_register_key = p_register)
        AND o.seq > coalesce(p_cursor, 0)
        AND (p_op IS NULL OR o.integration_op = p_op)
      ORDER BY o.seq LIMIT lim) q), '[]'),
    'cursor', coalesce((SELECT max(o.seq) FROM public.automation_event_outbox o
      WHERE o.consumer = 'integration'
        AND (p_register IS NULL OR o.integration_register_key = p_register)
        AND o.seq > coalesce(p_cursor, 0)
        AND (p_op IS NULL OR o.integration_op = p_op)), p_cursor, 0)) INTO res;
  PERFORM public.integration_feed_audit_read(CASE WHEN p_op = 'delete' THEN 'tombstones' ELSE 'delta' END,
    jsonb_array_length(res -> 'rows'), coalesce(p_cursor, 0));
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION public.integration_outbox_purge() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'integration_tick' THEN
    RAISE EXCEPTION 'permission denied: integration_outbox_purge runs only as the signed integration_tick job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  WITH d AS (DELETE FROM public.automation_event_outbox
    WHERE consumer = 'integration' AND status = 'done'
      AND processed_at < now() - make_interval(days => coalesce(((SELECT value FROM public.settings WHERE key = 'integrations.global') -> 'outbox' ->> 'retention_days')::int, 30))
    RETURNING 1)
  SELECT count(*)::int INTO n FROM d;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.integration_deadletter_json(p_link uuid, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'view') OR public.app_actor_is_admin('admin.integrations', 'edit')
       OR public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object(
    'dead', coalesce((SELECT jsonb_agg(row) FROM (
      SELECT jsonb_build_object('id', v.id, 'link_id', v.link_id, 'register_key', v.register_key, 'record_id', v.record_id,
        'op', v.op, 'attempts', v.attempts, 'last_status', v.last_status, 'last_error', v.last_error, 'created_at', v.created_at) AS row
      FROM public.integration_deliveries v
      WHERE v.status = 'dead' AND (p_link IS NULL OR v.link_id = p_link)
      ORDER BY v.created_at DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) q), '[]'),
    'outbox_dead', CASE WHEN p_link IS NOT NULL THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(row) FROM (
      SELECT jsonb_build_object('id', o.seq, 'register_key', o.integration_register_key,
        'record_id', o.integration_record_id, 'op', o.integration_op,
        'dedupe_key', o.subject ->> 'dedupe_key', 'attempts', o.attempts,
        'last_error', o.last_error, 'occurred_at', o.created_at, 'dead_at', o.dead_at) AS row
      FROM public.automation_event_outbox o
      WHERE o.consumer = 'integration' AND o.status = 'dead'
      ORDER BY o.dead_at DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) q), '[]') END);
END $$;

CREATE OR REPLACE FUNCTION public.admin_integration_outbox_requeue(p_id bigint, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.automation_event_outbox%ROWTYPE;
BEGIN
  IF a IS NULL OR NOT (public.app_actor_is_admin('admin.integrations', 'edit') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.automation_event_outbox
   WHERE seq = p_id AND consumer = 'integration' FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF cur.status <> 'dead' THEN PERFORM public.wf_err('conflict'); END IF;
  UPDATE public.automation_event_outbox
     SET status = 'pending', dead_at = NULL, processed_at = NULL, attempts = 0,
         last_error = NULL, available_at = now(), updated_at = now()
   WHERE seq = p_id;
  PERFORM public.log_audit_write('integration_outbox_requeued', 'integration_outbox', p_id::text,
    jsonb_build_object('id', cur.seq, 'register_key', cur.integration_register_key,
      'record_id', cur.integration_record_id, 'op', cur.integration_op,
      'dedupe_key', cur.subject ->> 'dedupe_key', 'attempts', cur.attempts,
      'last_error', cur.last_error, 'dead_at', cur.dead_at),
    jsonb_build_object('id', p_id, 'status', 'queued',
      'dedupe_key', cur.subject ->> 'dedupe_key'), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'status', 'queued',
    'dedupe_key', cur.subject ->> 'dedupe_key');
END $$;

-- 6. D22 doors on the one outbox (signatures and gates unchanged from 99988).
CREATE OR REPLACE FUNCTION public.zoom_queue_enqueue(p_kind text, p_meeting uuid,
  p_decision uuid, p_payload jsonb, p_dedup_key text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_id uuid; v_status text;
BEGIN
  IF p_kind NOT IN ('create_meeting', 'decision_link')
     OR p_dedup_key IS NULL OR char_length(btrim(p_dedup_key)) NOT BETWEEN 1 AND 512 THEN
    RAISE EXCEPTION 'zoom queue: kind and a 1..512 dedup_key are required'
      USING ERRCODE = 'check_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('zoom_sync_queue:' || p_dedup_key));
  SELECT id, status INTO v_id, v_status FROM public.automation_event_outbox
   WHERE consumer = 'zoom_sync' AND subject ->> 'dedup_key' = p_dedup_key
   FOR UPDATE;
  IF v_id IS NOT NULL THEN
    IF v_status = 'dead' THEN
      UPDATE public.automation_event_outbox
         SET status = 'pending', attempts = 0, available_at = now(),
             queue_note = NULL, last_error = NULL, claimed_at = NULL,
             processed_at = NULL, dead_at = NULL, updated_at = now(),
             subject = subject || jsonb_build_object('next_attempt_at', NULL)
       WHERE id = v_id;
    END IF;
    RETURN v_id;
  END IF;
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, status, channel, consumer,
     max_attempts, zoom_kind, connect_meeting_id, decision_id)
  VALUES ('zoom:' || md5(p_dedup_key) || ':' || gen_random_uuid()::text,
    'zoom', 'zoom.sync_requested',
    jsonb_build_object('kind', p_kind, 'connect_meeting_id', p_meeting,
      'decision_id', p_decision, 'payload', coalesce(p_payload, '{}'::jsonb),
      'dedup_key', p_dedup_key, 'next_attempt_at', NULL,
      'occurrence_key', 'zoom:' || p_dedup_key),
    left(coalesce(p_decision::text, p_meeting::text, p_dedup_key), 240),
    'pending', 'integration', 'zoom_sync', 5, p_kind, p_meeting, p_decision)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.zoom_queue_claim(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE items jsonb;
BEGIN
  PERFORM public.ext_require_enabled('zoom');
  PERFORM public.zoom_require_write_or_job();
  WITH picked AS (
      SELECT id FROM public.automation_event_outbox
       WHERE consumer = 'zoom_sync'
         AND ((status = 'pending' AND available_at <= now())
              OR (status = 'processing' AND claimed_at < now() - interval '15 minutes'))
       ORDER BY created_at
       LIMIT greatest(1, least(coalesce(p_limit, 50), 200))
       FOR UPDATE SKIP LOCKED),
    claimed AS (
      UPDATE public.automation_event_outbox q
         SET status = 'processing', claimed_at = now(), updated_at = now()
        FROM picked WHERE q.id = picked.id
      RETURNING q.*)
    SELECT jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.zoom_kind,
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
DECLARE row public.automation_event_outbox%ROWTYPE; v_next timestamptz;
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
      THEN now() + (interval '30 seconds' * power(2, attempts)) ELSE available_at END,
    subject = subject || jsonb_build_object('next_attempt_at',
      CASE WHEN p_status = 'failed' AND attempts + 1 < 5
        THEN now() + (interval '30 seconds' * power(2, attempts)) END),
    queue_note = p_note, last_error = p_note, updated_at = now(),
    processed_at = CASE WHEN p_status = 'processed' THEN now() END,
    dead_at = CASE WHEN p_status = 'failed' AND attempts + 1 >= 5 THEN now() END
   WHERE id = p_id AND consumer = 'zoom_sync'
     AND status IN ('pending', 'processing') RETURNING * INTO row;
  IF NOT FOUND THEN
    SELECT * INTO row FROM public.automation_event_outbox
     WHERE id = p_id AND consumer = 'zoom_sync';
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    RETURN jsonb_build_object('id', row.id, 'kind', row.zoom_kind,
      'status', CASE row.status WHEN 'pending' THEN 'queued'
                 WHEN 'processing' THEN 'processing'
                 WHEN 'done' THEN 'processed' ELSE 'failed' END,
      'note', row.queue_note, 'duplicate', true);
  END IF;
  v_next := (row.subject ->> 'next_attempt_at')::timestamptz;
  PERFORM public.ext_audit('zoom_queue_mark', 'zoom_sync_queue', row.id::text, NULL,
    jsonb_build_object('kind', row.zoom_kind,
      'status', CASE row.status WHEN 'pending' THEN 'queued'
                 WHEN 'done' THEN 'processed' ELSE 'failed' END,
      'attempts', row.attempts), 'Zoom queue result.');
  RETURN jsonb_build_object('id', row.id, 'kind', row.zoom_kind,
    'status', CASE row.status WHEN 'pending' THEN 'queued'
               WHEN 'done' THEN 'processed' ELSE 'failed' END,
    'note', row.queue_note, 'attempts', row.attempts,
    'next_attempt_at', v_next, 'retry_scheduled', row.status = 'pending');
END $$;

CREATE OR REPLACE FUNCTION public.zoom_enqueue_meeting() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb;
BEGIN
  IF NEW.provider = 'zoom' AND NEW.status = 'scheduled' AND NEW.join_url IS NULL
     AND public.ext_enabled('zoom') THEN
    SELECT config INTO cfg FROM public.ext_integration_settings WHERE kind = 'zoom';
    IF COALESCE((cfg->>'auto_create_on_meeting')::boolean, false) THEN
      PERFORM public.zoom_queue_enqueue('create_meeting', NEW.id, NULL,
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
      PERFORM public.zoom_queue_enqueue('decision_link', NEW.meeting_id, NEW.id,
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
                AND starts_at > now() - interval '1 day'
    LOOP
      PERFORM public.zoom_queue_enqueue('create_meeting', m.id, NULL,
        jsonb_build_object('topic', m.title, 'agenda', m.body,
          'starts_at', m.starts_at, 'ends_at', m.ends_at),
        'create:' || m.id::text);
    END LOOP;
  END IF;
  RETURN NEW;
END $$;

-- 7. Ownership and grants: definer doors only, app execute where 9902/99988
-- granted it, views closed to PUBLIC and to the app role.
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'integration_outbox_enqueue(text,uuid,text,jsonb,text)',
    'integration_outbox_claim(integer)', 'integration_outbox_done(bigint[])',
    'integration_outbox_fail(bigint,text)',
    'integration_outbox_since(text,bigint,integer,text)',
    'integration_outbox_purge()', 'integration_deadletter_json(uuid,integer)',
    'admin_integration_outbox_requeue(bigint,text)',
    'integration_outbox_io()', 'zoom_sync_queue_io()',
    'zoom_queue_enqueue(text,uuid,uuid,jsonb,text)',
    'zoom_queue_claim(integer)', 'zoom_queue_mark(uuid,text,text)',
    'zoom_enqueue_meeting()', 'zoom_enqueue_decision()',
    'zoom_enqueue_existing()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY[
      'integration_outbox_claim(integer)', 'integration_outbox_done(bigint[])',
      'integration_outbox_fail(bigint,text)',
      'integration_outbox_since(text,bigint,integer,text)',
      'integration_deadletter_json(uuid,integer)',
      'admin_integration_outbox_requeue(bigint,text)',
      'zoom_queue_claim(integer)', 'zoom_queue_mark(uuid,text,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END LOOP;
    EXECUTE 'REVOKE ALL ON public.integration_outbox FROM pmis_app';
    EXECUTE 'REVOKE ALL ON public.zoom_sync_queue FROM pmis_app';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'REVOKE ALL ON public.integration_outbox FROM sham_app';
    EXECUTE 'REVOKE ALL ON public.zoom_sync_queue FROM sham_app';
  END IF;
END $$;
REVOKE ALL ON public.integration_outbox FROM PUBLIC;
REVOKE ALL ON public.zoom_sync_queue FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.integration_outbox TO pmis_definer;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.zoom_sync_queue TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    EXECUTE 'GRANT SELECT, UPDATE, DELETE ON public.integration_outbox TO pmis_reset_owner';
    EXECUTE 'GRANT SELECT, UPDATE ON public.zoom_sync_queue TO pmis_reset_owner';
  END IF;
END $$;
