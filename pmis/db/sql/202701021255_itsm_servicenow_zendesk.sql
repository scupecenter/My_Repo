-- 202701021255_itsm_servicenow_zendesk (package 54): ServiceNow/Zendesk ticket
-- sync inside the central integration framework. No parallel link table:
-- the provider link lives on the local support ticket itself
-- (itsm_provider + itsm_external_id, unique together, itsm_custom for the
-- field-mapped values), so dedupe, state and delete all act on the one
-- support_tickets row and its existing FORCE RLS. Writes go only through
-- the definer doors below; the connection, sealed secret, test gate and
-- delete lifecycle stay the framework's (intfw_connections); events go
-- through automation_event_outbox only (automation_emit_event).
-- 999696 was free on main when checked; sorts after 9704 (support_tickets).
-- Mirror: apps/api/prisma/migrations/202701021255_itsm_servicenow_zendesk/migration.sql
SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.support_tickets
  ADD COLUMN IF NOT EXISTS itsm_provider text
    CHECK (itsm_provider IN ('servicenow', 'zendesk')),
  ADD COLUMN IF NOT EXISTS itsm_external_id text
    CHECK (char_length(itsm_external_id) BETWEEN 1 AND 200),
  ADD COLUMN IF NOT EXISTS itsm_custom jsonb NOT NULL DEFAULT '{}'::jsonb;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'support_tickets_itsm_link_pair'
                    AND conrelid = 'public.support_tickets'::regclass) THEN
    ALTER TABLE public.support_tickets
      ADD CONSTRAINT support_tickets_itsm_link_pair
      CHECK ((itsm_provider IS NULL) = (itsm_external_id IS NULL));
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS support_tickets_itsm_link_uidx
  ON public.support_tickets (itsm_provider, itsm_external_id)
  WHERE itsm_provider IS NOT NULL;

-- Apply one inbound provider ticket to the local support ticket, in sync:
-- first sight creates it (deduped on provider+external_id), later states
-- update it, resolved/closed close it in sync. Conflict decision
-- 'manual'/'keep_local' leaves an existing local ticket untouched for a
-- human. Admin settings only.
CREATE OR REPLACE FUNCTION public.itsm_link_apply(
  p_provider text, p_external_id text, p_title text, p_body text,
  p_state text, p_priority text, p_custom jsonb, p_decision text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_ticket uuid; v_ref text; v_created boolean := false;
BEGIN
  PERFORM public.arc19_caller_check('itsm_link_apply');
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_provider NOT IN ('servicenow','zendesk')
     OR p_state NOT IN ('sent','in_progress','resolved','closed')
     OR p_priority NOT IN ('P1','P2','P3','P4')
     OR p_decision NOT IN ('apply','keep_local','manual')
     OR char_length(coalesce(p_external_id, '')) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'invalid ITSM ticket' USING ERRCODE = 'check_violation'; END IF;
  SELECT id INTO v_ticket FROM public.support_tickets
   WHERE itsm_provider = p_provider AND itsm_external_id = p_external_id;
  IF v_ticket IS NULL THEN
    v_ref := 'TKT-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.support_ticket_seq')::text, 4, '0');
    INSERT INTO public.support_tickets
      (ref, title, body, category, priority, state, reporter_id, delivery_mode,
       diagnostics, itsm_provider, itsm_external_id, itsm_custom)
    VALUES (v_ref,
      left(CASE WHEN char_length(btrim(coalesce(p_title, ''))) >= 3
             THEN btrim(p_title) ELSE 'External ticket' END, 300),
      left(CASE WHEN char_length(btrim(coalesce(p_body, ''))) >= 3
             THEN btrim(p_body) ELSE 'Synced from ' || p_provider || '.' END, 20000),
      'incident', p_priority, p_state,
      '00000000-0000-0000-0000-000000000000'::uuid, 'webhook',
      jsonb_build_object('provider', p_provider, 'external_id', p_external_id,
                         'custom', coalesce(p_custom, '{}'::jsonb)),
      p_provider, p_external_id, coalesce(p_custom, '{}'::jsonb))
    ON CONFLICT (itsm_provider, itsm_external_id) WHERE itsm_provider IS NOT NULL
    DO NOTHING
    RETURNING id INTO v_ticket;
    v_created := v_ticket IS NOT NULL;
    IF v_ticket IS NULL THEN
      SELECT id INTO v_ticket FROM public.support_tickets
       WHERE itsm_provider = p_provider AND itsm_external_id = p_external_id;
    END IF;
  ELSIF p_decision = 'apply' THEN
    UPDATE public.support_tickets
       SET title = left(coalesce(nullif(btrim(p_title), ''), title), 300),
           priority = p_priority, state = p_state, updated_at = now(),
           itsm_custom = coalesce(p_custom, '{}'::jsonb),
           diagnostics = coalesce(diagnostics, '{}'::jsonb)
             || jsonb_build_object('provider', p_provider,
                  'external_id', p_external_id, 'custom', coalesce(p_custom, '{}'::jsonb))
     WHERE id = v_ticket AND state <> 'closed';
  END IF;
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
    PERFORM public.automation_emit_event('itsm', 'itsm_ticket_' || p_state,
      jsonb_build_object('provider', p_provider, 'external_id', p_external_id,
                         'ticket_id', v_ticket, 'created', v_created),
      'itsm:' || p_provider || ':' || p_external_id || ':' || p_state);
  END IF;
  PERFORM public.log_audit_write('itsm_ticket_applied', 'support_ticket', v_ticket::text, NULL,
    jsonb_build_object('provider', p_provider, 'external_id', p_external_id,
                       'ticket_id', v_ticket, 'state', p_state, 'created', v_created),
    btrim(p_reason));
  RETURN jsonb_build_object('provider', p_provider, 'external_id', p_external_id,
    'ticket_id', v_ticket, 'created', v_created, 'state', p_state);
END $$;

-- Full delete of one provider's links (point 5): the link columns are
-- cleared on the local tickets, which stay as history.
CREATE OR REPLACE FUNCTION public.itsm_links_delete(p_provider text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE removed integer;
BEGIN
  PERFORM public.arc19_caller_check('itsm_links_delete');
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_provider NOT IN ('servicenow','zendesk')
     OR p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'a provider and a reason of at least 3 characters are required'
      USING ERRCODE = 'check_violation'; END IF;
  UPDATE public.support_tickets
     SET itsm_provider = NULL, itsm_external_id = NULL,
         itsm_custom = '{}'::jsonb,
         diagnostics = CASE WHEN diagnostics IS NULL THEN NULL
                            ELSE diagnostics - 'provider' - 'external_id' - 'custom' END,
         updated_at = now()
   WHERE itsm_provider = p_provider;
  GET DIAGNOSTICS removed = ROW_COUNT;
  PERFORM public.log_audit_write('itsm_links_deleted', 'support_ticket', p_provider, NULL,
    jsonb_build_object('provider', p_provider, 'links_deleted', removed), btrim(p_reason));
  RETURN jsonb_build_object('provider', p_provider, 'deleted', true, 'links_deleted', removed);
END $$;

-- Conflict-policy input: the linked local ticket's last update (read-only).
CREATE OR REPLACE FUNCTION public.itsm_link_lookup(p_provider text, p_external_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_build_object('found', true, 'ticket_id', t.id,
      'state', t.state, 'ticket_updated_at', t.updated_at)
    FROM public.support_tickets t
    WHERE t.itsm_provider = p_provider AND t.itsm_external_id = p_external_id),
    jsonb_build_object('found', false));
END $$;

-- Outbound link record: the provider ticket created/updated/closed from
-- here is recorded on its local support ticket (created on first sight,
-- deduped on provider+external_id), audited, outbox only.
CREATE OR REPLACE FUNCTION public.itsm_link_record(
  p_provider text, p_external_id text, p_state text,
  p_title text, p_body text, p_custom jsonb, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_ticket uuid; v_ref text; v_created boolean := false;
BEGIN
  PERFORM public.arc19_caller_check('itsm_link_record');
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_provider NOT IN ('servicenow','zendesk')
     OR p_state NOT IN ('sent','in_progress','resolved','closed')
     OR char_length(coalesce(p_external_id, '')) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'invalid ITSM ticket' USING ERRCODE = 'check_violation'; END IF;
  v_ref := 'TKT-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.support_ticket_seq')::text, 4, '0');
  INSERT INTO public.support_tickets
    (ref, title, body, category, priority, state, reporter_id, delivery_mode,
     diagnostics, itsm_provider, itsm_external_id, itsm_custom)
  VALUES (v_ref,
    left(CASE WHEN char_length(btrim(coalesce(p_title, ''))) >= 3
           THEN btrim(p_title) ELSE 'External ticket' END, 300),
    left(CASE WHEN char_length(btrim(coalesce(p_body, ''))) >= 3
           THEN btrim(p_body) ELSE 'Synced from ' || p_provider || '.' END, 20000),
    'incident', 'P3', p_state,
    '00000000-0000-0000-0000-000000000000'::uuid, 'webhook',
    jsonb_build_object('provider', p_provider, 'external_id', p_external_id,
                       'custom', coalesce(p_custom, '{}'::jsonb)),
    p_provider, p_external_id, coalesce(p_custom, '{}'::jsonb))
  ON CONFLICT (itsm_provider, itsm_external_id) WHERE itsm_provider IS NOT NULL
  DO UPDATE SET state = EXCLUDED.state,
                itsm_custom = EXCLUDED.itsm_custom,
                title = left(coalesce(nullif(btrim(p_title), ''), public.support_tickets.title), 300),
                updated_at = now()
  RETURNING id, (xmax = 0) INTO v_ticket, v_created;
  PERFORM public.log_audit_write('itsm_link_recorded', 'support_ticket', v_ticket::text, NULL,
    jsonb_build_object('provider', p_provider, 'external_id', p_external_id,
                       'ticket_id', v_ticket, 'state', p_state, 'created', v_created),
    btrim(p_reason));
  RETURN jsonb_build_object('provider', p_provider, 'external_id', p_external_id,
    'ticket_id', v_ticket, 'created', v_created, 'state', p_state);
END $$;

-- Delivery log / dead-letter for every outbound operation and sync batch:
-- audit history (read-only) plus one automation_event_outbox event carrying
-- the idempotency key. Detail is a short code/counts string, never a secret
-- or payload. A 'failed' row is the visible dead-letter, retryable by
-- running sync/push again (dedupe makes the retry safe).
CREATE OR REPLACE FUNCTION public.itsm_delivery_record(
  p_provider text, p_action text, p_external_id text, p_status text,
  p_detail text, p_idempotency_key text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_provider NOT IN ('servicenow','zendesk')
     OR p_status NOT IN ('ok','failed')
     OR char_length(coalesce(p_action, '')) NOT BETWEEN 1 AND 40 THEN
    RAISE EXCEPTION 'invalid ITSM delivery' USING ERRCODE = 'check_violation'; END IF;
  PERFORM public.log_audit_write('itsm_delivery_' || p_status, 'itsm_delivery',
    p_idempotency_key, NULL,
    jsonb_build_object('provider', p_provider, 'action', p_action,
      'external_id', coalesce(p_external_id, ''), 'status', p_status,
      'detail', left(coalesce(p_detail, ''), 200),
      'idempotency_key', p_idempotency_key),
    btrim(p_reason));
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
    PERFORM public.automation_emit_event('itsm', 'itsm_delivery_' || p_status,
      jsonb_build_object('provider', p_provider, 'action', p_action,
        'external_id', coalesce(p_external_id, ''), 'status', p_status),
      p_idempotency_key || ':' || p_status);
  END IF;
  RETURN jsonb_build_object('recorded', true, 'status', p_status,
    'idempotency_key', p_idempotency_key);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'itsm_link_apply(text,text,text,text,text,text,jsonb,text,text)',
    'itsm_links_delete(text,text)',
    'itsm_link_lookup(text,text)',
    'itsm_link_record(text,text,text,text,text,jsonb,text)',
    'itsm_delivery_record(text,text,text,text,text,text,text)'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f); END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f); END IF;
  END LOOP;
END $$;

-- Data reset decision: the link columns live on support_tickets, so they
-- go with that table's existing sites-part classification (9704); the
-- connection configuration and audit history stay (KEEP, 9991). No new
-- table, so no new data-reset row.
