-- 999684_support_center_tickets: Support Center, tickets and break-glass
-- (items 118-129, carrier 2, stacked on 999673). Builds on the existing
-- support access (0291 SupportAccess.tsx + delegation grants: off by
-- default, step-up, TTL, instant revoke, audit) without duplicating it, and
-- supersedes the unmerged #1965 ticket draft (3400) with the full state
-- machine draft->sent->acknowledged->in_progress->resolved->closed,
-- TKT-YYYY-XXXX references, P1-P4 priorities, scanned attachments,
-- redacted diagnostics previewed before sending, and delivery by email
-- (default, mail outbox), webhook (TLS + HMAC, secret in the vault),
-- air-gapped file or multi. Events go to the automation intake / outbox;
-- no private cron. Sensitive switches are off by default.
-- Mirror: db/sql/999684_support_center_tickets.sql (kept byte-identical).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('support.company_name', '""'::jsonb, 'Support Center (999684). Changed only through the settings-engine door.', now()),
  ('support.email', '""'::jsonb, 'Support Center (999684). Changed only through the settings-engine door.', now()),
  ('support.phone', '""'::jsonb, 'Support Center (999684). Changed only through the settings-engine door.', now()),
  ('support.whatsapp', '""'::jsonb, 'Support Center (999684). Changed only through the settings-engine door.', now()),
  ('support.working_hours', '""'::jsonb, 'Support Center (999684). Changed only through the settings-engine door.', now()),
  ('support.portal_url', '""'::jsonb, 'Support Center (999684). Changed only through the settings-engine door.', now()),
  ('support.emergency_note', '""'::jsonb, 'Support Center (999684). Changed only through the settings-engine door.', now()),
  ('support.ticketing', '{"enabled": false, "categories": ["bug", "data_error", "access", "slow", "suggestion", "other"], "priorities": ["P1", "P2", "P3", "P4"], "default_priority": "P3", "allow_attachments": true}'::jsonb, 'Support Center (999684). Changed only through the settings-engine door.', now()),
  ('support.delivery', '{"enabled": false, "mode": "email", "modes": ["email"]}'::jsonb, 'Support Center (999684). Changed only through the settings-engine door.', now()),
  ('support.webhook', '{"enabled": false, "url": "", "timeout_seconds": 10}'::jsonb, 'Support Center (999684). Changed only through the settings-engine door.', now()),
  ('support.roles', '{"admin_roles": [], "agent_roles": [], "viewer_roles": []}'::jsonb, 'Support Center (999684). Changed only through the settings-engine door.', now()),
  ('support.diagnostics', '{"enabled": false, "include_logs": true, "include_config": true, "log_lines": 200, "max_bundle_kb": 512}'::jsonb, 'Support Center (999684). Changed only through the settings-engine door.', now()),
  ('support.attachment', '{"scan_required": true, "scanner": "clamav", "max_mb": 5, "allowed_types": ["png", "jpeg", "pdf", "txt", "log", "json"]}'::jsonb, 'Support Center (999684). Changed only through the settings-engine door.', now()),
  ('support.redact', '{"enabled": true, "redact_emails": true, "redact_phones": true, "patterns": []}'::jsonb, 'Support Center (999684). Changed only through the settings-engine door.', now()),
  ('support.break_glass', '{"enabled": false, "max_ttl_hours": 4, "default_ttl_hours": 1, "require_step_up": true, "require_reason": true, "allowed_rights": ["templates.edit", "fields.edit", "documents.edit", "warehouse.items.edit"], "notify_admins": true}'::jsonb, 'Support Center (999684). Changed only through the settings-engine door.', now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('support.company_name', 'support', 'text', '""'::jsonb, 'admin_save_setting', '/settings/security/support-center', 'Support company name shown in the Support Center. (migration 999684)', 'support center (999684): key seeded by this migration, declared with its complete seed default', now(), ARRAY['global'], '{}'::jsonb, '{"control":"json","section":"security/support-center","label_en":"support.company_name","label_ar":"support.company_name","order":111}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/security/support-center","en":"Support Center","ar":"مركز الدعم"},{"surface":"api","route":"support-tickets","en":"Support tickets API","ar":"واجهة تذاكر الدعم"}]'::jsonb),
  ('support.email', 'support', 'text', '""'::jsonb, 'admin_save_setting', '/settings/security/support-center', 'Support email tickets are delivered to by default. (migration 999684)', 'support center (999684): key seeded by this migration, declared with its complete seed default', now(), ARRAY['global'], '{"max_length": 320}'::jsonb, '{"control":"json","section":"security/support-center","label_en":"support.email","label_ar":"support.email","order":111}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/security/support-center","en":"Support Center","ar":"مركز الدعم"},{"surface":"api","route":"support-tickets","en":"Support tickets API","ar":"واجهة تذاكر الدعم"}]'::jsonb),
  ('support.phone', 'support', 'text', '""'::jsonb, 'admin_save_setting', '/settings/security/support-center', 'Support phone shown in the Support Center. (migration 999684)', 'support center (999684): key seeded by this migration, declared with its complete seed default', now(), ARRAY['global'], '{"max_length": 60}'::jsonb, '{"control":"json","section":"security/support-center","label_en":"support.phone","label_ar":"support.phone","order":111}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/security/support-center","en":"Support Center","ar":"مركز الدعم"},{"surface":"api","route":"support-tickets","en":"Support tickets API","ar":"واجهة تذاكر الدعم"}]'::jsonb),
  ('support.whatsapp', 'support', 'text', '""'::jsonb, 'admin_save_setting', '/settings/security/support-center', 'Support WhatsApp number shown in the Support Center. (migration 999684)', 'support center (999684): key seeded by this migration, declared with its complete seed default', now(), ARRAY['global'], '{"max_length": 60}'::jsonb, '{"control":"json","section":"security/support-center","label_en":"support.whatsapp","label_ar":"support.whatsapp","order":111}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/security/support-center","en":"Support Center","ar":"مركز الدعم"},{"surface":"api","route":"support-tickets","en":"Support tickets API","ar":"واجهة تذاكر الدعم"}]'::jsonb),
  ('support.working_hours', 'support', 'text', '""'::jsonb, 'admin_save_setting', '/settings/security/support-center', 'Support working hours shown in the Support Center. (migration 999684)', 'support center (999684): key seeded by this migration, declared with its complete seed default', now(), ARRAY['global'], '{"max_length": 200}'::jsonb, '{"control":"json","section":"security/support-center","label_en":"support.working_hours","label_ar":"support.working_hours","order":111}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/security/support-center","en":"Support Center","ar":"مركز الدعم"},{"surface":"api","route":"support-tickets","en":"Support tickets API","ar":"واجهة تذاكر الدعم"}]'::jsonb),
  ('support.portal_url', 'support', 'text', '""'::jsonb, 'admin_save_setting', '/settings/security/support-center', 'External support portal URL (HTTPS). (migration 999684)', 'support center (999684): key seeded by this migration, declared with its complete seed default', now(), ARRAY['global'], '{"max_length": 500, "pattern": "^(https://.*)?$"}'::jsonb, '{"control":"json","section":"security/support-center","label_en":"support.portal_url","label_ar":"support.portal_url","order":111}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/security/support-center","en":"Support Center","ar":"مركز الدعم"},{"surface":"api","route":"support-tickets","en":"Support tickets API","ar":"واجهة تذاكر الدعم"}]'::jsonb),
  ('support.emergency_note', 'support', 'text', '""'::jsonb, 'admin_save_setting', '/settings/security/support-center', 'Emergency note shown in the Support Center and on error screens. (migration 999684)', 'support center (999684): key seeded by this migration, declared with its complete seed default', now(), ARRAY['global'], '{"max_length": 1000}'::jsonb, '{"control":"json","section":"security/support-center","label_en":"support.emergency_note","label_ar":"support.emergency_note","order":111}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/security/support-center","en":"Support Center","ar":"مركز الدعم"},{"surface":"api","route":"support-tickets","en":"Support tickets API","ar":"واجهة تذاكر الدعم"}]'::jsonb),
  ('support.ticketing', 'support', 'object', '{"enabled": false, "categories": ["bug", "data_error", "access", "slow", "suggestion", "other"], "priorities": ["P1", "P2", "P3", "P4"], "default_priority": "P3", "allow_attachments": true}'::jsonb, 'admin_save_setting', '/settings/security/support-center', 'Ticketing switch (off by default), categories, P1-P4 priorities and attachment allowance. (migration 999684)', 'support center (999684): key seeded by this migration, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys": ["enabled", "categories", "priorities", "default_priority", "allow_attachments"]}'::jsonb, '{"control":"json","section":"security/support-center","label_en":"support.ticketing","label_ar":"support.ticketing","order":111}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/security/support-center","en":"Support Center","ar":"مركز الدعم"},{"surface":"api","route":"support-tickets","en":"Support tickets API","ar":"واجهة تذاكر الدعم"}]'::jsonb),
  ('support.delivery', 'support', 'object', '{"enabled": false, "mode": "email", "modes": ["email"]}'::jsonb, 'admin_save_setting', '/settings/security/support-center', 'Ticket delivery: off by default; mode email (default), webhook, airgapped_file or multi. (migration 999684)', 'support center (999684): key seeded by this migration, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys": ["enabled", "mode", "modes"]}'::jsonb, '{"control":"json","section":"security/support-center","label_en":"support.delivery","label_ar":"support.delivery","order":111}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/security/support-center","en":"Support Center","ar":"مركز الدعم"},{"surface":"api","route":"support-tickets","en":"Support tickets API","ar":"واجهة تذاكر الدعم"}]'::jsonb),
  ('support.webhook', 'support', 'object', '{"enabled": false, "url": "", "timeout_seconds": 10}'::jsonb, 'admin_save_setting', '/settings/security/support-center', 'Support webhook (HTTPS, HMAC-SHA256 signed; the secret lives only in the vault, never in settings). Off by default. (migration 999684)', 'support center (999684): key seeded by this migration, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys": ["enabled", "url", "timeout_seconds"]}'::jsonb, '{"control":"json","section":"security/support-center","label_en":"support.webhook","label_ar":"support.webhook","order":111}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/security/support-center","en":"Support Center","ar":"مركز الدعم"},{"surface":"api","route":"support-tickets","en":"Support tickets API","ar":"واجهة تذاكر الدعم"}]'::jsonb),
  ('support.roles', 'support', 'object', '{"admin_roles": [], "agent_roles": [], "viewer_roles": []}'::jsonb, 'admin_save_setting', '/settings/security/support-center', 'Support role mapping: admin, agent and viewer role keys for the Support Center. (migration 999684)', 'support center (999684): key seeded by this migration, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys": ["admin_roles", "agent_roles", "viewer_roles"]}'::jsonb, '{"control":"json","section":"security/support-center","label_en":"support.roles","label_ar":"support.roles","order":111}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/security/support-center","en":"Support Center","ar":"مركز الدعم"},{"surface":"api","route":"support-tickets","en":"Support tickets API","ar":"واجهة تذاكر الدعم"}]'::jsonb),
  ('support.diagnostics', 'support', 'object', '{"enabled": false, "include_logs": true, "include_config": true, "log_lines": 200, "max_bundle_kb": 512}'::jsonb, 'admin_save_setting', '/settings/security/support-center', 'Diagnostics bundle switch (off by default) and what it may include; always previewed before sending. (migration 999684)', 'support center (999684): key seeded by this migration, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys": ["enabled", "include_logs", "include_config", "log_lines", "max_bundle_kb"]}'::jsonb, '{"control":"json","section":"security/support-center","label_en":"support.diagnostics","label_ar":"support.diagnostics","order":111}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/security/support-center","en":"Support Center","ar":"مركز الدعم"},{"surface":"api","route":"support-tickets","en":"Support tickets API","ar":"واجهة تذاكر الدعم"}]'::jsonb),
  ('support.attachment', 'support', 'object', '{"scan_required": true, "scanner": "clamav", "max_mb": 5, "allowed_types": ["png", "jpeg", "pdf", "txt", "log", "json"]}'::jsonb, 'admin_save_setting', '/settings/security/support-center', 'Attachment gate: magic-byte type allowlist, size cap and virus scan (ClamAV) required by default. (migration 999684)', 'support center (999684): key seeded by this migration, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys": ["scan_required", "scanner", "max_mb", "allowed_types"]}'::jsonb, '{"control":"json","section":"security/support-center","label_en":"support.attachment","label_ar":"support.attachment","order":111}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/security/support-center","en":"Support Center","ar":"مركز الدعم"},{"surface":"api","route":"support-tickets","en":"Support tickets API","ar":"واجهة تذاكر الدعم"}]'::jsonb),
  ('support.redact', 'support', 'object', '{"enabled": true, "redact_emails": true, "redact_phones": true, "patterns": []}'::jsonb, 'admin_save_setting', '/settings/security/support-center', 'Diagnostics redaction: secrets always removed; emails/phones and extra patterns per this setting. (migration 999684)', 'support center (999684): key seeded by this migration, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys": ["enabled", "redact_emails", "redact_phones", "patterns"]}'::jsonb, '{"control":"json","section":"security/support-center","label_en":"support.redact","label_ar":"support.redact","order":111}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/security/support-center","en":"Support Center","ar":"مركز الدعم"},{"surface":"api","route":"support-tickets","en":"Support tickets API","ar":"واجهة تذاكر الدعم"}]'::jsonb),
  ('support.break_glass', 'support', 'object', '{"enabled": false, "max_ttl_hours": 4, "default_ttl_hours": 1, "require_step_up": true, "require_reason": true, "allowed_rights": ["templates.edit", "fields.edit", "documents.edit", "warehouse.items.edit"], "notify_admins": true}'::jsonb, 'admin_save_setting', '/settings/security/support-center', 'Break-glass support access over the existing support-access delegation: off by default, customer-admin step-up, TTL, instant revoke, full audit. (migration 999684)', 'support center (999684): key seeded by this migration, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys": ["enabled", "max_ttl_hours", "default_ttl_hours", "require_step_up", "require_reason", "allowed_rights", "notify_admins"]}'::jsonb, '{"control":"json","section":"security/support-center","label_en":"support.break_glass","label_ar":"support.break_glass","order":111}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/security/support-center","en":"Support Center","ar":"مركز الدعم"},{"surface":"api","route":"support-tickets","en":"Support tickets API","ar":"واجهة تذاكر الدعم"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.support_ticket_counters (
  year integer PRIMARY KEY, seq integer NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS public.support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref text NOT NULL UNIQUE,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 3 AND 300),
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 3 AND 20000),
  category text NOT NULL,
  priority text NOT NULL CHECK (priority IN ('P1','P2','P3','P4')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','acknowledged','in_progress','resolved','closed')),
  reporter_id uuid NOT NULL,
  assignee_id uuid,
  context jsonb NOT NULL DEFAULT '{}'::jsonb,
  diagnostics jsonb,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz, resolved_at timestamptz, closed_at timestamptz
);
CREATE INDEX IF NOT EXISTS support_tickets_reporter_idx ON public.support_tickets (reporter_id, created_at DESC);
CREATE INDEX IF NOT EXISTS support_tickets_status_idx ON public.support_tickets (status, priority, created_at DESC);
CREATE TABLE IF NOT EXISTS public.support_ticket_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES public.support_tickets(id),
  file_name text NOT NULL, mime text NOT NULL, size_bytes integer NOT NULL,
  sha256 text NOT NULL, scan_status text NOT NULL CHECK (scan_status IN ('clean','infected','unavailable','rejected')),
  scan_detail text, content bytea NOT NULL,
  created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.support_ticket_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES public.support_tickets(id),
  actor_id uuid, event text NOT NULL, detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.support_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES public.support_tickets(id),
  channel text NOT NULL CHECK (channel IN ('email','webhook','airgapped_file')),
  status text NOT NULL CHECK (status IN ('queued','sent','failed','preview')),
  target text, detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(), sent_at timestamptz
);
CREATE TABLE IF NOT EXISTS public.support_secrets (
  id integer PRIMARY KEY CHECK (id = 1),
  webhook_secret_envelope text, updated_by uuid, updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.support_secrets (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
CREATE TABLE IF NOT EXISTS public.break_glass_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delegation_id uuid NOT NULL, ticket_id uuid REFERENCES public.support_tickets(id),
  activated_by uuid NOT NULL, subject_user_id uuid NOT NULL, reason text NOT NULL,
  ttl_hours integer NOT NULL CHECK (ttl_hours BETWEEN 1 AND 168),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked','expired')),
  created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, revoked_at timestamptz
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['support_ticket_counters','support_tickets','support_ticket_attachments',
    'support_ticket_events','support_deliveries','support_secrets','break_glass_sessions'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
    EXECUTE format('GRANT SELECT, UPDATE, DELETE ON public.%I TO pmis_reset_owner', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app, pmis_app', t);
    ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app', t);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.support_cfg_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb := '{}'::jsonb; r record;
BEGIN
  FOR r IN SELECT key, value FROM public.settings WHERE key LIKE 'support.%' LOOP
    v := v || jsonb_build_object(substring(r.key FROM 9), r.value);
  END LOOP;
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.support_is_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(public.app_actor_is_system_admin(), false) OR public.app_actor_is_admin('settings', 'view')
$$;

CREATE OR REPLACE FUNCTION public.support_emit(p_event text, p_subject text, p_dedupe text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  BEGIN
    IF to_regprocedure('public.automation_emit_event(text,text,text,text)') IS NOT NULL THEN
      PERFORM public.automation_emit_event('support', p_event, p_subject, p_dedupe);
    END IF;
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
END $$;

CREATE OR REPLACE FUNCTION public.support_center_state_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.support_cfg_json(); adm boolean := public.support_is_admin();
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'company_name', coalesce(cfg ->> 'company_name', ''), 'email', coalesce(cfg ->> 'email', ''),
    'phone', coalesce(cfg ->> 'phone', ''), 'whatsapp', coalesce(cfg ->> 'whatsapp', ''),
    'working_hours', coalesce(cfg ->> 'working_hours', ''), 'portal_url', coalesce(cfg ->> 'portal_url', ''),
    'emergency_note', coalesce(cfg ->> 'emergency_note', ''),
    'ticketing', coalesce(cfg -> 'ticketing', '{"enabled":false}'::jsonb),
    'delivery', coalesce(cfg -> 'delivery', '{"enabled":false,"mode":"email"}'::jsonb),
    'diagnostics', coalesce(cfg -> 'diagnostics', '{"enabled":false}'::jsonb),
    'attachment', coalesce(cfg -> 'attachment', '{"scan_required":true,"max_mb":5}'::jsonb),
    'can_admin', adm,
    'admin', CASE WHEN adm THEN jsonb_build_object(
      'webhook', coalesce(cfg -> 'webhook', '{"enabled":false,"url":""}'::jsonb),
      'webhook_secret_set', EXISTS (SELECT 1 FROM public.support_secrets WHERE id = 1 AND webhook_secret_envelope IS NOT NULL),
      'roles', coalesce(cfg -> 'roles', '{}'::jsonb),
      'redact', coalesce(cfg -> 'redact', '{"enabled":true}'::jsonb),
      'break_glass', coalesce(cfg -> 'break_glass', '{"enabled":false}'::jsonb)) ELSE NULL END);
END $$;

CREATE OR REPLACE FUNCTION public.support_ticket_json(t public.support_tickets) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', t.id, 'ref', t.ref, 'title', t.title, 'body', t.body,
    'category', t.category, 'priority', t.priority, 'status', t.status,
    'reporter_id', t.reporter_id, 'assignee_id', t.assignee_id, 'context', t.context,
    'has_diagnostics', t.diagnostics IS NOT NULL, 'version', t.version,
    'created_at', t.created_at, 'updated_at', t.updated_at, 'sent_at', t.sent_at,
    'resolved_at', t.resolved_at, 'closed_at', t.closed_at,
    'attachments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'file_name', a.file_name,
      'mime', a.mime, 'size_bytes', a.size_bytes, 'sha256', a.sha256, 'scan_status', a.scan_status,
      'created_at', a.created_at) ORDER BY a.created_at)
      FROM public.support_ticket_attachments a WHERE a.ticket_id = t.id), '[]'::jsonb),
    'deliveries', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'channel', d.channel,
      'status', d.status, 'target', d.target, 'created_at', d.created_at, 'sent_at', d.sent_at) ORDER BY d.created_at)
      FROM public.support_deliveries d WHERE d.ticket_id = t.id), '[]'::jsonb),
    'events', coalesce((SELECT jsonb_agg(jsonb_build_object('event', e.event, 'detail', e.detail,
      'actor_id', e.actor_id, 'created_at', e.created_at) ORDER BY e.created_at)
      FROM public.support_ticket_events e WHERE e.ticket_id = t.id), '[]'::jsonb))
$$;

CREATE OR REPLACE FUNCTION public.support_ticket_create(p_title text, p_body text, p_category text,
  p_priority text, p_context jsonb, p_diagnostics jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cfg jsonb := public.support_cfg_json();
  yr integer := extract(year FROM now())::int; n integer; t public.support_tickets%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce((cfg -> 'ticketing' ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Support ticketing is switched off (Settings > Security > Support Center).'));
  END IF;
  IF NOT coalesce(cfg -> 'ticketing' -> 'categories' @> jsonb_build_array(p_category), false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/category', 'invalid', 'Unknown ticket category.')));
  END IF;
  INSERT INTO public.support_ticket_counters (year, seq) VALUES (yr, 1)
  ON CONFLICT (year) DO UPDATE SET seq = public.support_ticket_counters.seq + 1 RETURNING seq INTO n;
  INSERT INTO public.support_tickets (ref, title, body, category, priority, reporter_id, context, diagnostics)
  VALUES ('TKT-' || yr || '-' || lpad(n::text, 4, '0'), btrim(p_title), btrim(p_body), p_category,
    coalesce(p_priority, cfg -> 'ticketing' ->> 'default_priority', 'P3'), a,
    coalesce(p_context, '{}'::jsonb), p_diagnostics) RETURNING * INTO t;
  INSERT INTO public.support_ticket_events (ticket_id, actor_id, event, detail)
  VALUES (t.id, a, 'created', jsonb_build_object('ref', t.ref, 'status', 'draft'));
  PERFORM public.log_audit_write('support_ticket_created', 'support_ticket', t.id::text, NULL,
    jsonb_build_object('ref', t.ref, 'category', t.category, 'priority', t.priority), 'Support ticket created');
  PERFORM public.support_emit('support_ticket_created', t.ref, 'support-ticket:' || t.id::text || ':created');
  RETURN public.support_ticket_json(t);
END $$;

CREATE OR REPLACE FUNCTION public.support_ticket_list(p_scope text, p_status text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_scope = 'all' AND NOT public.support_is_admin() THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only support administrators list every ticket.'));
  END IF;
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(public.support_ticket_json(t) ORDER BY t.created_at DESC)
    FROM (SELECT * FROM public.support_tickets
      WHERE (p_scope = 'all' OR reporter_id = a) AND (p_status IS NULL OR status = p_status)
      ORDER BY created_at DESC LIMIT 200) t), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.support_ticket_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); t public.support_tickets%ROWTYPE;
BEGIN
  SELECT * INTO t FROM public.support_tickets WHERE id = p_id;
  IF t.id IS NULL OR (t.reporter_id <> a AND NOT public.support_is_admin()) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  RETURN public.support_ticket_json(t);
END $$;

CREATE OR REPLACE FUNCTION public.support_ticket_transition(p_id uuid, p_to text, p_note text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); t public.support_tickets%ROWTYPE; adm boolean := public.support_is_admin(); ok boolean;
BEGIN
  SELECT * INTO t FROM public.support_tickets WHERE id = p_id FOR UPDATE;
  IF t.id IS NULL OR (t.reporter_id <> a AND NOT adm) THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NOT NULL AND p_version <> t.version THEN
    PERFORM public.wf_err('version_conflict', jsonb_build_object('detail', 'The ticket changed since it was read.'));
  END IF;
  ok := (t.status, p_to) IN (('draft','sent'), ('sent','acknowledged'), ('acknowledged','in_progress'),
    ('in_progress','resolved'), ('resolved','closed'), ('sent','in_progress'), ('acknowledged','resolved'));
  IF NOT ok THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail',
      'Ticket cannot move from ' || t.status || ' to ' || p_to || '.'));
  END IF;
  IF p_to IN ('acknowledged','in_progress','resolved') AND NOT adm THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only support administrators move a ticket to ' || p_to || '.'));
  END IF;
  UPDATE public.support_tickets SET status = p_to, version = version + 1, updated_at = now(),
    sent_at = CASE WHEN p_to = 'sent' THEN now() ELSE sent_at END,
    resolved_at = CASE WHEN p_to = 'resolved' THEN now() ELSE resolved_at END,
    closed_at = CASE WHEN p_to = 'closed' THEN now() ELSE closed_at END,
    assignee_id = CASE WHEN p_to IN ('acknowledged','in_progress') AND adm THEN a ELSE assignee_id END
  WHERE id = p_id RETURNING * INTO t;
  INSERT INTO public.support_ticket_events (ticket_id, actor_id, event, detail)
  VALUES (t.id, a, 'status_' || p_to, jsonb_build_object('note', coalesce(p_note, '')));
  PERFORM public.log_audit_write('support_ticket_' || p_to, 'support_ticket', t.id::text, NULL,
    jsonb_build_object('ref', t.ref, 'status', p_to), coalesce(nullif(btrim(p_note), ''), 'Support ticket ' || p_to));
  PERFORM public.support_emit('support_ticket_' || p_to, t.ref, 'support-ticket:' || t.id::text || ':' || p_to || ':' || t.version);
  RETURN public.support_ticket_json(t);
END $$;

CREATE OR REPLACE FUNCTION public.support_ticket_attachment_add(p_ticket uuid, p_file_name text, p_mime text,
  p_sha256 text, p_scan_status text, p_scan_detail text, p_content bytea) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); t public.support_tickets%ROWTYPE; att public.support_ticket_attachments%ROWTYPE;
  cfg jsonb := public.support_cfg_json();
BEGIN
  SELECT * INTO t FROM public.support_tickets WHERE id = p_ticket;
  IF t.id IS NULL OR (t.reporter_id <> a AND NOT public.support_is_admin()) THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT coalesce((cfg -> 'ticketing' ->> 'allow_attachments')::boolean, true) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Ticket attachments are switched off.'));
  END IF;
  IF p_scan_status <> 'clean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/file', 'infected', 'The attachment did not pass the virus scan and was not stored.')));
  END IF;
  INSERT INTO public.support_ticket_attachments (ticket_id, file_name, mime, size_bytes, sha256, scan_status, scan_detail, content, created_by)
  VALUES (p_ticket, p_file_name, p_mime, octet_length(p_content), p_sha256, p_scan_status, p_scan_detail, p_content, a)
  RETURNING * INTO att;
  INSERT INTO public.support_ticket_events (ticket_id, actor_id, event, detail)
  VALUES (p_ticket, a, 'attachment_added', jsonb_build_object('file_name', p_file_name, 'sha256', p_sha256, 'scan_status', p_scan_status));
  RETURN jsonb_build_object('id', att.id, 'file_name', att.file_name, 'mime', att.mime,
    'size_bytes', att.size_bytes, 'sha256', att.sha256, 'scan_status', att.scan_status);
END $$;

CREATE OR REPLACE FUNCTION public.support_delivery_record(p_ticket uuid, p_channel text, p_status text,
  p_target text, p_detail jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); d public.support_deliveries%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  INSERT INTO public.support_deliveries (ticket_id, channel, status, target, detail, sent_at)
  VALUES (p_ticket, p_channel, p_status, p_target, coalesce(p_detail, '{}'::jsonb),
    CASE WHEN p_status = 'sent' THEN now() END) RETURNING * INTO d;
  INSERT INTO public.support_ticket_events (ticket_id, actor_id, event, detail)
  VALUES (p_ticket, a, 'delivery_' || p_channel || '_' || p_status, jsonb_build_object('target', p_target));
  PERFORM public.support_emit('support_delivery_' || p_status, d.id::text, 'support-delivery:' || d.id::text);
  RETURN jsonb_build_object('id', d.id, 'channel', d.channel, 'status', d.status, 'target', d.target, 'detail', d.detail);
END $$;

CREATE OR REPLACE FUNCTION public.support_webhook_secret_set(p_envelope text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL OR NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin sets the support webhook secret.'));
  END IF;
  UPDATE public.support_secrets SET webhook_secret_envelope = p_envelope, updated_by = a, updated_at = now() WHERE id = 1;
  PERFORM public.log_audit_write('support_webhook_secret_set', 'support_secret', '1', NULL,
    jsonb_build_object('set', p_envelope IS NOT NULL), btrim(coalesce(p_reason, 'webhook secret')));
  RETURN jsonb_build_object('set', p_envelope IS NOT NULL);
END $$;

CREATE OR REPLACE FUNCTION public.support_webhook_secret_envelope() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v text;
BEGIN
  IF NOT public.support_is_admin() THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only support administrators deliver by webhook.'));
  END IF;
  SELECT webhook_secret_envelope INTO v FROM public.support_secrets WHERE id = 1;
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.break_glass_state_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.support_cfg_json();
BEGIN
  IF public.app_actor() IS NULL OR NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin manages break-glass access.'));
  END IF;
  RETURN jsonb_build_object('settings', coalesce(cfg -> 'break_glass', '{"enabled":false}'::jsonb),
    'sessions', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'delegation_id', s.delegation_id,
      'ticket_id', s.ticket_id, 'subject_user_id', s.subject_user_id, 'reason', s.reason,
      'ttl_hours', s.ttl_hours, 'status', CASE WHEN s.status = 'active' AND s.expires_at <= now() THEN 'expired' ELSE s.status END,
      'created_at', s.created_at, 'expires_at', s.expires_at, 'revoked_at', s.revoked_at) ORDER BY s.created_at DESC)
      FROM (SELECT * FROM public.break_glass_sessions ORDER BY created_at DESC LIMIT 50) s), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.break_glass_activate(p_delegation uuid, p_subject uuid, p_ttl integer,
  p_reason text, p_ticket uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cfg jsonb := public.support_cfg_json() -> 'break_glass';
  s public.break_glass_sessions%ROWTYPE;
BEGIN
  IF a IS NULL OR NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the customer System Admin activates break-glass access.'));
  END IF;
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Break-glass access is switched off (support.break_glass).'));
  END IF;
  IF p_ttl < 1 OR p_ttl > coalesce((cfg ->> 'max_ttl_hours')::int, 4) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/ttl_hours', 'invalid', 'TTL exceeds the break-glass maximum.')));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.delegations d WHERE d.id = p_delegation
      AND d.reason LIKE '[support-access] %' AND NOT d.revoked AND (d.valid_to IS NULL OR d.valid_to > now())) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Break-glass needs a live support-access grant (the existing delegation door).'));
  END IF;
  INSERT INTO public.break_glass_sessions (delegation_id, ticket_id, activated_by, subject_user_id, reason, ttl_hours, expires_at)
  VALUES (p_delegation, p_ticket, a, p_subject, btrim(p_reason), p_ttl, now() + make_interval(hours => p_ttl))
  RETURNING * INTO s;
  PERFORM public.log_audit_write('break_glass_activated', 'break_glass_session', s.id::text, NULL,
    jsonb_build_object('delegation_id', p_delegation, 'subject_user_id', p_subject, 'ttl_hours', p_ttl, 'expires_at', s.expires_at),
    btrim(p_reason));
  PERFORM public.support_emit('break_glass_activated', s.id::text, 'break-glass:' || s.id::text || ':activated');
  RETURN jsonb_build_object('id', s.id, 'delegation_id', s.delegation_id, 'status', s.status, 'expires_at', s.expires_at);
END $$;

CREATE OR REPLACE FUNCTION public.break_glass_revoke(p_session uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); s public.break_glass_sessions%ROWTYPE;
BEGIN
  IF a IS NULL OR NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin revokes break-glass access.'));
  END IF;
  UPDATE public.break_glass_sessions SET status = 'revoked', revoked_at = now()
  WHERE id = p_session AND status = 'active' RETURNING * INTO s;
  IF s.id IS NULL THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The break-glass session is not active.')); END IF;
  PERFORM public.log_audit_write('break_glass_revoked', 'break_glass_session', s.id::text, NULL,
    jsonb_build_object('delegation_id', s.delegation_id), btrim(coalesce(p_reason, 'break-glass revoked')));
  PERFORM public.support_emit('break_glass_revoked', s.id::text, 'break-glass:' || s.id::text || ':revoked');
  RETURN jsonb_build_object('id', s.id, 'delegation_id', s.delegation_id, 'status', s.status, 'revoked_at', s.revoked_at);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['support_cfg_json()','support_is_admin()','support_emit(text,text,text)',
    'support_center_state_json()','support_ticket_json(public.support_tickets)',
    'support_ticket_create(text,text,text,text,jsonb,jsonb)','support_ticket_list(text,text)',
    'support_ticket_get(uuid)','support_ticket_transition(uuid,text,text,integer)',
    'support_ticket_attachment_add(uuid,text,text,text,text,text,bytea)',
    'support_delivery_record(uuid,text,text,text,jsonb)','support_webhook_secret_set(text,text)',
    'support_webhook_secret_envelope()','break_glass_state_json()',
    'break_glass_activate(uuid,uuid,integer,text,uuid)','break_glass_revoke(uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.support_center_state_json(), public.support_ticket_create(text,text,text,text,jsonb,jsonb), '
      || 'public.support_ticket_list(text,text), public.support_ticket_get(uuid), '
      || 'public.support_ticket_transition(uuid,text,text,integer), '
      || 'public.support_ticket_attachment_add(uuid,text,text,text,text,text,bytea), '
      || 'public.support_delivery_record(uuid,text,text,text,jsonb), public.support_webhook_secret_set(text,text), '
      || 'public.support_webhook_secret_envelope(), public.break_glass_state_json(), '
      || 'public.break_glass_activate(uuid,uuid,integer,text,uuid), public.break_glass_revoke(uuid,text) TO sham_app, pmis_app';
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.support_center_state_json(), public.support_ticket_create(text,text,text,text,jsonb,jsonb), '
      || 'public.support_ticket_list(text,text), public.support_ticket_get(uuid), '
      || 'public.support_ticket_transition(uuid,text,text,integer), '
      || 'public.support_ticket_attachment_add(uuid,text,text,text,text,text,bytea), '
      || 'public.support_delivery_record(uuid,text,text,text,jsonb), public.support_webhook_secret_set(text,text), '
      || 'public.support_webhook_secret_envelope(), public.break_glass_state_json(), '
      || 'public.break_glass_activate(uuid,uuid,integer,text,uuid), public.break_glass_revoke(uuid,text) TO sham_app';
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  IF to_regprocedure('public.data_reset_plan()') IS NOT NULL THEN
    def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
    IF position('''support_tickets''' IN def) = 0 AND position('''data_quality_alerts''' IN def) > 0 THEN
      def := replace(def, '''data_quality_alerts''',
        '''data_quality_alerts'', ''support_ticket_counters'', ''support_tickets'', ''support_ticket_attachments'', ''support_ticket_events'', ''support_deliveries'', ''support_secrets'', ''break_glass_sessions''');
      EXECUTE def;
    END IF;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('support_center_tickets_applied', 'workflow', NULL,
  jsonb_build_object('migration', 999684, 'ticketing_default', false, 'delivery_default', false, 'break_glass_default', false),
  'Support Center, tickets and break-glass (migration 999684), sensitive switches off by default.');
