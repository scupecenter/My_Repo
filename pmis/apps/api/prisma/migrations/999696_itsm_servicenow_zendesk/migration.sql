-- 999696_itsm_servicenow_zendesk (package 54): ServiceNow/Zendesk ticket
-- links inside the central integration framework. One row per
-- provider+external ticket (dedupe), FK to the local support ticket,
-- FORCE RLS, writes only through the definer doors below. The connection,
-- sealed secret, test gate and delete lifecycle stay the framework's
-- (intfw_connections); this migration adds only the ticket link/apply.
-- 999696 was free on main when checked; sorts after 9704 (support_tickets).
-- Mirror: apps/api/prisma/migrations/999696_itsm_servicenow_zendesk/migration.sql
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.itsm_ticket_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL CHECK (provider IN ('servicenow','zendesk')),
  external_id text NOT NULL CHECK (char_length(external_id) BETWEEN 1 AND 200),
  ticket_id uuid REFERENCES public.support_tickets(id) ON DELETE SET NULL,
  state text NOT NULL DEFAULT 'sent'
    CHECK (state IN ('sent','in_progress','resolved','closed')),
  custom jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, external_id)
);
ALTER TABLE public.itsm_ticket_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.itsm_ticket_links FORCE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION public.itsm_ticket_links_touch() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
DROP TRIGGER IF EXISTS itsm_ticket_links_touch_trg ON public.itsm_ticket_links;
CREATE TRIGGER itsm_ticket_links_touch_trg
  BEFORE UPDATE ON public.itsm_ticket_links
  FOR EACH ROW EXECUTE FUNCTION public.itsm_ticket_links_touch();

-- Apply one inbound provider ticket to the local support ticket, in sync:
-- first sight creates it (deduped), later states update it, resolved/closed
-- close it in sync. Conflict decision 'manual' records the link and leaves
-- an existing local ticket untouched for a human. Admin settings only.
CREATE OR REPLACE FUNCTION public.itsm_link_apply(
  p_provider text, p_external_id text, p_title text, p_body text,
  p_state text, p_priority text, p_custom jsonb, p_decision text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lnk public.itsm_ticket_links%ROWTYPE; v_ticket uuid; v_ref text; v_created boolean := false;
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_provider NOT IN ('servicenow','zendesk')
     OR p_state NOT IN ('sent','in_progress','resolved','closed')
     OR p_priority NOT IN ('P1','P2','P3','P4')
     OR p_decision NOT IN ('apply','keep_local','manual')
     OR char_length(coalesce(p_external_id, '')) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'invalid ITSM ticket' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.itsm_ticket_links (provider, external_id, state, custom)
  VALUES (p_provider, p_external_id, p_state, coalesce(p_custom, '{}'::jsonb))
  ON CONFLICT (provider, external_id) DO UPDATE
    SET state = EXCLUDED.state, custom = EXCLUDED.custom
  RETURNING * INTO lnk;
  v_ticket := lnk.ticket_id;
  IF v_ticket IS NULL THEN
    v_ref := 'TKT-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.support_ticket_seq')::text, 4, '0');
    INSERT INTO public.support_tickets
      (ref, title, body, category, priority, state, reporter_id, delivery_mode, diagnostics)
    VALUES (v_ref,
      left(coalesce(nullif(btrim(p_title), ''), 'External ticket'), 300),
      left(coalesce(nullif(btrim(p_body), ''), 'Synced from ' || p_provider || '.'), 20000),
      'incident', p_priority, p_state,
      '00000000-0000-0000-0000-000000000000'::uuid, 'webhook',
      jsonb_build_object('provider', p_provider, 'external_id', p_external_id,
                         'custom', coalesce(p_custom, '{}'::jsonb)))
    RETURNING id INTO v_ticket;
    v_created := true;
    UPDATE public.itsm_ticket_links SET ticket_id = v_ticket WHERE id = lnk.id;
  ELSIF p_decision = 'apply' THEN
    UPDATE public.support_tickets
       SET title = left(coalesce(nullif(btrim(p_title), ''), title), 300),
           priority = p_priority, state = p_state, updated_at = now(),
           diagnostics = coalesce(diagnostics, '{}'::jsonb)
             || jsonb_build_object('provider', p_provider,
                  'external_id', p_external_id, 'custom', coalesce(p_custom, '{}'::jsonb))
     WHERE id = v_ticket AND state <> 'closed';
  END IF;
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
    BEGIN
      PERFORM public.automation_emit_event('itsm', 'itsm_ticket_' || p_state,
        jsonb_build_object('provider', p_provider, 'external_id', p_external_id,
                           'ticket_id', v_ticket, 'created', v_created),
        'itsm:' || p_provider || ':' || p_external_id || ':' || p_state);
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;
  PERFORM public.log_audit_write('itsm_ticket_applied', 'itsm_ticket_link', lnk.id::text, NULL,
    jsonb_build_object('provider', p_provider, 'external_id', p_external_id,
                       'ticket_id', v_ticket, 'state', p_state, 'created', v_created),
    btrim(p_reason));
  RETURN jsonb_build_object('provider', p_provider, 'external_id', p_external_id,
    'ticket_id', v_ticket, 'created', v_created, 'state', p_state);
END $$;

-- Full delete of one provider's links (point 5); local tickets stay.
CREATE OR REPLACE FUNCTION public.itsm_links_delete(p_provider text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE removed integer;
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'a reason of at least 3 characters is required' USING ERRCODE = 'check_violation'; END IF;
  DELETE FROM public.itsm_ticket_links WHERE provider = p_provider;
  GET DIAGNOSTICS removed = ROW_COUNT;
  PERFORM public.log_audit_write('itsm_links_deleted', 'itsm_ticket_link', p_provider, NULL,
    jsonb_build_object('provider', p_provider, 'links_deleted', removed), btrim(p_reason));
  RETURN jsonb_build_object('provider', p_provider, 'deleted', true, 'links_deleted', removed);
END $$;

DO $$
DECLARE f text; owner_role text;
BEGIN
  SELECT rolname INTO owner_role FROM pg_roles
   WHERE rolname IN ('sham_definer', 'pmis_definer') ORDER BY (rolname = 'sham_definer') DESC LIMIT 1;
  FOREACH f IN ARRAY ARRAY[
    'itsm_link_apply(text,text,text,text,text,text,jsonb,text,text)',
    'itsm_links_delete(text,text)'] LOOP
    IF owner_role IS NOT NULL THEN EXECUTE format('ALTER FUNCTION %s OWNER TO %I', f, owner_role); END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f); END IF;
  END LOOP;
  IF owner_role IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.itsm_ticket_links OWNER TO %I', owner_role);
  END IF;
END $$;
