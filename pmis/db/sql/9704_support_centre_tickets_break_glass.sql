-- 9704_support_centre_tickets_break_glass: Support Centre, tickets and
-- temporary break-glass access (items 124-129, decision 559).
-- Mirror: db/sql/9704_support_centre_tickets_break_glass.sql (byte-identical).
-- Builds on the existing SupportAccess delegation (0291) and the G-17/#1965
-- support surface: no parallel permission system. A break-glass grant is the
-- same time-limited delegation, additionally gated by
-- support.break_glass_enabled (off by default), a TTL cap (24h default) and a
-- mandatory ticket reference; expiry/revoke close it and emit events.
-- Tickets carry TKT-YYYY-XXXX references, P1-P4 priorities, categories,
-- scanned attachments, a secret-redacted diagnostics bundle previewed before
-- sending, states draft->sent->acknowledged->in_progress->resolved->closed,
-- and delivery by email (default) / HMAC webhook / air-gapped file / multi
-- with a dead-letter queue. Support contact details come from support.*
-- settings only, never hard-coded. The webhook secret lives sealed in
-- support_secrets (Secret Vault envelope), never in settings or responses.
-- Events support.ticket_created/sent/send_failed and
-- support.access_opened/expired/revoked go to the support_events Outbox and
-- the Automation Tower intake; no private cron. Additive, SAFE TO REPEAT.
-- 9704 sorts after 97031/9640 and before the 9997 sweep / 9998 definer patch.
SELECT set_config('app.region_ids', '*', true);

CREATE SEQUENCE IF NOT EXISTS public.support_ticket_seq;
CREATE TABLE IF NOT EXISTS public.support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref text NOT NULL UNIQUE CHECK (ref ~ '^TKT-[0-9]{4}-[0-9]{4,}$'),
  title text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 300),
  body text NOT NULL CHECK (char_length(body) BETWEEN 3 AND 20000),
  category text NOT NULL CHECK (category IN ('incident','question','access','data','performance','integration','other')),
  priority text NOT NULL CHECK (priority IN ('P1','P2','P3','P4')),
  state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','sent','acknowledged','in_progress','resolved','closed')),
  reporter_id uuid NOT NULL,
  delivery_mode text NOT NULL DEFAULT 'email' CHECK (delivery_mode IN ('email','webhook','airgapped_file','multi')),
  include_diagnostics boolean NOT NULL DEFAULT false,
  diagnostics jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
CREATE INDEX IF NOT EXISTS support_tickets_state ON public.support_tickets (state, created_at DESC);
CREATE INDEX IF NOT EXISTS support_tickets_reporter ON public.support_tickets (reporter_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.support_ticket_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES public.support_tickets(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 255),
  content_type text NOT NULL,
  size_bytes int NOT NULL CHECK (size_bytes > 0),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  scan_state text NOT NULL CHECK (scan_state = 'clean'), -- fail closed: infected/unscanned rows cannot exist
  content bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS support_attachments_ticket ON public.support_ticket_attachments (ticket_id);

CREATE TABLE IF NOT EXISTS public.support_ticket_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES public.support_tickets(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('email','webhook','airgapped_file')),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','sent','failed','dlq')),
  attempts int NOT NULL DEFAULT 0,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS support_deliveries_dlq ON public.support_ticket_deliveries (state, created_at) WHERE state IN ('failed','dlq');

CREATE TABLE IF NOT EXISTS public.support_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event text NOT NULL CHECK (event IN ('support.ticket_created','support.ticket_sent','support.ticket_send_failed','support.access_opened','support.access_expired','support.access_revoked')),
  ticket_id uuid REFERENCES public.support_tickets(id),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  dedupe_key text NOT NULL UNIQUE,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  attempts int NOT NULL DEFAULT 0,
  last_error text
);
CREATE INDEX IF NOT EXISTS support_events_due ON public.support_events (id) WHERE processed_at IS NULL;

CREATE TABLE IF NOT EXISTS public.support_break_glass (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delegation_id uuid NOT NULL UNIQUE,
  ticket_ref text,
  opened_by uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','expired','revoked')),
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz
);
CREATE INDEX IF NOT EXISTS support_break_glass_active ON public.support_break_glass (expires_at) WHERE state = 'active';

CREATE TABLE IF NOT EXISTS public.support_secrets (
  key text PRIMARY KEY,
  envelope text NOT NULL,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);


-- Mail attachments (9704): the one mail engine carries real attachments.
-- Rows are written only by mail_send_to_address_attachments in the same
-- transaction that queues the mail, and read only by the mail worker door
-- mail_outbox_attachments. Kept with mail_outbox in data reset (a log).
CREATE TABLE IF NOT EXISTS public.mail_outbox_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mail_id uuid NOT NULL REFERENCES public.mail_outbox(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 255 AND name !~ '[/\\"\r\n]'),
  content_type text NOT NULL CHECK (content_type ~ '^[a-z0-9!#$&^_.+-]+/[a-z0-9!#$&^_.+-]+$'),
  size_bytes int NOT NULL CHECK (size_bytes > 0),
  content bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mail_outbox_attachments_mail ON public.mail_outbox_attachments (mail_id, created_at, id);

-- Dual revoke (SWEEP-3490): app_grants.sql grants sham_app directly, so both app roles are
-- named together; whichever of sham_app/pmis_app exists on this install is revoked.
DO $$ DECLARE t text; app_roles text; BEGIN
  SELECT string_agg(quote_ident(rolname), ', ') INTO app_roles
    FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app');
  FOREACH t IN ARRAY ARRAY['support_tickets','support_ticket_attachments','support_ticket_deliveries','support_events','support_break_glass','support_secrets','mail_outbox_attachments'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
    EXECUTE format('GRANT SELECT, UPDATE, DELETE ON public.%I TO pmis_reset_owner', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    IF app_roles IS NOT NULL THEN EXECUTE format('REVOKE ALL ON public.%I FROM %s', t, app_roles); END IF;
  END LOOP;
END $$;
GRANT USAGE, SELECT ON SEQUENCE public.support_ticket_seq TO pmis_definer;

INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('support.company_name', '""'::jsonb, 'Support company name shown in the Support Centre. From settings, never hard-coded.', now()),
  ('support.company_email', '""'::jsonb, 'Support email tickets are delivered to by default.', now()),
  ('support.company_phone', '""'::jsonb, 'Support phone shown in the Support Centre.', now()),
  ('support.company_whatsapp', '""'::jsonb, 'Support WhatsApp number shown in the Support Centre.', now()),
  ('support.working_hours', '""'::jsonb, 'Support working hours shown in the Support Centre.', now()),
  ('support.portal_url', '""'::jsonb, 'Support portal URL shown in the Support Centre.', now()),
  ('support.emergency_note', '""'::jsonb, 'Emergency note shown in the Support Centre.', now()),
  ('support.ticketing_enabled', 'false'::jsonb, 'Support ticketing switch. Off by default.', now()),
  ('support.delivery_mode', '"email"'::jsonb, 'Ticket delivery: email (default), webhook, airgapped_file or multi.', now()),
  ('support.webhook_url', '""'::jsonb, 'HTTPS webhook URL for ticket delivery (HMAC-signed).', now()),
  ('support.allowed_roles_to_open_ticket', '[]'::jsonb, 'Role codes allowed to open a support ticket. Empty means System Admin only.', now()),
  ('support.include_diagnostics_default', 'false'::jsonb, 'Include the redacted diagnostics bundle by default (previewed before sending).', now()),
  ('support.max_attachment_mb', '10'::jsonb, 'Maximum support-ticket attachment size in MB.', now()),
  ('support.redact_extra_patterns', '[]'::jsonb, 'Extra regex patterns redacted from diagnostics before preview/send.', now()),
  ('support.break_glass_enabled', 'false'::jsonb, 'Temporary break-glass support access switch. Off by default.', now()),
  ('support.break_glass_max_ttl_hours', '24'::jsonb, 'Maximum break-glass TTL in hours (default 24).', now()),
  ('support.break_glass_allowed_rights', '[]'::jsonb, 'Rights a break-glass grant may carry (allowlist, folded from #4418). Empty refuses every break-glass grant.', now()),
  ('support.break_glass_require_ticket_ref', 'true'::jsonb, 'A break-glass grant requires a support ticket reference.', now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('support.company_name', 'support', 'text', '""'::jsonb, 'admin_save_setting', '/admin/settings/security/support-centre', 'Support company name shown in the Support Centre. From settings, never hard-coded.', 'settings registry support key (9704)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"text","section":"security/support-centre","label_en":"support.company_name","label_ar":"support.company_name"}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/security/support-centre","en":"Support Centre","ar":"مركز الدعم"},{"surface":"api","route":"support-centre","en":"Support tickets and break-glass","ar":"تذاكر الدعم والوصول المؤقت"}]'::jsonb),
  ('support.company_email', 'support', 'text', '""'::jsonb, 'admin_save_setting', '/admin/settings/security/support-centre', 'Support email tickets are delivered to by default.', 'settings registry support key (9704)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"text","section":"security/support-centre","label_en":"support.company_email","label_ar":"support.company_email"}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/security/support-centre","en":"Support Centre","ar":"مركز الدعم"},{"surface":"api","route":"support-centre","en":"Support tickets and break-glass","ar":"تذاكر الدعم والوصول المؤقت"}]'::jsonb),
  ('support.company_phone', 'support', 'text', '""'::jsonb, 'admin_save_setting', '/admin/settings/security/support-centre', 'Support phone shown in the Support Centre.', 'settings registry support key (9704)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"text","section":"security/support-centre","label_en":"support.company_phone","label_ar":"support.company_phone"}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/security/support-centre","en":"Support Centre","ar":"مركز الدعم"},{"surface":"api","route":"support-centre","en":"Support tickets and break-glass","ar":"تذاكر الدعم والوصول المؤقت"}]'::jsonb),
  ('support.company_whatsapp', 'support', 'text', '""'::jsonb, 'admin_save_setting', '/admin/settings/security/support-centre', 'Support WhatsApp number shown in the Support Centre.', 'settings registry support key (9704)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"text","section":"security/support-centre","label_en":"support.company_whatsapp","label_ar":"support.company_whatsapp"}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/security/support-centre","en":"Support Centre","ar":"مركز الدعم"},{"surface":"api","route":"support-centre","en":"Support tickets and break-glass","ar":"تذاكر الدعم والوصول المؤقت"}]'::jsonb),
  ('support.working_hours', 'support', 'text', '""'::jsonb, 'admin_save_setting', '/admin/settings/security/support-centre', 'Support working hours shown in the Support Centre.', 'settings registry support key (9704)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"text","section":"security/support-centre","label_en":"support.working_hours","label_ar":"support.working_hours"}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/security/support-centre","en":"Support Centre","ar":"مركز الدعم"},{"surface":"api","route":"support-centre","en":"Support tickets and break-glass","ar":"تذاكر الدعم والوصول المؤقت"}]'::jsonb),
  ('support.portal_url', 'support', 'text', '""'::jsonb, 'admin_save_setting', '/admin/settings/security/support-centre', 'Support portal URL shown in the Support Centre.', 'settings registry support key (9704)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"text","section":"security/support-centre","label_en":"support.portal_url","label_ar":"support.portal_url"}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/security/support-centre","en":"Support Centre","ar":"مركز الدعم"},{"surface":"api","route":"support-centre","en":"Support tickets and break-glass","ar":"تذاكر الدعم والوصول المؤقت"}]'::jsonb),
  ('support.emergency_note', 'support', 'text', '""'::jsonb, 'admin_save_setting', '/admin/settings/security/support-centre', 'Emergency note shown in the Support Centre.', 'settings registry support key (9704)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"text","section":"security/support-centre","label_en":"support.emergency_note","label_ar":"support.emergency_note"}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/security/support-centre","en":"Support Centre","ar":"مركز الدعم"},{"surface":"api","route":"support-centre","en":"Support tickets and break-glass","ar":"تذاكر الدعم والوصول المؤقت"}]'::jsonb),
  ('support.ticketing_enabled', 'support', 'bool', 'false'::jsonb, 'admin_save_setting', '/admin/settings/security/support-centre', 'Support ticketing switch. Off by default.', 'settings registry support key (9704)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"bool","section":"security/support-centre","label_en":"support.ticketing_enabled","label_ar":"support.ticketing_enabled"}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/security/support-centre","en":"Support Centre","ar":"مركز الدعم"},{"surface":"api","route":"support-centre","en":"Support tickets and break-glass","ar":"تذاكر الدعم والوصول المؤقت"}]'::jsonb),
  ('support.delivery_mode', 'support', 'text', '"email"'::jsonb, 'admin_save_setting', '/admin/settings/security/support-centre', 'Ticket delivery: email (default), webhook, airgapped_file or multi.', 'settings registry support key (9704)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"text","section":"security/support-centre","label_en":"support.delivery_mode","label_ar":"support.delivery_mode"}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/security/support-centre","en":"Support Centre","ar":"مركز الدعم"},{"surface":"api","route":"support-centre","en":"Support tickets and break-glass","ar":"تذاكر الدعم والوصول المؤقت"}]'::jsonb),
  ('support.webhook_url', 'support', 'text', '""'::jsonb, 'admin_save_setting', '/admin/settings/security/support-centre', 'HTTPS webhook URL for ticket delivery (HMAC-signed).', 'settings registry support key (9704)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"text","section":"security/support-centre","label_en":"support.webhook_url","label_ar":"support.webhook_url"}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/security/support-centre","en":"Support Centre","ar":"مركز الدعم"},{"surface":"api","route":"support-centre","en":"Support tickets and break-glass","ar":"تذاكر الدعم والوصول المؤقت"}]'::jsonb),
  ('support.allowed_roles_to_open_ticket', 'support', 'array', '[]'::jsonb, 'admin_save_setting', '/admin/settings/security/support-centre', 'Role codes allowed to open a support ticket. Empty means System Admin only.', 'settings registry support key (9704)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"array","section":"security/support-centre","label_en":"support.allowed_roles_to_open_ticket","label_ar":"support.allowed_roles_to_open_ticket"}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/security/support-centre","en":"Support Centre","ar":"مركز الدعم"},{"surface":"api","route":"support-centre","en":"Support tickets and break-glass","ar":"تذاكر الدعم والوصول المؤقت"}]'::jsonb),
  ('support.include_diagnostics_default', 'support', 'bool', 'false'::jsonb, 'admin_save_setting', '/admin/settings/security/support-centre', 'Include the redacted diagnostics bundle by default (previewed before sending).', 'settings registry support key (9704)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"bool","section":"security/support-centre","label_en":"support.include_diagnostics_default","label_ar":"support.include_diagnostics_default"}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/security/support-centre","en":"Support Centre","ar":"مركز الدعم"},{"surface":"api","route":"support-centre","en":"Support tickets and break-glass","ar":"تذاكر الدعم والوصول المؤقت"}]'::jsonb),
  ('support.max_attachment_mb', 'support', 'int', '10'::jsonb, 'admin_save_setting', '/admin/settings/security/support-centre', 'Maximum support-ticket attachment size in MB.', 'settings registry support key (9704)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"int","section":"security/support-centre","label_en":"support.max_attachment_mb","label_ar":"support.max_attachment_mb"}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/security/support-centre","en":"Support Centre","ar":"مركز الدعم"},{"surface":"api","route":"support-centre","en":"Support tickets and break-glass","ar":"تذاكر الدعم والوصول المؤقت"}]'::jsonb),
  ('support.redact_extra_patterns', 'support', 'array', '[]'::jsonb, 'admin_save_setting', '/admin/settings/security/support-centre', 'Extra regex patterns redacted from diagnostics before preview/send.', 'settings registry support key (9704)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"array","section":"security/support-centre","label_en":"support.redact_extra_patterns","label_ar":"support.redact_extra_patterns"}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/security/support-centre","en":"Support Centre","ar":"مركز الدعم"},{"surface":"api","route":"support-centre","en":"Support tickets and break-glass","ar":"تذاكر الدعم والوصول المؤقت"}]'::jsonb),
  ('support.break_glass_enabled', 'support', 'bool', 'false'::jsonb, 'admin_save_setting', '/admin/settings/security/support-centre', 'Temporary break-glass support access switch. Off by default.', 'settings registry support key (9704)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"bool","section":"security/support-centre","label_en":"support.break_glass_enabled","label_ar":"support.break_glass_enabled"}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/security/support-centre","en":"Support Centre","ar":"مركز الدعم"},{"surface":"api","route":"support-centre","en":"Support tickets and break-glass","ar":"تذاكر الدعم والوصول المؤقت"}]'::jsonb),
  ('support.break_glass_max_ttl_hours', 'support', 'int', '24'::jsonb, 'admin_save_setting', '/admin/settings/security/support-centre', 'Maximum break-glass TTL in hours (default 24).', 'settings registry support key (9704)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"int","section":"security/support-centre","label_en":"support.break_glass_max_ttl_hours","label_ar":"support.break_glass_max_ttl_hours"}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/security/support-centre","en":"Support Centre","ar":"مركز الدعم"},{"surface":"api","route":"support-centre","en":"Support tickets and break-glass","ar":"تذاكر الدعم والوصول المؤقت"}]'::jsonb),
  ('support.break_glass_allowed_rights', 'support', 'array', '[]'::jsonb, 'admin_save_setting', '/admin/settings/security/support-centre', 'Rights a break-glass grant may carry (allowlist). Empty refuses every break-glass grant.', 'settings registry support key (9704)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"array","section":"security/support-centre","label_en":"support.break_glass_allowed_rights","label_ar":"support.break_glass_allowed_rights"}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/security/support-centre","en":"Support Centre","ar":"مركز الدعم"},{"surface":"api","route":"support-centre","en":"Support tickets and break-glass","ar":"تذاكر الدعم والوصول المؤقت"}]'::jsonb),
  ('support.break_glass_require_ticket_ref', 'support', 'bool', 'true'::jsonb, 'admin_save_setting', '/admin/settings/security/support-centre', 'A break-glass grant requires a support ticket reference.', 'settings registry support key (9704)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"bool","section":"security/support-centre","label_en":"support.break_glass_require_ticket_ref","label_ar":"support.break_glass_require_ticket_ref"}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/security/support-centre","en":"Support Centre","ar":"مركز الدعم"},{"surface":"api","route":"support-centre","en":"Support tickets and break-glass","ar":"تذاكر الدعم والوصول المؤقت"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.support_setting(p_key text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT value FROM public.settings WHERE key = p_key
$$;

-- Who may open a ticket: a System Admin, or an active assignment whose role
-- code is listed in support.allowed_roles_to_open_ticket. Nobody else (403).
CREATE OR REPLACE FUNCTION public.support_actor_may_open() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); allowed jsonb := coalesce(public.support_setting('support.allowed_roles_to_open_ticket'), '[]'::jsonb);
BEGIN
  IF a IS NULL THEN RETURN false; END IF;
  IF coalesce(public.app_actor_is_system_admin(), false) THEN RETURN true; END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.user_role_assignments ura JOIN public.roles r ON r.id = ura.role_id
    WHERE ura.user_id = a AND ura.valid_from <= now() AND (ura.valid_to IS NULL OR ura.valid_to > now())
      AND allowed ? r.code);
END $$;

CREATE OR REPLACE FUNCTION public.support_emit(p_event text, p_ticket uuid, p_payload jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_dedupe text := p_event || ':' || coalesce(p_ticket::text, '-') || ':' || md5(coalesce(p_payload, '{}'::jsonb)::text); -- deterministic dedup: no timestamp, no randomness; the same event for the same ticket with the same payload is one Outbox row
  v_id bigint;
BEGIN
  INSERT INTO public.support_events (event, ticket_id, payload, dedupe_key) VALUES (p_event, p_ticket, coalesce(p_payload, '{}'::jsonb), v_dedupe)
  ON CONFLICT (dedupe_key) DO NOTHING RETURNING id INTO v_id;
  -- Deliver to the one Automation intake now (correct jsonb-subject signature;
  -- event codes are underscore form there); success marks the Outbox row
  -- processed, failure leaves it for support_events_consume to retry.
  IF v_id IS NOT NULL AND to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
    BEGIN
      PERFORM public.automation_emit_event('support', replace(p_event, '.', '_'),
        coalesce(p_payload, '{}'::jsonb) || jsonb_build_object('ticket_id', p_ticket, 'event', p_event), v_dedupe);
      UPDATE public.support_events SET processed_at = now(), attempts = attempts + 1 WHERE id = v_id AND processed_at IS NULL;
    EXCEPTION WHEN OTHERS THEN
      UPDATE public.support_events SET attempts = attempts + 1, last_error = left(SQLERRM, 500) WHERE id = v_id;
    END;
  END IF;
END $$;

-- Outbox consumer: retry unprocessed support_events into the Automation
-- intake and stamp processed_at only on success (attempts/last_error on
-- failure). Called opportunistically by the API on config read; no cron.
CREATE OR REPLACE FUNCTION public.support_events_consume(p_limit int) RETURNS int
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record; n int := 0;
BEGIN
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NULL THEN RETURN 0; END IF;
  FOR r IN SELECT * FROM public.support_events WHERE processed_at IS NULL ORDER BY id
           LIMIT least(greatest(coalesce(p_limit, 100), 1), 500) FOR UPDATE SKIP LOCKED LOOP
    BEGIN
      PERFORM public.automation_emit_event('support', replace(r.event, '.', '_'),
        r.payload || jsonb_build_object('ticket_id', r.ticket_id, 'event', r.event), r.dedupe_key);
      UPDATE public.support_events SET processed_at = now(), attempts = attempts + 1, last_error = NULL WHERE id = r.id AND processed_at IS NULL;
      n := n + 1;
    EXCEPTION WHEN OTHERS THEN
      UPDATE public.support_events SET attempts = attempts + 1, last_error = left(SQLERRM, 500) WHERE id = r.id;
    END;
  END LOOP;
  RETURN n;
END $$;

-- Public-to-the-caller config: contact details from settings, switches, and
-- whether THIS caller may open a ticket. No secret ever leaves through here.
CREATE OR REPLACE FUNCTION public.support_centre_config() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'company_name', coalesce(public.support_setting('support.company_name'), '""'::jsonb),
    'company_email', coalesce(public.support_setting('support.company_email'), '""'::jsonb),
    'company_phone', coalesce(public.support_setting('support.company_phone'), '""'::jsonb),
    'company_whatsapp', coalesce(public.support_setting('support.company_whatsapp'), '""'::jsonb),
    'working_hours', coalesce(public.support_setting('support.working_hours'), '""'::jsonb),
    'portal_url', coalesce(public.support_setting('support.portal_url'), '""'::jsonb),
    'emergency_note', coalesce(public.support_setting('support.emergency_note'), '""'::jsonb),
    'ticketing_enabled', coalesce((public.support_setting('support.ticketing_enabled'))::boolean, false),
    'delivery_mode', coalesce(public.support_setting('support.delivery_mode'), '"email"'::jsonb),
    'include_diagnostics_default', coalesce((public.support_setting('support.include_diagnostics_default'))::boolean, false),
    'max_attachment_mb', coalesce((public.support_setting('support.max_attachment_mb'))::int, 10),
    'can_open_ticket', public.support_actor_may_open(),
    'is_system_admin', coalesce(public.app_actor_is_system_admin(), false));
END $$;

CREATE OR REPLACE FUNCTION public.support_ticket_json(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.support_tickets%ROWTYPE;
BEGIN
  SELECT * INTO t FROM public.support_tickets WHERE id = p_id;
  IF t.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT (coalesce(public.app_actor_is_system_admin(), false) OR t.reporter_id = public.app_actor()) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This ticket is not visible to you.'));
  END IF;
  RETURN jsonb_build_object('id', t.id, 'ref', t.ref, 'title', t.title, 'body', t.body, 'category', t.category,
    'priority', t.priority, 'state', t.state, 'reporter_id', t.reporter_id, 'delivery_mode', t.delivery_mode,
    'include_diagnostics', t.include_diagnostics, 'diagnostics', t.diagnostics,
    'created_at', t.created_at, 'updated_at', t.updated_at, 'sent_at', t.sent_at,
    'attachments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'content_type', a.content_type,
      'size_bytes', a.size_bytes, 'sha256', a.sha256, 'scan_state', a.scan_state) ORDER BY a.created_at)
      FROM public.support_ticket_attachments a WHERE a.ticket_id = t.id), '[]'::jsonb),
    'deliveries', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'channel', d.channel, 'state', d.state,
      'attempts', d.attempts, 'last_error', d.last_error) ORDER BY d.created_at)
      FROM public.support_ticket_deliveries d WHERE d.ticket_id = t.id), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.support_ticket_create(p_title text, p_body text, p_category text, p_priority text,
  p_delivery_mode text, p_include_diagnostics boolean, p_diagnostics jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_id uuid; v_ref text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce((public.support_setting('support.ticketing_enabled'))::boolean, false) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Support ticketing is switched off (support.ticketing_enabled).'));
  END IF;
  IF NOT public.support_actor_may_open() THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Your role may not open a support ticket.'));
  END IF;
  v_ref := 'TKT-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.support_ticket_seq')::text, 4, '0');
  INSERT INTO public.support_tickets (ref, title, body, category, priority, reporter_id, delivery_mode, include_diagnostics, diagnostics)
  VALUES (v_ref, p_title, p_body, p_category, p_priority, public.app_actor(),
          coalesce(p_delivery_mode, (public.support_setting('support.delivery_mode')) #>> '{}', 'email'),
          coalesce(p_include_diagnostics, false), CASE WHEN coalesce(p_include_diagnostics, false) THEN p_diagnostics END)
  RETURNING id INTO v_id;
  PERFORM public.support_emit('support.ticket_created', v_id, jsonb_build_object('ref', v_ref, 'priority', p_priority, 'category', p_category));
  PERFORM public.log_audit_write('support_ticket_created', 'support_ticket', v_id::text, NULL,
    jsonb_build_object('ref', v_ref, 'priority', p_priority, 'category', p_category), coalesce(nullif(btrim(p_reason), ''), 'Support ticket opened'));
  RETURN public.support_ticket_json(v_id);
END $$;

CREATE OR REPLACE FUNCTION public.support_ticket_attach(p_ticket uuid, p_name text, p_content_type text,
  p_sha256 text, p_scan_state text, p_content bytea) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.support_tickets%ROWTYPE; v_id uuid; v_max int := coalesce((public.support_setting('support.max_attachment_mb'))::int, 10);
BEGIN
  SELECT * INTO t FROM public.support_tickets WHERE id = p_ticket;
  IF t.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT (coalesce(public.app_actor_is_system_admin(), false) OR t.reporter_id = public.app_actor()) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This ticket is not visible to you.'));
  END IF;
  IF t.state <> 'draft' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Attachments are added while the ticket is a draft.')); END IF;
  IF octet_length(p_content) > v_max * 1024 * 1024 THEN
    PERFORM public.wfe_err1('/attachment', 'invalid', 'The attachment exceeds support.max_attachment_mb.');
  END IF;
  IF p_scan_state <> 'clean' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a virus-scan-clean attachment is stored; unscanned/infected attachments are refused (fail closed).')); END IF;
  INSERT INTO public.support_ticket_attachments (ticket_id, name, content_type, size_bytes, sha256, scan_state, content)
  VALUES (p_ticket, p_name, p_content_type, octet_length(p_content), p_sha256, p_scan_state, p_content) RETURNING id INTO v_id;
  RETURN jsonb_build_object('id', v_id, 'ticket_id', p_ticket, 'name', p_name, 'scan_state', p_scan_state);
END $$;

-- Attachment bytes for delivery (webhook/air-gapped file): same visibility
-- gate as support_ticket_json; content travels base64 so a delivered ticket
-- actually carries its attachments.
CREATE OR REPLACE FUNCTION public.support_ticket_attachments_payload(p_ticket uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.support_tickets%ROWTYPE;
BEGIN
  SELECT * INTO t FROM public.support_tickets WHERE id = p_ticket;
  IF t.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT (coalesce(public.app_actor_is_system_admin(), false) OR t.reporter_id = public.app_actor()) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This ticket is not visible to you.'));
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'content_type', a.content_type,
      'size_bytes', a.size_bytes, 'sha256', a.sha256, 'scan_state', a.scan_state,
      'content_base64', encode(a.content, 'base64')) ORDER BY a.created_at)
    FROM public.support_ticket_attachments a WHERE a.ticket_id = t.id), '[]'::jsonb);
END $$;

-- State machine: draft->sent->acknowledged->in_progress->resolved->closed,
-- plus resolved->in_progress (reopen). Anything else is refused.
CREATE OR REPLACE FUNCTION public.support_ticket_transition(p_ticket uuid, p_to text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.support_tickets%ROWTYPE; ok boolean;
BEGIN
  SELECT * INTO t FROM public.support_tickets WHERE id = p_ticket FOR UPDATE;
  IF t.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT (coalesce(public.app_actor_is_system_admin(), false) OR t.reporter_id = public.app_actor()) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This ticket is not visible to you.'));
  END IF;
  ok := (t.state, p_to) IN (('draft','sent'), ('sent','acknowledged'), ('acknowledged','in_progress'),
                            ('in_progress','resolved'), ('resolved','closed'), ('resolved','in_progress'));
  IF NOT ok THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A ticket cannot move from ' || t.state || ' to ' || p_to || '.')); END IF;
  UPDATE public.support_tickets SET state = p_to, updated_at = now(),
    sent_at = CASE WHEN p_to = 'sent' THEN now() ELSE sent_at END WHERE id = p_ticket;
  PERFORM public.log_audit_write('support_ticket_' || p_to, 'support_ticket', p_ticket::text,
    jsonb_build_object('state', t.state), jsonb_build_object('state', p_to, 'ref', t.ref),
    coalesce(nullif(btrim(p_reason), ''), 'Support ticket state change'));
  RETURN public.support_ticket_json(p_ticket);
END $$;

CREATE OR REPLACE FUNCTION public.support_ticket_list(p_limit int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(public.support_ticket_json(t.id) ORDER BY t.created_at DESC) FROM (
    SELECT id, created_at FROM public.support_tickets
    WHERE coalesce(public.app_actor_is_system_admin(), false) OR reporter_id = public.app_actor()
    ORDER BY created_at DESC LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)) t), '[]'::jsonb);
END $$;

-- Delivery bookkeeping (API performs email/webhook/file; this records the
-- outcome, drives the DLQ after 3 attempts and emits sent/send_failed).
CREATE OR REPLACE FUNCTION public.support_delivery_record(p_ticket uuid, p_channel text, p_ok boolean, p_error text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d public.support_ticket_deliveries%ROWTYPE; v_state text;
BEGIN
  SELECT * INTO d FROM public.support_ticket_deliveries
   WHERE ticket_id = p_ticket AND channel = p_channel AND state IN ('pending','failed') ORDER BY created_at LIMIT 1 FOR UPDATE;
  IF d.id IS NULL THEN
    INSERT INTO public.support_ticket_deliveries (ticket_id, channel) VALUES (p_ticket, p_channel) RETURNING * INTO d;
  END IF;
  v_state := CASE WHEN p_ok THEN 'sent' WHEN d.attempts + 1 >= 3 THEN 'dlq' ELSE 'failed' END;
  UPDATE public.support_ticket_deliveries SET state = v_state, attempts = attempts + 1,
    last_error = CASE WHEN p_ok THEN NULL ELSE left(p_error, 1000) END, updated_at = now() WHERE id = d.id;
  PERFORM public.support_emit(CASE WHEN p_ok THEN 'support.ticket_sent' ELSE 'support.ticket_send_failed' END, p_ticket,
    jsonb_build_object('channel', p_channel, 'delivery_state', v_state, 'attempts', d.attempts + 1));
  RETURN jsonb_build_object('id', d.id, 'ticket_id', p_ticket, 'channel', p_channel, 'state', v_state, 'attempts', d.attempts + 1);
END $$;

-- Break-glass gate over the existing 0291 delegation: switch, TTL cap and
-- ticket reference are checked here before the API calls idm_delegate.
CREATE OR REPLACE FUNCTION public.support_break_glass_check(p_hours int, p_ticket_ref text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_max int := coalesce((public.support_setting('support.break_glass_max_ttl_hours'))::int, 24);
BEGIN
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin opens break-glass support access.'));
  END IF;
  IF NOT coalesce((public.support_setting('support.break_glass_enabled'))::boolean, false) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Break-glass support access is switched off (support.break_glass_enabled).'));
  END IF;
  IF p_hours IS NULL OR p_hours < 1 OR p_hours > v_max THEN
    PERFORM public.wfe_err1('/hours', 'invalid', 'Break-glass TTL is 1 to support.break_glass_max_ttl_hours hours.');
  END IF;
  IF coalesce((public.support_setting('support.break_glass_require_ticket_ref'))::boolean, true)
     AND (p_ticket_ref IS NULL OR p_ticket_ref !~ '^TKT-[0-9]{4}-[0-9]{4,}$') THEN
    PERFORM public.wfe_err1('/ticket_ref', 'required', 'A break-glass grant requires a TKT-YYYY-XXXX ticket reference.');
  END IF;
  RETURN jsonb_build_object('ok', true, 'max_ttl_hours', v_max);
END $$;

CREATE OR REPLACE FUNCTION public.support_break_glass_open(p_delegation uuid, p_ticket_ref text, p_expires timestamptz, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.support_break_glass (delegation_id, ticket_ref, opened_by, expires_at, reason)
  VALUES (p_delegation, p_ticket_ref, public.app_actor(), p_expires, p_reason) RETURNING id INTO v_id;
  PERFORM public.support_emit('support.access_opened', NULL,
    jsonb_build_object('break_glass_id', v_id, 'delegation_id', p_delegation, 'ticket_ref', p_ticket_ref, 'expires_at', p_expires));
  PERFORM public.log_audit_write('support_access_opened', 'support_break_glass', v_id::text, NULL,
    jsonb_build_object('ticket_ref', p_ticket_ref, 'expires_at', p_expires), p_reason);
  RETURN jsonb_build_object('id', v_id, 'delegation_id', p_delegation, 'ticket_ref', p_ticket_ref, 'expires_at', p_expires, 'state', 'active');
END $$;

-- Close expired/revoked break-glass rows and emit access_expired/revoked.
-- Called by the API on read/grant (no private cron; TTL itself is enforced by
-- the delegation valid_to, this is the record + event).
CREATE OR REPLACE FUNCTION public.support_break_glass_sweep() RETURNS int
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record; n int := 0;
BEGIN
  FOR r IN SELECT bg.*, d.revoked FROM public.support_break_glass bg
           LEFT JOIN public.delegations d ON d.id = bg.delegation_id
           WHERE bg.state = 'active' AND (bg.expires_at <= now() OR coalesce(d.revoked, false)) LOOP
    UPDATE public.support_break_glass SET state = CASE WHEN r.revoked THEN 'revoked' ELSE 'expired' END, closed_at = now() WHERE id = r.id;
    PERFORM public.support_emit(CASE WHEN r.revoked THEN 'support.access_revoked' ELSE 'support.access_expired' END, NULL,
      jsonb_build_object('break_glass_id', r.id, 'delegation_id', r.delegation_id, 'ticket_ref', r.ticket_ref));
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.support_secret_set(p_key text, p_envelope text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin sets support secrets.'));
  END IF;
  INSERT INTO public.support_secrets (key, envelope, updated_by, updated_at) VALUES (p_key, p_envelope, public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET envelope = EXCLUDED.envelope, updated_by = EXCLUDED.updated_by, updated_at = now();
END $$;

CREATE OR REPLACE FUNCTION public.support_secret_get(p_key text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT envelope INTO v FROM public.support_secrets WHERE key = p_key;
  RETURN v;
END $$;


-- Queue one mail with its attachments atomically: the existing
-- mail_send_to_address door queues (dedup key honoured — a dedup hit queues
-- nothing and keeps the first mail's attachments), then the attachment rows
-- land in the same transaction, so a queued mail never lacks its files and a
-- rolled-back caller queues neither.
CREATE OR REPLACE FUNCTION public.mail_send_to_address_attachments(p_kind text, p_to text, p_subject text, p_body text,
  p_dedup text, p_sensitive boolean, p_attachments jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_id uuid; a jsonb; v_content bytea;
BEGIN
  IF p_attachments IS NULL OR jsonb_typeof(p_attachments) <> 'array'
     OR jsonb_array_length(p_attachments) < 1 OR jsonb_array_length(p_attachments) > 20 THEN
    RAISE EXCEPTION 'mail attachments: 1 to 20 attachments are required' USING ERRCODE = 'check_violation';
  END IF;
  v_id := public.mail_send_to_address(p_kind, p_to, p_subject, p_body, p_dedup, p_sensitive);
  IF v_id IS NULL THEN RETURN NULL; END IF; -- dedup hit: the first queued mail already carries them
  FOR a IN SELECT value FROM jsonb_array_elements(p_attachments) LOOP
    IF coalesce(a ->> 'name', '') = '' OR coalesce(a ->> 'content_type', '') = '' OR coalesce(a ->> 'content_base64', '') = '' THEN
      RAISE EXCEPTION 'mail attachments: name, content_type and content_base64 are required' USING ERRCODE = 'check_violation';
    END IF;
    v_content := decode(a ->> 'content_base64', 'base64');
    INSERT INTO public.mail_outbox_attachments (mail_id, name, content_type, size_bytes, content)
    VALUES (v_id, a ->> 'name', lower(a ->> 'content_type'), octet_length(v_content), v_content);
  END LOOP;
  RETURN v_id;
END $$;

-- The mail worker's attachment read: no actor (the signed mail_send job) or a
-- System Admin (the in-request test mail) only; a plain signed-in user can
-- never read another mail's files by id.
CREATE OR REPLACE FUNCTION public.mail_outbox_attachments(p_mail uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NOT NULL AND NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    RAISE EXCEPTION 'mail attachments are read by the mail worker only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('name', x.name, 'content_type', x.content_type,
      'size_bytes', x.size_bytes, 'content_base64', encode(x.content, 'base64')) ORDER BY x.created_at, x.id)
    FROM public.mail_outbox_attachments x WHERE x.mail_id = p_mail), '[]'::jsonb);
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.support_setting(text)', 'public.support_actor_may_open()', 'public.support_emit(text, uuid, jsonb)',
    'public.support_centre_config()', 'public.support_ticket_json(uuid)',
    'public.support_ticket_create(text, text, text, text, text, boolean, jsonb, text)',
    'public.support_ticket_attach(uuid, text, text, text, text, bytea)', 'public.support_ticket_attachments_payload(uuid)', 'public.support_events_consume(int)',
    'public.support_ticket_transition(uuid, text, text)', 'public.support_ticket_list(int)',
    'public.support_delivery_record(uuid, text, boolean, text)',
    'public.support_break_glass_check(int, text)', 'public.support_break_glass_open(uuid, text, timestamptz, text)',
    'public.support_break_glass_sweep()', 'public.support_secret_set(text, text)', 'public.support_secret_get(text)',
    'public.mail_send_to_address_attachments(text, text, text, text, text, boolean, jsonb)', 'public.mail_outbox_attachments(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f); END IF;
  END LOOP;
END $$;

DO $$ BEGIN
  IF to_regclass('public.audit_log') IS NOT NULL THEN
    INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
    VALUES ('support_centre_applied', 'workflow', NULL, jsonb_build_object('migration', 9704), 'Support Centre, tickets and break-glass (migration 9704, items 124-129).');
  END IF;
END $$;

-- Data reset coverage (0152): support tickets and their attachments, deliveries
-- and events are operational records deleted with the sites part (the
-- support_cases precedent, 9965); break-glass grants are security evidence and
-- the sealed webhook secret is configuration, both KEEP. The plan patch and
-- the delete order (children before parents) are idempotent.
DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''support_tickets''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the baseline_entries anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ', (''support_ticket_attachments'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''support_ticket_deliveries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''support_events'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''support_tickets'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''support_break_glass'', ''keep'', NULL, ''''''{}''''::text[]''), (''support_secrets'', ''keep'', NULL, ''''''{}''''::text[]''), (''mail_outbox_attachments'', ''keep'', NULL, ''''''{}''''::text[]'')');
  END IF;
END $$;
DO $$
DECLARE r record; def text; hit int := 0; marker text := '''baseline_entries'', ''baseline_versions'',';
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position(marker IN def) > 0 THEN
      hit := hit + 1;
      IF position('''support_ticket_attachments''' IN def) = 0 THEN
        EXECUTE replace(def, marker, '''support_ticket_attachments'', ''support_ticket_deliveries'', ''support_events'', ''support_tickets'', ' || marker);
      END IF;
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: the delete-order anchor was not found'; END IF;
END $$;
