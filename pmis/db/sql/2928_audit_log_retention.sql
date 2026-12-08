-- 2928_audit_log_retention: audit_log archive before purge. The Audit Log stays kept 10 years and is not settable (logs.retention audit_log_years = 10, migration 044);
-- what changes is the end of the ten years: the nightly purge no longer deletes the expired prefix outright, it archives it first. The purge is chain-aware
-- under the advisory lock (the security-log precedent), purged_through is bumped and log_verify_chain resumes after it. Export before purge: the expired
-- prefix lands in audit_log_archive first, in the same transaction. The archive is append-only, RLS on with no app policy, written only by the purge
-- (definer), and read by a System Admin through audit_archive_read; no new permission key. A file export from the archive rides on top (8014).

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The archive: the audit_log columns plus when the row was archived
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE public.audit_log_archive (
  id                bigint PRIMARY KEY,
  "at"              timestamptz(6) NOT NULL,
  actor_id          uuid,
  on_behalf_of      uuid,
  action            text NOT NULL,
  entity_type       text NOT NULL,
  entity_id         text,
  site_id           uuid,
  region_id         integer,
  "before"          jsonb,
  "after"           jsonb,
  reason            text,
  is_admin_override boolean NOT NULL DEFAULT false,
  ip                text,
  user_agent        text,
  request_id        text,
  module_key        text,
  session_id        uuid,
  auth_method       text,
  mfa               boolean,
  stepup_verified   boolean,
  via               text,
  batch_id          uuid,
  batch_row         uuid,
  device            jsonb,
  job_name          text,
  archived_at       timestamptz(6) NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX audit_log_archive_at_id ON public.audit_log_archive ("at" DESC, id DESC);
CREATE INDEX audit_log_archive_action_at ON public.audit_log_archive (action, "at");

-- RLS on, no policy: no direct path; the definer reader is the only door.
ALTER TABLE public.audit_log_archive ENABLE ROW LEVEL SECURITY;

-- Append-only; unlike the live log the archive has no purge of its own.
CREATE OR REPLACE FUNCTION public.audit_archive_block_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log_archive is append-only (% blocked)', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER audit_archive_no_update_delete
  BEFORE UPDATE OR DELETE ON public.audit_log_archive
  FOR EACH ROW EXECUTE FUNCTION public.audit_archive_block_mutation();
CREATE TRIGGER audit_archive_no_truncate
  BEFORE TRUNCATE ON public.audit_log_archive
  FOR EACH STATEMENT EXECUTE FUNCTION public.audit_archive_block_mutation();

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON public.audit_log_archive FROM sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON public.audit_log_archive FROM pmis_app;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The 001 guard gains the keyed purge exception (rows older than 10 years only), mirroring the 044 guard of the other two logs
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.audit_log_block_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND TG_LEVEL = 'ROW' AND current_user = 'pmis_definer' AND current_setting('pmis.log_purge', true) = 'audit_log'
     AND OLD."at" < now() - interval '10 years' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'audit_log is append-only (% blocked)', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The purge: archive the expired prefix (older than 10 years), then delete it, chain-aware (the security-log precedent)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.log_purge_audit_log() RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE upto bigint; n bigint := 0; h bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('pmis.log_chain.audit'));
  SELECT seq, purged_through INTO h, upto FROM public.log_chain_heads WHERE log = 'audit' FOR UPDATE;
  SELECT coalesce(min(c.seq) - 1, h) INTO upto FROM public.audit_log_chain c JOIN public.audit_log a ON a.id = c.audit_id
  WHERE c.seq > (SELECT purged_through FROM public.log_chain_heads WHERE log = 'audit') AND a."at" >= now() - interval '10 years';
  IF upto <= (SELECT purged_through FROM public.log_chain_heads WHERE log = 'audit') THEN RETURN 0; END IF;
  -- export before purge: the prefix lands in the archive in the same transaction
  INSERT INTO public.audit_log_archive (id, "at", actor_id, on_behalf_of, action, entity_type, entity_id, site_id, region_id, "before", "after", reason,
    is_admin_override, ip, user_agent, request_id, module_key, session_id, auth_method, mfa, stepup_verified, via, batch_id, batch_row, device, job_name)
  SELECT a.id, a."at", a.actor_id, a.on_behalf_of, a.action, a.entity_type, a.entity_id, a.site_id, a.region_id, a."before", a."after", a.reason,
    a.is_admin_override, a.ip, a.user_agent, a.request_id, a.module_key, a.session_id, a.auth_method, a.mfa, a.stepup_verified, a.via, a.batch_id, a.batch_row, a.device, a.job_name
  FROM public.audit_log a JOIN public.audit_log_chain c ON c.audit_id = a.id WHERE c.seq <= upto;
  PERFORM set_config('pmis.log_purge', 'audit_log', true);
  DELETE FROM public.audit_log a USING public.audit_log_chain c WHERE c.audit_id = a.id AND c.seq <= upto;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('pmis.log_purge', '', true);
  UPDATE public.log_chain_heads SET purged_through = upto, updated_at = clock_timestamp() WHERE log = 'audit';
  PERFORM public.log_audit_write('audit_log.purge', 'audit_log', NULL, NULL,
    jsonb_build_object('purged_through', upto, 'rows', n, 'retention_years', 10), NULL);
  RETURN n;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The archive reader: System Admin only, the read itself audited (the security-log reader's shape)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.audit_archive_read(p jsonb, p_limit integer) RETURNS SETOF public.audit_log_archive
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE lim int := least(greatest(coalesce(p_limit, 50), 1), 10001);
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'audit archive: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce((p ->> 'no_audit')::boolean, false) THEN
    PERFORM public.log_audit_write('audit_archive.read', 'audit_log_archive', NULL, NULL, p - 'cursor_at' - 'cursor_id' - 'no_audit', NULL);
  END IF;
  RETURN QUERY
  SELECT a.* FROM public.audit_log_archive a
  WHERE (p ->> 'from' IS NULL OR a."at" >= (p ->> 'from')::timestamptz)
    AND (p ->> 'to' IS NULL OR a."at" < (p ->> 'to')::timestamptz)
    AND (p ->> 'action' IS NULL OR a.action = p ->> 'action')
    AND (p ->> 'q' IS NULL OR a.entity_id = p ->> 'q' OR a.request_id = p ->> 'q' OR a.module_key = p ->> 'q')
    AND (p ->> 'cursor_at' IS NULL OR (a."at", a.id) < ((p ->> 'cursor_at')::timestamptz, (p ->> 'cursor_id')::bigint))
  ORDER BY a."at" DESC, a.id DESC LIMIT lim;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Data reset coverage (0152): the archive is audit history (KEEP). data_reset_plan() is patched in place (0361 pattern), never redefined.
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''audit_log_archive''' IN def) = 0 THEN
    IF position('''log_chain_heads''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the log_chain_heads anchor was not found'; END IF;
    def := regexp_replace(def, '''log_chain_heads''', '''log_chain_heads'', ''audit_log_archive''');
  END IF;
  EXECUTE def;
END $$;
GRANT SELECT, UPDATE ON public.audit_log_archive TO pmis_reset_owner;
