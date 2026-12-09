-- 9572_integration_outbox (contract 0.15.9572, ERP linkage PR-A part 4): the transactional outbox.
-- Mirror: db/sql/9572_integration_outbox.sql (kept byte-identical).
--
-- Every change of a register record writes one outbox row IN THE SAME TRANSACTION (trigger), so the delta feed, the
-- tombstones, link_changed and the full-payload webhooks read a queue nothing can lose, ordered per record by id.
-- The trigger returns at once while the global outbox switch is off (default): with the switch off the behavior of a
-- record write is byte-identical to today. Rows are transient: drained by the sync worker, purged after the retention
-- setting, emptied by the data reset with the imports part. Additive, SAFE TO REPEAT.

CREATE TABLE IF NOT EXISTS integration_outbox (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  register_key text NOT NULL,
  record_id    uuid,
  op           text NOT NULL CHECK (op IN ('upsert', 'delete', 'link_changed')),
  payload      jsonb NOT NULL DEFAULT '{}',
  batch_id     uuid,
  occurred_at  timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);
CREATE INDEX IF NOT EXISTS integration_outbox_due ON integration_outbox (id) WHERE processed_at IS NULL;
CREATE INDEX IF NOT EXISTS integration_outbox_register ON integration_outbox (register_key, id);
ALTER TABLE integration_outbox ENABLE ROW LEVEL SECURITY;   -- no policy: only the doors below

GRANT SELECT, INSERT, UPDATE, DELETE ON integration_outbox TO pmis_definer;
GRANT SELECT, UPDATE ON integration_outbox TO pmis_reset_owner;
REVOKE ALL ON integration_outbox FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN EXECUTE 'REVOKE ALL ON integration_outbox FROM sham_app'; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE 'REVOKE ALL ON integration_outbox FROM pmis_app'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.integration_outbox_enabled() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(((SELECT value FROM public.settings WHERE key = 'integrations.global') -> 'outbox' ->> 'enabled')::boolean, false)
$$;

-- The write trigger of register_records. Off switch first; then one row per change, payload kept thin (the reader of
-- the queue loads the record as of read time; the row proves WHAT changed and WHEN, in order).
CREATE OR REPLACE FUNCTION public.integration_outbox_track() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.integration_outbox_enabled() THEN
    RETURN coalesce(NEW, OLD);
  END IF;
  IF TG_OP = 'DELETE' THEN
    INSERT INTO public.integration_outbox (register_key, record_id, op, payload)
    VALUES (OLD.register_key, OLD.id, 'delete', jsonb_build_object('entity_id', OLD.entity_id, 'record_type', OLD.record_type));
    RETURN OLD;
  END IF;
  INSERT INTO public.integration_outbox (register_key, record_id, op, payload)
  VALUES (NEW.register_key, NEW.id, 'upsert', jsonb_build_object('entity_id', NEW.entity_id, 'record_type', NEW.record_type, 'state', NEW.state));
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS integration_outbox_trg ON public.register_records;
CREATE TRIGGER integration_outbox_trg AFTER INSERT OR UPDATE OR DELETE ON public.register_records
  FOR EACH ROW EXECUTE FUNCTION public.integration_outbox_track();

-- The worker drain: claim due rows in order, skip locked; the caller marks them processed after the fan-out.
CREATE OR REPLACE FUNCTION public.integration_outbox_claim(p_limit integer) RETURNS TABLE (id bigint, register_key text, record_id uuid, op text, payload jsonb, occurred_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN QUERY
  SELECT o.id, o.register_key, o.record_id, o.op, o.payload, o.occurred_at
  FROM public.integration_outbox o
  WHERE o.processed_at IS NULL
  ORDER BY o.id LIMIT least(greatest(coalesce(p_limit, 50), 1), 500)
  FOR UPDATE SKIP LOCKED;
END $$;

CREATE OR REPLACE FUNCTION public.integration_outbox_done(p_ids bigint[]) RETURNS integer
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH u AS (UPDATE public.integration_outbox SET processed_at = now() WHERE id = ANY (p_ids) AND processed_at IS NULL RETURNING 1)
  SELECT count(*)::int FROM u
$$;

-- The delta feed (item 13) and the tombstone feed (item 14): rows after a cursor, oldest first, capped.
CREATE OR REPLACE FUNCTION public.integration_outbox_since(p_register text, p_cursor bigint, p_limit integer, p_op text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lim int := least(greatest(coalesce(p_limit, 500), 1), 5000);
BEGIN
  RETURN jsonb_build_object(
    'rows', coalesce((SELECT jsonb_agg(row) FROM (
      SELECT jsonb_build_object('id', o.id, 'record_id', o.record_id, 'op', o.op, 'payload', o.payload, 'occurred_at', o.occurred_at) AS row
      FROM public.integration_outbox o
      WHERE (p_register IS NULL OR o.register_key = p_register) AND o.id > coalesce(p_cursor, 0)
        AND (p_op IS NULL OR o.op = p_op)
      ORDER BY o.id LIMIT lim) q), '[]'),
    'cursor', coalesce((SELECT max(o.id) FROM public.integration_outbox o
      WHERE (p_register IS NULL OR o.register_key = p_register) AND o.id > coalesce(p_cursor, 0)
        AND (p_op IS NULL OR o.op = p_op)), p_cursor, 0));
END $$;

-- Retention: purge processed rows older than the setting (the scheduler of 9576 calls this).
CREATE OR REPLACE FUNCTION public.integration_outbox_purge() RETURNS integer
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH d AS (DELETE FROM public.integration_outbox
    WHERE processed_at IS NOT NULL AND processed_at < now() - make_interval(days => coalesce(((SELECT value FROM public.settings WHERE key = 'integrations.global') -> 'outbox' ->> 'retention_days')::int, 30))
    RETURNING 1)
  SELECT count(*)::int FROM d
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['integration_outbox_enabled()', 'integration_outbox_track()', 'integration_outbox_claim(integer)',
    'integration_outbox_done(bigint[])', 'integration_outbox_since(text,bigint,integer,text)', 'integration_outbox_purge()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['integration_outbox_enabled()', 'integration_outbox_claim(integer)',
      'integration_outbox_done(bigint[])', 'integration_outbox_since(text,bigint,integer,text)', 'integration_outbox_purge()'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- Data reset (0152): the queue is operational state, emptied with the imports part; in the delete order before the
-- registers. Patched in place (0361 pattern).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''integration_outbox''' IN def) = 0 THEN
    IF position('(''sites'', ''delete''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: delete-tuple anchor was not found'; END IF;
    def := replace(def, '(''sites'', ''delete''', '(''integration_outbox'', ''delete'', ''imports'', ''ARRAY[''''imports'''']''), (''sites'', ''delete''');
    IF position('''register_record_locks''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: delete-order anchor was not found'; END IF;
    def := replace(def, '''register_record_locks''', '''integration_outbox'', ''register_record_locks''');
    EXECUTE def;
  END IF;
END $$;
