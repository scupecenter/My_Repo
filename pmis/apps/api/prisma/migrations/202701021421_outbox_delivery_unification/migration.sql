-- 202701021421_outbox_delivery_unification: outbound deliveries and the M365
-- decision queue stop being parallel queues. Every row and every door
-- (claim/mark/enqueue/suppression/dead-letter/overview/delete) moves onto
-- the one automation_event_outbox (4297/4298), distinguished by
-- delivery_queue ('outbound' | 'm365'); the two legacy tables are dropped.
-- Mirror: db/sql/202701021421_outbox_delivery_unification.sql (byte-identical).
--
-- Sort order: 9999981 sorts after 999997 and before 999998 (the tower gate
-- patches automation_outbox_drain in place afterwards; its anchors are
-- untouched here) and before 999999, so every channel/M365 door definition
-- (4038/4039/9626/9627/9651/9652/99994/999990/9999904) is final when the
-- in-place transform below rewrites it, and no later migration redefines a
-- door this migration rewrites. 99999/9999 sort later and touch neither
-- table nor the drain.
--
-- Behaviour preserved: same function names, signatures, return shapes,
-- statuses (queued/sent/dead/blocked, pending/done/failed), attempts,
-- backoff (available_at carries the old next_attempt_at), dead-letter and
-- requeue counters, suppression at enqueue and on feedback, idempotency
-- (the same unique indexes: destination+notification, channel+notification
-- for recipient rows, m365 kind+decision), FKs (destination, decision
-- CASCADE, file link SET NULL, steering delivery SET NULL repointed), and
-- FORCE RLS (the outbox already has it; the app role still has no direct
-- write). automation_outbox_drain, the bus JSON and the replay door exclude
-- delivery_queue rows, so a delivery is never consumed as an automation
-- event and never blocks one (subject_key is per delivery row).

-- ---------------------------------------------------------------- columns
ALTER TABLE public.automation_event_outbox
  ADD COLUMN IF NOT EXISTS delivery_queue text
    CHECK (delivery_queue IN ('outbound', 'm365')),
  ADD COLUMN IF NOT EXISTS delivery_event text,
  ADD COLUMN IF NOT EXISTS destination_id uuid
    REFERENCES public.outbound_destinations(id),
  ADD COLUMN IF NOT EXISTS channel text,
  ADD COLUMN IF NOT EXISTS recipient_id uuid,
  ADD COLUMN IF NOT EXISTS notification_id uuid,
  ADD COLUMN IF NOT EXISTS payload jsonb,
  ADD COLUMN IF NOT EXISTS provider_message_id text,
  ADD COLUMN IF NOT EXISTS held_since timestamptz,
  ADD COLUMN IF NOT EXISTS last_status integer,
  ADD COLUMN IF NOT EXISTS sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS requeues integer NOT NULL DEFAULT 0
    CHECK (requeues >= 0),
  ADD COLUMN IF NOT EXISTS m365_kind text
    CHECK (m365_kind IN ('sharepoint', 'onedrive')),
  ADD COLUMN IF NOT EXISTS decision_id uuid
    REFERENCES public.connect_meeting_decisions(id)
    ON UPDATE CASCADE ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS meeting_id uuid,
  ADD COLUMN IF NOT EXISTS note text,
  ADD COLUMN IF NOT EXISTS link_id uuid
    REFERENCES public.m365_file_links(id) ON DELETE SET NULL;

-- The 9999904 mirror rows (when any could be written) are superseded by the
-- full legacy rows moved below; the legacy tables are the source of truth.
DELETE FROM public.automation_event_outbox
 WHERE (source = 'outbound' AND event = 'channel_delivery'
        AND dedupe_key LIKE 'outbound:%')
    OR (source = 'm365' AND event = 'm365_decision'
        AND dedupe_key LIKE 'm365-decision:%');

-- Status vocabulary widens to the delivery statuses; automation rows keep
-- pending/done/dead and the drain only ever claims delivery_queue IS NULL.
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
            WHERE conrelid = 'public.automation_event_outbox'::regclass
              AND contype = 'c'
              AND pg_get_constraintdef(oid) LIKE '%status%'
              AND pg_get_constraintdef(oid) LIKE '%pending%'
              AND pg_get_constraintdef(oid) LIKE '%dead%'
              AND pg_get_constraintdef(oid) NOT LIKE '%delivery_queue%'
  LOOP
    EXECUTE format('ALTER TABLE public.automation_event_outbox DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE public.automation_event_outbox
  ADD CONSTRAINT automation_event_outbox_status_check
  CHECK (status IN ('pending', 'done', 'dead',
                     'queued', 'sent', 'blocked', 'failed'));
ALTER TABLE public.automation_event_outbox
  ADD CONSTRAINT automation_event_outbox_delivery_shape_check
  CHECK (
    (delivery_queue IS NULL AND delivery_event IS NULL AND m365_kind IS NULL)
    OR (delivery_queue = 'outbound' AND delivery_event IS NOT NULL
        AND notification_id IS NOT NULL AND payload IS NOT NULL
        AND status IN ('queued', 'sent', 'dead', 'blocked')
        AND (destination_id IS NOT NULL
             OR (channel IN ('whatsapp', 'sms') AND recipient_id IS NOT NULL)))
    OR (delivery_queue = 'm365' AND m365_kind IS NOT NULL
        AND decision_id IS NOT NULL AND meeting_id IS NOT NULL
        AND status IN ('pending', 'done', 'failed')));

CREATE UNIQUE INDEX IF NOT EXISTS automation_event_outbox_outbound_dest_notif
  ON public.automation_event_outbox (destination_id, notification_id);
CREATE UNIQUE INDEX IF NOT EXISTS automation_event_outbox_outbound_recipient_uq
  ON public.automation_event_outbox (channel, notification_id)
  WHERE delivery_queue = 'outbound' AND destination_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS automation_event_outbox_m365_decision_uq
  ON public.automation_event_outbox (m365_kind, decision_id);
CREATE INDEX IF NOT EXISTS automation_event_outbox_delivery_due
  ON public.automation_event_outbox (delivery_queue, status, available_at);
CREATE INDEX IF NOT EXISTS automation_event_outbox_delivery_channel
  ON public.automation_event_outbox (channel, status)
  WHERE delivery_queue = 'outbound' AND channel IS NOT NULL;
CREATE INDEX IF NOT EXISTS automation_event_outbox_m365_pending
  ON public.automation_event_outbox (m365_kind, status, created_at)
  WHERE delivery_queue = 'm365';

-- ------------------------------------------------------------ move the rows
INSERT INTO public.automation_event_outbox
  (id, dedupe_key, source, event, subject, subject_key, status, attempts,
   available_at, last_error, created_at, updated_at, processed_at, dead_at,
   delivery_queue, delivery_event, destination_id, channel, recipient_id,
   notification_id, payload, provider_message_id, held_since, last_status,
   sent_at, requeues)
SELECT d.id, 'outbound:' || d.id::text, 'outbound', 'channel_delivery',
       jsonb_build_object('channel', d.channel, 'delivery_id', d.id,
                          'delivery_event', d.event, 'legacy_status', d.status),
       'outbound:' || d.id::text, d.status, d.attempts,
       d.next_attempt_at, d.last_error, d.created_at,
       coalesce(d.sent_at, d.dead_at, d.created_at),
       CASE WHEN d.status = 'sent' THEN d.sent_at
            WHEN d.status IN ('dead', 'blocked') THEN d.dead_at END,
       d.dead_at,
       'outbound', d.event, d.destination_id, d.channel, d.recipient_id,
       d.notification_id, d.payload, d.provider_message_id, d.held_since,
       d.last_status, d.sent_at, d.requeues
  FROM public.outbound_deliveries d;

INSERT INTO public.automation_event_outbox
  (id, dedupe_key, source, event, subject, subject_key, status, attempts,
   available_at, last_error, created_at, updated_at, processed_at,
   delivery_queue, m365_kind, decision_id, meeting_id, note, link_id)
SELECT q.id, 'm365-decision:' || q.id::text, 'm365', 'm365_decision',
       jsonb_build_object('kind', q.kind, 'decision_id', q.decision_id,
                          'queue_id', q.id, 'legacy_status', q.status),
       'm365-decision:' || q.id::text, q.status, q.attempts,
       q.created_at, left(q.note, 500), q.created_at,
       coalesce(q.processed_at, q.created_at), q.processed_at,
       'm365', q.kind, q.decision_id, q.meeting_id, q.note, q.link_id
  FROM public.m365_decision_queue q;

DO $$
DECLARE legacy_out bigint; moved_out bigint; legacy_m365 bigint; moved_m365 bigint;
BEGIN
  SELECT count(*) INTO legacy_out FROM public.outbound_deliveries;
  SELECT count(*) INTO moved_out FROM public.automation_event_outbox
   WHERE delivery_queue = 'outbound';
  SELECT count(*) INTO legacy_m365 FROM public.m365_decision_queue;
  SELECT count(*) INTO moved_m365 FROM public.automation_event_outbox
   WHERE delivery_queue = 'm365';
  IF legacy_out <> moved_out OR legacy_m365 <> moved_m365 THEN
    RAISE EXCEPTION 'outbox unification: row count mismatch outbound %/% m365 %/%',
      legacy_out, moved_out, legacy_m365, moved_m365;
  END IF;
END $$;

-- The steering delivery ledger FK follows the rows to the one outbox.
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
            WHERE conrelid = 'public.steering_connect_alert_deliveries'::regclass
              AND contype = 'f'
              AND confrelid = 'public.outbound_deliveries'::regclass
  LOOP
    EXECUTE format('ALTER TABLE public.steering_connect_alert_deliveries DROP CONSTRAINT %I', c.conname);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conrelid = 'public.steering_connect_alert_deliveries'::regclass
                    AND contype = 'f'
                    AND confrelid = 'public.automation_event_outbox'::regclass) THEN
    ALTER TABLE public.steering_connect_alert_deliveries
      ADD CONSTRAINT steering_connect_alert_deliveries_delivery_fk
      FOREIGN KEY (delivery_id) REFERENCES public.automation_event_outbox(id)
      ON DELETE SET NULL;
  END IF;
END $$;

-- ------------------------------------------------- rewrite every door in place
-- Each stored definition that reads or writes a legacy table is transformed
-- textually, so later in-place patches already applied to it (999990
-- channels JSON, 9880/999711 register record, 9627 test door) survive.
DO $unify$
DECLARE r record; def text; oids oid[]; fn_oid oid;
BEGIN
  -- Materialise the list first: CREATE OR REPLACE inside a lazy catalog
  -- scan can skip rows whose pg_proc tuple moves.
  SELECT array_agg(p.oid ORDER BY p.proname) INTO oids
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.prokind = 'f'
     AND (pg_get_functiondef(p.oid) LIKE '%public.outbound_deliveries%'
          OR pg_get_functiondef(p.oid) LIKE '%public.m365_decision_queue%')
     AND p.proname NOT IN ('outbound_delivery_outbox_track',
                           'm365_decision_outbox_track',
                           'outbound_deliveries_fill',
                           'outbound_suppression_guard',
                           'data_reset_plan');
  FOREACH fn_oid IN ARRAY coalesce(oids, '{}'::oid[])
  LOOP
    SELECT fn_oid AS oid, proname INTO r FROM pg_proc WHERE oid = fn_oid;
    def := pg_get_functiondef(r.oid);
    def := replace(def,
      'coalesce(d.kind, l.channel) AS kind, l.event, l.status',
      'coalesce(d.kind, l.channel) AS kind, l.delivery_event AS event, l.status');
    def := replace(def,
      'SELECT l.event, count(DISTINCT l.notification_id)',
      'SELECT l.delivery_event AS event, count(DISTINCT l.notification_id)');
    def := replace(def,
      '(destination_id, event, notification_id, payload',
      '(destination_id, delivery_event, notification_id, payload');
    def := replace(def, 'l.event', 'l.delivery_event');
    -- Word-boundary rename: m365_decision_queue_json/mark keep their names.
    def := regexp_replace(def, 'public\.outbound_deliveries\y',
                          'public.automation_event_outbox', 'g');
    def := regexp_replace(def, 'public\.m365_decision_queue\y',
                          'public.automation_event_outbox', 'g');
    IF r.proname = 'integration_circuit_defer' THEN
      -- Only the outbound branch moves to available_at; the ERP branch keeps
      -- its own next_attempt_at on integration_deliveries.
      def := replace(def,
        E'UPDATE public.automation_event_outbox\n       SET attempts = greatest(attempts - 1, 0), next_attempt_at',
        E'UPDATE public.automation_event_outbox\n       SET attempts = greatest(attempts - 1, 0), available_at');
      def := replace(def,
        E'available_at = now() + make_interval(secs => wait_s),\n           last_error = ''circuit_open''\n     WHERE id = p_id AND status = ''queued'';',
        E'available_at = now() + make_interval(secs => wait_s),\n           last_error = ''circuit_open''\n     WHERE id = p_id AND delivery_queue = ''outbound'' AND status = ''queued'';');
    ELSE
      def := replace(def, 'next_attempt_at', 'available_at');
    END IF;
    -- M365 column renames (kind is the outbox delivery kind now).
    def := replace(def, '(kind, decision_id, meeting_id)',
                        '(m365_kind, decision_id, meeting_id)');
    def := replace(def, 'ON CONFLICT (kind, decision_id)',
                        'ON CONFLICT (m365_kind, decision_id)');
    def := replace(def,
      'WHERE kind = p_kind AND status IN (''pending'', ''failed'')',
      'WHERE delivery_queue = ''m365'' AND m365_kind = p_kind AND status IN (''pending'', ''failed'')');
    def := replace(def, 'row.kind', 'row.m365_kind');
    def := replace(def,
      'DELETE FROM public.automation_event_outbox WHERE kind = p_kind;',
      'DELETE FROM public.automation_event_outbox WHERE delivery_queue = ''m365'' AND m365_kind = p_kind;');
    -- The mirror-delete blocks of the two delete doors are no-ops now: the
    -- rows they mirrored are the rows the first DELETE already removed.
    def := replace(def,
      E'WHERE source = ''outbound'' AND subject ->> ''channel'' = p_key\n       AND status = ''pending'';',
      'WHERE false;');
    def := replace(def,
      'WHERE source = ''m365'' AND subject ->> ''kind'' = p_kind AND status = ''pending'';',
      'WHERE false;');
    -- Queue filters where a bare status could reach automation rows.
    def := replace(def,
      'FROM public.automation_event_outbox WHERE status = ''dead'')',
      'FROM public.automation_event_outbox WHERE delivery_queue = ''outbound'' AND status = ''dead'')');
    def := replace(def,
      'FROM public.automation_event_outbox WHERE status = ''blocked'')',
      'FROM public.automation_event_outbox WHERE delivery_queue = ''outbound'' AND status = ''blocked'')');
    def := replace(def,
      'WHERE status = ''dead'' ORDER BY created_at LIMIT cap',
      'WHERE delivery_queue = ''outbound'' AND status = ''dead'' ORDER BY created_at LIMIT cap');
    def := replace(def,
      'WHERE v.status = ''dead'' AND v.requeues < cap',
      'WHERE v.delivery_queue = ''outbound'' AND v.status = ''dead'' AND v.requeues < cap');
    def := replace(def,
      E'LEFT JOIN public.outbound_destinations d ON d.id = l.destination_id\n     ORDER BY l.created_at DESC',
      E'LEFT JOIN public.outbound_destinations d ON d.id = l.destination_id\n     WHERE l.delivery_queue = ''outbound''\n     ORDER BY l.created_at DESC');
    IF r.proname IN ('admin_outbound_requeue', 'outbound_mark',
                     'outbound_defer_adaptive', 'outbound_mark_suppressed') THEN
      def := replace(def, 'WHERE id = p_id',
                          'WHERE id = p_id AND delivery_queue = ''outbound''');
    END IF;
    IF r.proname = 'outbound_mark_channel' THEN
      def := replace(def, 'WHERE l.id = p_id',
                          'WHERE l.id = p_id AND l.delivery_queue = ''outbound''');
      def := replace(def, 'WHERE id = p_id',
                          'WHERE id = p_id AND delivery_queue = ''outbound''');
    END IF;
    IF r.proname = 'm365_decision_queue_mark' THEN
      def := replace(def, 'WHERE id = p_id RETURNING',
                          'WHERE id = p_id AND delivery_queue = ''m365'' RETURNING');
    END IF;
    IF def ~ '(FROM|JOIN|UPDATE|INTO) (public\.)?(outbound_deliveries|m365_decision_queue)([^a-z_]|$)' THEN
      RAISE EXCEPTION 'outbox unification: % still references a legacy queue table', r.proname;
    END IF;
    EXECUTE def;
  END LOOP;
END $unify$;

-- ------------------------------------------- enqueue stamp, fill, suppression
-- One BEFORE INSERT stamp turns a delivery insert (delivery_event or
-- m365_kind set, the transformed doors) into a fully addressed outbox row;
-- automation inserts pass through untouched. Trigger order on the table is
-- alphabetical: a_ fill (channel gate/stamp), m_ stamp, z_ suppression.
CREATE OR REPLACE FUNCTION public.outbound_deliveries_fill() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE k text;
BEGIN
  IF NEW.delivery_event IS NULL THEN RETURN NEW; END IF;
  SELECT d.kind INTO k FROM public.outbound_destinations d WHERE d.id = NEW.destination_id;
  IF k IN ('whatsapp', 'sms', 'telegram', 'mock') OR k ~ '^custom_[a-z][a-z0-9_]{1,39}$' THEN
    IF NOT EXISTS (SELECT 1 FROM public.outbound_channels c WHERE c.channel = k AND c.enabled) THEN RETURN NULL; END IF;
    NEW.channel := k;
    IF NEW.recipient_id IS NULL THEN
      SELECT n.user_id INTO NEW.recipient_id FROM public.notifications n WHERE n.id = NEW.notification_id;
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.delivery_outbox_stamp() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.delivery_queue IS NOT NULL THEN RETURN NEW; END IF;
  IF NEW.delivery_event IS NOT NULL THEN
    NEW.delivery_queue := 'outbound';
    NEW.source := 'outbound';
    NEW.event := 'channel_delivery';
    NEW.dedupe_key := coalesce(nullif(btrim(NEW.dedupe_key), ''),
                               'outbound:' || NEW.id::text);
    NEW.subject_key := NEW.dedupe_key;
    NEW.subject := jsonb_build_object('channel', NEW.channel,
      'delivery_id', NEW.id, 'delivery_event', NEW.delivery_event);
    IF NEW.status = 'pending' THEN NEW.status := 'queued'; END IF;
  ELSIF NEW.m365_kind IS NOT NULL THEN
    NEW.delivery_queue := 'm365';
    NEW.source := 'm365';
    NEW.event := 'm365_decision';
    NEW.dedupe_key := coalesce(nullif(btrim(NEW.dedupe_key), ''),
                               'm365-decision:' || NEW.id::text);
    NEW.subject_key := NEW.dedupe_key;
    NEW.subject := jsonb_build_object('kind', NEW.m365_kind,
      'decision_id', NEW.decision_id, 'queue_id', NEW.id);
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.outbound_suppression_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE dst record; ch text;
BEGIN
  IF NEW.delivery_queue IS DISTINCT FROM 'outbound' THEN RETURN NEW; END IF;
  SELECT kind, target INTO dst FROM public.outbound_destinations WHERE id = NEW.destination_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  ch := coalesce(NEW.channel, dst.kind);
  IF ch IN ('webhook', 'chat', 'email') OR ch ~ '^custom_' THEN
    IF public.outbound_is_suppressed(ch, dst.target)
       OR public.outbound_is_suppressed(ch, NEW.destination_id::text) THEN
      NEW.status := 'blocked'; NEW.last_error := 'suppressed';
    END IF;
  ELSIF public.outbound_is_suppressed(ch, dst.target) THEN
    NEW.status := 'blocked'; NEW.last_error := 'suppressed';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS a_outbound_deliveries_fill ON public.automation_event_outbox;
CREATE TRIGGER a_outbound_deliveries_fill BEFORE INSERT ON public.automation_event_outbox
  FOR EACH ROW EXECUTE FUNCTION public.outbound_deliveries_fill();
DROP TRIGGER IF EXISTS m_delivery_outbox_stamp ON public.automation_event_outbox;
CREATE TRIGGER m_delivery_outbox_stamp BEFORE INSERT ON public.automation_event_outbox
  FOR EACH ROW EXECUTE FUNCTION public.delivery_outbox_stamp();
DROP TRIGGER IF EXISTS z_outbound_suppression_guard ON public.automation_event_outbox;
CREATE TRIGGER z_outbound_suppression_guard BEFORE INSERT ON public.automation_event_outbox
  FOR EACH ROW EXECUTE FUNCTION public.outbound_suppression_guard();

-- The 9999904 mirror triggers/functions retire with the tables they mirrored.
DROP TRIGGER IF EXISTS outbound_deliveries_outbox_track ON public.outbound_deliveries;
DROP TRIGGER IF EXISTS m365_decision_outbox_track ON public.m365_decision_queue;
DROP FUNCTION IF EXISTS public.outbound_delivery_outbox_track();
DROP FUNCTION IF EXISTS public.m365_decision_outbox_track();

-- --------------------------------- the automation drain never eats deliveries
DO $drain$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.automation_outbox_drain(integer)'::regprocedure);
  IF position('delivery_queue IS NULL' IN def) = 0 THEN
    IF position('WHERE x.status = ''dead''' IN def) = 0
       OR position('WHERE x.status = ''pending'' AND x.available_at <= now()' IN def) = 0
       OR position('e.status = ''pending'' AND e.seq < x.seq' IN def) = 0 THEN
      RAISE EXCEPTION 'automation_outbox_drain: delivery exclusion anchors were not found';
    END IF;
    def := replace(def, 'WHERE x.status = ''dead''',
      'WHERE x.delivery_queue IS NULL AND x.status = ''dead''');
    def := replace(def, 'WHERE x.status = ''pending'' AND x.available_at <= now()',
      'WHERE x.delivery_queue IS NULL AND x.status = ''pending'' AND x.available_at <= now()');
    def := replace(def, 'e.status = ''pending'' AND e.seq < x.seq',
      'e.delivery_queue IS NULL AND e.status = ''pending'' AND e.seq < x.seq');
    EXECUTE def;
  END IF;

  def := pg_get_functiondef('public.automation_event_bus_json(integer)'::regprocedure);
  IF position('delivery_queue IS NULL' IN def) = 0 THEN
    def := replace(def, 'FROM public.automation_event_outbox)',
      'FROM public.automation_event_outbox WHERE delivery_queue IS NULL)');
    def := replace(def,
      'WHERE x.status = ''pending'' AND x.available_at <= now()',
      'WHERE x.delivery_queue IS NULL AND x.status = ''pending'' AND x.available_at <= now()');
    def := replace(def, 'e.status = ''pending'' AND e.seq < x.seq',
      'e.delivery_queue IS NULL AND e.status = ''pending'' AND e.seq < x.seq');
    def := replace(def,
      'FROM public.automation_event_outbox WHERE status = ''pending''',
      'FROM public.automation_event_outbox WHERE delivery_queue IS NULL AND status = ''pending''');
    def := replace(def,
      'FROM public.automation_event_outbox WHERE status = ''dead''',
      'FROM public.automation_event_outbox WHERE delivery_queue IS NULL AND status = ''dead''');
    IF position('delivery_queue IS NULL' IN def) = 0 THEN
      RAISE EXCEPTION 'automation_event_bus_json: delivery exclusion anchors were not found';
    END IF;
    EXECUTE def;
  END IF;

  def := pg_get_functiondef('public.admin_automation_event_replay(bigint,text)'::regprocedure);
  IF position('delivery_queue IS NULL' IN def) = 0 THEN
    IF position('WHERE seq = p_seq FOR UPDATE' IN def) = 0 THEN
      RAISE EXCEPTION 'admin_automation_event_replay: delivery exclusion anchor was not found';
    END IF;
    EXECUTE replace(def, 'WHERE seq = p_seq FOR UPDATE',
      'WHERE seq = p_seq AND delivery_queue IS NULL FOR UPDATE');
  END IF;
END $drain$;

-- ------------------------------------------------------------- data reset
-- The plan stops naming the dropped tables; M365 rows keep their KEEP
-- classification inside the one outbox (outbound/automation rows stay LOG).
DO $reset$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  def := replace(def, '''outbound_deliveries'', ', '');
  def := replace(def, '''m365_decision_queue'', ', '');
  IF position('outbound_deliveries' IN def) > 0
     OR position('m365_decision_queue' IN def) > 0 THEN
    RAISE EXCEPTION 'data_reset_plan: a dropped queue table is still named';
  END IF;
  EXECUTE def;

  def := pg_get_functiondef('public.data_reset_delete_unkept(text)'::regprocedure);
  IF position('delivery_queue' IN def) = 0 THEN
    IF position('EXECUTE format(''DELETE FROM public.%I t WHERE (%s) IS NOT TRUE'', p_tbl, w);' IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_delete_unkept: delete anchor was not found';
    END IF;
    EXECUTE replace(def,
      'EXECUTE format(''DELETE FROM public.%I t WHERE (%s) IS NOT TRUE'', p_tbl, w);',
      'EXECUTE format(''DELETE FROM public.%I t WHERE (%s) IS NOT TRUE'' || CASE WHEN p_tbl = ''automation_event_outbox'' THEN '' AND t.delivery_queue IS DISTINCT FROM ''''m365'''''' ELSE '''' END, p_tbl, w);');
  END IF;
END $reset$;

-- ------------------------------------------------------------------- grants
ALTER TABLE public.automation_event_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_event_outbox FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.automation_event_outbox FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.automation_event_outbox TO sham_definer;
GRANT SELECT, UPDATE, DELETE ON public.automation_event_outbox TO pmis_reset_owner;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['outbound_deliveries_fill()',
                           'delivery_outbox_stamp()',
                           'outbound_suppression_guard()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
  END LOOP;
END $$;

-- ------------------------------------------------------------- drop the queues
DROP TABLE public.outbound_deliveries;
DROP TABLE public.m365_decision_queue;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('outbox_delivery_unification_applied', 'workflow', NULL,
        jsonb_build_object('migration', '9999981',
          'note', 'Outbound deliveries and the M365 decision queue moved onto automation_event_outbox (delivery_queue); legacy tables dropped.'),
        'One queue: no parallel outbound/M365 queue beside automation_event_outbox.');
