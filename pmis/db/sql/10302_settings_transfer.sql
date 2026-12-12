-- 10302_settings_transfer: full settings export/import (E3) (C1-11).
-- Mirror: db/sql/10302_settings_transfer.sql (kept identical to prisma/migrations/10302_settings_transfer/migration.sql).
--
-- WHAT THIS CHANGES. The audit tables of the full settings transfer; the transfer itself runs in the API
-- (SettingsTransferService), one key at a time, with a reason and an audit row per key.
--   1. Table settings_transfer_log: one row per export or import (who, when, schema version, keys counted,
--      applied and rejected, reason). Read by GET /settings/transfer/log.
--   2. Table settings_transfer_previews: one row per validated (dry-run) import, holding the payload the caller
--      validated, its hash, and its expiry. The apply step only accepts a preview of the same caller that is
--      unused, unexpired, and at least 10 seconds old — the server-side countdown confirmation.
-- No settings key, grant, role or permission change. The scoped settings the export covers live in
-- settings_scoped (9152); the global layer stays the `settings` table. Personal user/device scoped rows of
-- other users are never exported: the export carries system and project rows, the caller's own user rows, and
-- the count of the device rows it left out.

CREATE TABLE IF NOT EXISTS public.settings_transfer_log (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id       uuid,
  direction      text NOT NULL CHECK (direction IN ('export', 'import')),
  schema_version integer NOT NULL DEFAULT 1,
  keys_count     integer NOT NULL DEFAULT 0,
  applied_count  integer NOT NULL DEFAULT 0,
  rejected_count integer NOT NULL DEFAULT 0,
  reason         text,
  created_at     timestamptz(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS settings_transfer_log_actor_created_idx ON public.settings_transfer_log (actor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.settings_transfer_previews (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id     uuid NOT NULL,
  preview_hash text NOT NULL,
  payload      jsonb NOT NULL,
  keys_count   integer NOT NULL DEFAULT 0,
  rejected_count integer NOT NULL DEFAULT 0,
  created_at   timestamptz(6) NOT NULL DEFAULT now(),
  expires_at   timestamptz(6) NOT NULL,
  used_at      timestamptz(6)
);
CREATE INDEX IF NOT EXISTS settings_transfer_previews_actor_created_idx ON public.settings_transfer_previews (actor_id, created_at DESC);

ALTER TABLE public.settings_transfer_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settings_transfer_log FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS settings_transfer_log_read ON public.settings_transfer_log;
CREATE POLICY settings_transfer_log_read ON public.settings_transfer_log FOR SELECT TO pmis_definer, pmis_app USING (true);
DROP POLICY IF EXISTS rls_seed_write ON public.settings_transfer_log;
CREATE POLICY rls_seed_write ON public.settings_transfer_log FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
GRANT SELECT, INSERT, UPDATE, DELETE ON public.settings_transfer_log TO pmis_definer;
GRANT SELECT ON public.settings_transfer_log TO pmis_app;

ALTER TABLE public.settings_transfer_previews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settings_transfer_previews FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS settings_transfer_previews_read ON public.settings_transfer_previews;
CREATE POLICY settings_transfer_previews_read ON public.settings_transfer_previews FOR SELECT TO pmis_definer, pmis_app USING (true);
DROP POLICY IF EXISTS rls_seed_write ON public.settings_transfer_previews;
CREATE POLICY rls_seed_write ON public.settings_transfer_previews FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
GRANT SELECT, INSERT, UPDATE, DELETE ON public.settings_transfer_previews TO pmis_definer;
GRANT SELECT ON public.settings_transfer_previews TO pmis_app;
