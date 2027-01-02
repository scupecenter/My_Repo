-- 202701021515_outbound_deliveries_drop (#3222 packages 2/3/4/51 remainder):
-- the legacy outbound_deliveries queue is DROPPED, not emptied. Every
-- enqueue door already writes automation_event_outbox directly:
-- 9999891 redefined the claim/mark/log doors on the outbox and patched
-- every remaining door in place with asserted anchors (outbound_on_
-- notification, outbound_on_register_record, gate_passed_scan,
-- admin_outbound_test, outbound_on_notification_recipient,
-- notif_enqueue_own_channels, attendance_on_punch,
-- attendance_field_link_on_insert, bi_dataset_changed_emit,
-- automation_flow_fire, steering_connect_alert_emit and the
-- counts/feedback/quiet/circuit readers) to call
-- outbound_delivery_enqueue / outbound_delivery_finish. This migration
-- sorts after 9999891, after 999989 (which rewrote the delivery page
-- and destination delete back onto the legacy table) and after 99998,
-- and before 999991, in lexicographic order; 999990 verified free on
-- this tree, in the migration registry and in main code search
-- 2026-12-27. Mirror: db/sql/202701021515_outbound_deliveries_drop.sql
-- (kept byte-identical). Sealed secrets only; FORCE RLS unchanged.

-- Final outbox definitions of the two doors 999989 rewrote on the
-- legacy table (identical to the 9999891 definitions; the destination
-- delete no longer touches a legacy row).
CREATE OR REPLACE FUNCTION public.admin_outbound_deliveries_page(p_limit integer, p_cursor text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE lim int := least(greatest(coalesce(p_limit, 100), 1), 200); rows jsonb; nxt text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT coalesce(jsonb_agg(r ORDER BY r.created_at DESC, r.id DESC), '[]'::jsonb) INTO rows FROM (
    SELECT * FROM (
      SELECT o.id, coalesce(d.label, o.source) AS destination,
             coalesce(d.kind, o.subject ->> 'kind', o.source) AS kind,
             coalesce(o.subject ->> 'event', o.event) AS event,
             coalesce(o.subject ->> 'legacy_status',
               CASE o.status WHEN 'done' THEN 'sent' WHEN 'pending' THEN 'queued'
                 ELSE o.status END) AS status,
             o.attempts, (o.subject ->> 'last_status')::int AS last_status,
             o.last_error, o.created_at, o.processed_at AS sent_at
      FROM public.automation_event_outbox o
      LEFT JOIN public.outbound_destinations d
        ON d.id = CASE WHEN o.subject ->> 'destination_id' ~ '^[0-9a-f-]{36}$'
          THEN (o.subject ->> 'destination_id')::uuid END
      WHERE o.subject ? 'outbound_delivery'
         OR o.subject ? 'connector_delivery'
    ) all_rows
    WHERE p_cursor IS NULL OR (all_rows.created_at, all_rows.id) < (
      SELECT c.created_at, c.id FROM public.automation_event_outbox c
      WHERE c.id = p_cursor::uuid)
    ORDER BY all_rows.created_at DESC, all_rows.id DESC LIMIT lim) r;
  SELECT r ->> 'id' INTO nxt FROM jsonb_array_elements(rows) r
   ORDER BY (r ->> 'created_at')::timestamptz ASC LIMIT 1;
  RETURN jsonb_build_object('items', rows,
    'next_cursor', CASE WHEN jsonb_array_length(rows) = lim THEN nxt ELSE NULL END,
    'total', jsonb_array_length(rows));
END $$;

CREATE OR REPLACE FUNCTION public.admin_delete_outbound_destination(p_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.outbound_destinations; n int; total int := 0;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.outbound_destinations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  DELETE FROM public.automation_event_outbox
   WHERE subject ->> 'destination_id' = p_id::text;
  GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
  DELETE FROM public.outbound_destinations WHERE id = p_id;
  PERFORM public.log_audit_write('outbound_destination_delete', 'outbound_destination', p_id::text,
    jsonb_build_object('kind', cur.kind, 'label', cur.label, 'deliveries_deleted', total),
    jsonb_build_object('deleted', true), btrim(p_reason));
  RETURN jsonb_build_object('deleted', true, 'id', p_id, 'deliveries_deleted', total);
END $$;

REVOKE ALL ON FUNCTION public.admin_outbound_deliveries_page(integer, text),
  public.admin_delete_outbound_destination(uuid, text) FROM PUBLIC;
DO $$
DECLARE f text; roles text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ') INTO roles FROM pg_roles
   WHERE rolname IN ('sham_app', 'sham_app');
  IF roles IS NOT NULL THEN
    FOREACH f IN ARRAY ARRAY['admin_outbound_deliveries_page(integer,text)',
      'admin_delete_outbound_destination(uuid,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %s', f, roles);
    END LOOP;
  END IF;
END $$;

-- Move any row that still sits in the legacy queue (every field, the
-- same subject contract as 9999891) into the one outbox before the
-- drop; dedupe identity already present in the outbox wins.
DO $$
BEGIN
  IF to_regclass('public.outbound_deliveries') IS NOT NULL THEN
    INSERT INTO public.automation_event_outbox
      (id, dedupe_key, source, event, subject, subject_key, status,
       attempts, available_at, last_error, created_at, processed_at, dead_at)
    SELECT l.id,
      left(CASE WHEN d.kind = 'chat'
                  AND d.target ~* 'webhook\.office\.com|logic\.azure\.com|powerplatform\.com'
                THEN 'teams:delivery:' || l.destination_id::text || ':' || l.notification_id::text
                WHEN l.destination_id IS NOT NULL
                THEN 'outbound:delivery:' || l.destination_id::text || ':' || l.notification_id::text
                ELSE 'outbound:delivery:' || coalesce(l.channel, 'unknown') || ':' || l.notification_id::text
           END, 240),
      CASE WHEN d.kind = 'chat'
             AND d.target ~* 'webhook\.office\.com|logic\.azure\.com|powerplatform\.com'
           THEN 'teams' ELSE 'outbound' END,
      CASE WHEN d.kind = 'chat'
             AND d.target ~* 'webhook\.office\.com|logic\.azure\.com|powerplatform\.com'
           THEN 'chat_delivery' ELSE 'delivery' END,
      jsonb_build_object('outbound_delivery', true,
        'destination_id', l.destination_id, 'notification_id', l.notification_id,
        'event', l.event, 'payload', l.payload, 'channel', l.channel,
        'recipient_id', l.recipient_id, 'kind', coalesce(d.kind, l.channel),
        'legacy_status', l.status, 'held_since', l.held_since,
        'provider_message_id', l.provider_message_id,
        'last_status', l.last_status, 'dead_at', l.dead_at,
        'requeues', coalesce(l.requeues, 0)),
      left(CASE WHEN d.kind = 'chat'
                  AND d.target ~* 'webhook\.office\.com|logic\.azure\.com|powerplatform\.com'
                THEN 'teams:delivery:' || l.destination_id::text || ':' || l.notification_id::text
                WHEN l.destination_id IS NOT NULL
                THEN 'outbound:delivery:' || l.destination_id::text || ':' || l.notification_id::text
                ELSE 'outbound:delivery:' || coalesce(l.channel, 'unknown') || ':' || l.notification_id::text
           END, 240),
      CASE l.status WHEN 'sent' THEN 'done' WHEN 'queued' THEN 'pending'
        ELSE 'dead' END,
      l.attempts, l.next_attempt_at, l.last_error, l.created_at,
      coalesce(l.sent_at, l.dead_at), l.dead_at
    FROM public.outbound_deliveries l
    LEFT JOIN public.outbound_destinations d ON d.id = l.destination_id
    ON CONFLICT (dedupe_key) DO NOTHING;
  END IF;
END $$;

-- steering_connect_alert_deliveries.delivery_id pointed at the legacy
-- queue; the delivery id is the outbox row id now (9999891 preserved
-- ids on copy and enqueue returns the outbox id), so rebind the
-- foreign key to automation_event_outbox, nulling only ids that have
-- no outbox row (dedupe-adopted deliveries).
DO $$
DECLARE c record;
BEGIN
  IF to_regclass('public.steering_connect_alert_deliveries') IS NOT NULL THEN
    FOR c IN SELECT conname FROM pg_constraint
      WHERE conrelid = 'public.steering_connect_alert_deliveries'::regclass
        AND contype = 'f'
        AND confrelid = to_regclass('public.outbound_deliveries') LOOP
      EXECUTE format('ALTER TABLE public.steering_connect_alert_deliveries DROP CONSTRAINT %I', c.conname);
    END LOOP;
    UPDATE public.steering_connect_alert_deliveries s
       SET delivery_id = NULL
     WHERE s.delivery_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.automation_event_outbox o
                        WHERE o.id = s.delivery_id);
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
      WHERE conrelid = 'public.steering_connect_alert_deliveries'::regclass
        AND contype = 'f'
        AND confrelid = 'public.automation_event_outbox'::regclass) THEN
      ALTER TABLE public.steering_connect_alert_deliveries
        ADD CONSTRAINT steering_connect_alert_deliveries_delivery_id_fkey
        FOREIGN KEY (delivery_id) REFERENCES public.automation_event_outbox (id)
        ON DELETE SET NULL;
    END IF;
  END IF;
END $$;

-- Data reset: the delivery log lives in automation_event_outbox
-- (already classified); the dropped table leaves the plan.
DO $$
DECLARE def text;
BEGIN
  IF to_regprocedure('public.data_reset_plan()') IS NOT NULL THEN
    def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
    IF position('''outbound_deliveries'', ' IN def) > 0 THEN
      def := replace(def, '''outbound_deliveries'', ', '');
      EXECUTE def;
    ELSIF position('''outbound_deliveries''' IN def) > 0 THEN
      RAISE EXCEPTION '999990 data_reset_plan: outbound_deliveries anchor shape not recognised';
    END IF;
  END IF;
END $$;

-- Drop the legacy queue itself (its fill, suppression-guard and
-- zz redirect triggers go with it; no CASCADE, so an unknown
-- dependent object fails loudly instead of being silently removed),
-- then the three trigger functions that only served it. The enqueue
-- suppression and channel-fill rules live in
-- outbound_delivery_enqueue (9999891) now.
DROP TABLE IF EXISTS public.outbound_deliveries;
DROP FUNCTION IF EXISTS public.outbound_delivery_redirect();
DROP FUNCTION IF EXISTS public.outbound_deliveries_fill();
DROP FUNCTION IF EXISTS public.outbound_suppression_guard();
