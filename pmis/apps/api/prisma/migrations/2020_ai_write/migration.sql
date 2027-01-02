-- 2020: AI write side (stacked on 1661/1662). Off by default. Additive: two door tables, new doors, one in-place patch of
-- admin_set_ai_config() so that a save of the connection keeps the stored write block. No existing grant, role or default changes.
-- Mirror of this file: apps/api/prisma/migrations/2020_ai_write/migration.sql (kept byte-identical).
-- Design: docs/spec/ai-write-link.md (a record of the design, not an approval).
--
-- WHAT.
--   * ai.config gains the `write` block {enabled, scopes{draft_records, comments, status_moves, documents}: {enabled, approval_required},
--     per_user_daily_writes, global_daily_writes}. Default: everything off, approval required for every scope. Changed only through
--     admin_set_ai_write_config() (admin of `ai`, all regions, reason, If-Match, audit); admin_set_ai_config() keeps the stored block.
--   * Table ai_write_keys: one encrypted write token per scope (API-side AES-256-GCM, never returned). A scope without a token cannot write.
--   * Table ai_write_requests: the write audit and the proposals (who, scope, kind, target, payload, dry-run result, approval, outcome).
--   * Right: module `ai`, action `create` (named right `ai.write` in the permission catalogue), granted to no role by default.
--     The same app_can() check as every other right; the person who asked for a proposal settles it. An optional switch (write.second_approver,
--     off by default) also needs another holder of ai.write to confirm it first; the proposal still runs as the asker.
--   * Doors: ai_write_cfg, ai_write_state, admin_set_ai_write_config, admin_set_ai_write_key, ai_write_key_enc, ai_write_gate,
--     ai_write_propose, ai_write_decide, ai_write_second, ai_write_finish, ai_write_list. The model only proposes; the API executes an approved proposal
--     through the existing audited doors of the module, as the calling user, so row security and workflow rules apply unchanged.
--   * Table rules: RLS on (door policy for pmis_definer), KEEP in data_reset_plan(), pmis_reset_owner grant.

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS ai_write_keys (
  scope       text PRIMARY KEY CHECK (scope IN ('draft_records', 'comments', 'status_moves', 'documents')),
  key_enc     text NOT NULL CHECK (key_enc LIKE 'v1:%' AND char_length(key_enc) <= 4000),
  updated_by  uuid,
  updated_at  timestamptz(6) NOT NULL DEFAULT now()
);
COMMENT ON TABLE ai_write_keys IS 'AI write (2020): one write token per scope as AES-256-GCM ciphertext (API-side encryption, AAD ai_write_keys). The plaintext never reaches the database.';

CREATE TABLE IF NOT EXISTS ai_write_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL,
  client_id     text NOT NULL CHECK (char_length(client_id) BETWEEN 8 AND 80),
  scope         text NOT NULL CHECK (scope IN ('draft_records', 'comments', 'status_moves', 'documents')),
  kind          text NOT NULL CHECK (char_length(kind) BETWEEN 1 AND 60),
  target        jsonb NOT NULL DEFAULT '{}'::jsonb,
  payload       jsonb NOT NULL DEFAULT '{}'::jsonb,
  dry_run       jsonb NOT NULL DEFAULT '{}'::jsonb,
  instruction   text CHECK (instruction IS NULL OR char_length(instruction) <= 4000),
  status        text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'running', 'applied', 'failed', 'rejected', 'expired')),
  approval_required boolean NOT NULL DEFAULT true,
  provider      text CHECK (provider IS NULL OR provider IN ('local', 'external')),
  model         text,
  decided_by    uuid,
  decided_at    timestamptz(6),
  second_by     uuid,
  second_at     timestamptz(6),
  second_reason text CHECK (second_reason IS NULL OR char_length(second_reason) <= 1000),
  decision_reason text CHECK (decision_reason IS NULL OR char_length(decision_reason) <= 1000),
  finished_at   timestamptz(6),
  error_code    text CHECK (error_code IS NULL OR char_length(error_code) <= 120),
  result        jsonb,
  created_at    timestamptz(6) NOT NULL DEFAULT now(),
  UNIQUE (user_id, client_id)
);
COMMENT ON TABLE ai_write_requests IS 'AI write (2020): the audit of every write proposal and its outcome. Rows are never deleted by the product; the model only proposes, an approved proposal runs through the existing doors as the user.';
CREATE INDEX IF NOT EXISTS ai_write_requests_user_idx ON ai_write_requests (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_write_requests_day_idx ON ai_write_requests (created_at DESC);

ALTER TABLE ai_write_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_write_requests ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'ai_write_keys' AND policyname = 'ai_write_keys_door') THEN
    CREATE POLICY ai_write_keys_door ON ai_write_keys FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'ai_write_requests' AND policyname = 'ai_write_requests_door') THEN
    CREATE POLICY ai_write_requests_door ON ai_write_requests FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

-- The write block as stored, with the defaults (everything off, approval required) for what is missing.
CREATE OR REPLACE FUNCTION ai_write_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := public.ai_cfg(); w jsonb; d jsonb;
BEGIN
  d := '{"enabled": false, "scopes": {"draft_records": {"enabled": false, "approval_required": true}, "comments": {"enabled": false, "approval_required": true}, "status_moves": {"enabled": false, "approval_required": true}, "documents": {"enabled": false, "approval_required": true}}, "per_user_daily_writes": 20, "global_daily_writes": 500, "second_approver": false, "emergency_stop": false, "proposal_ttl_hours": 24, "maker_checker_scopes": ["status_moves", "documents"], "require_reason": false}'::jsonb;
  w := c -> 'write';
  IF w IS NULL OR jsonb_typeof(w) <> 'object' THEN RETURN d; END IF;
  RETURN d || w;
END $$;

-- What the screen needs. An admin sees the whole block and which scopes hold a token; everyone else only what is switched on.
CREATE OR REPLACE FUNCTION ai_write_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := public.ai_cfg(); w jsonb := public.ai_write_cfg(); adm boolean; usable boolean; sc text; sj jsonb := '{}'::jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  adm := public.app_actor_is_admin('ai', 'edit');
  usable := (c ->> 'access') = 'read_write' AND (w ->> 'enabled')::boolean AND NOT coalesce((w ->> 'emergency_stop')::boolean, false);
  FOREACH sc IN ARRAY ARRAY['draft_records', 'comments', 'status_moves', 'documents'] LOOP
    sj := sj || jsonb_build_object(sc, usable AND (w -> 'scopes' -> sc ->> 'enabled')::boolean AND EXISTS (SELECT 1 FROM public.ai_write_keys k WHERE k.scope = sc));
  END LOOP;
  IF NOT adm THEN
    RETURN jsonb_build_object('can_write', public.app_has_permission(public.app_actor(), 'ai', 'create') AND usable, 'scopes', sj, 'can_edit', false, 'second_approver', (w ->> 'second_approver')::boolean, 'proposal_ttl_hours', coalesce((w ->> 'proposal_ttl_hours')::int, 24), 'maker_checker_scopes', coalesce(w -> 'maker_checker_scopes', '["status_moves", "documents"]'::jsonb), 'require_reason', coalesce((w ->> 'require_reason')::boolean, false));
  END IF;
  RETURN jsonb_build_object(
    'can_write', public.app_has_permission(public.app_actor(), 'ai', 'create') AND usable, 'scopes', sj, 'can_edit', public.app_actor_region_filter('ai', 'edit') IS NULL,
    'second_approver', (w ->> 'second_approver')::boolean, 'write', w, 'access', c -> 'access', 'version', public.settings_etag('ai.config'),
    'has_key', (SELECT coalesce(jsonb_object_agg(k.scope, true), '{}'::jsonb) FROM public.ai_write_keys k),
    'usage', jsonb_build_object(
      'today', (SELECT count(*) FROM public.ai_write_requests WHERE created_at >= date_trunc('day', now())),
      'mine_today', (SELECT count(*) FROM public.ai_write_requests WHERE created_at >= date_trunc('day', now()) AND user_id = public.app_actor())));
END $$;

CREATE OR REPLACE FUNCTION admin_set_ai_write_config(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; sc text; scopes text[] := ARRAY['draft_records', 'comments', 'status_moves', 'documents'];
BEGIN
  -- grant-gate: admin only. app_actor() must be signed in and calc_require_admin('ai') passes before any write; a reason is required.
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x NOT IN ('enabled', 'scopes', 'per_user_daily_writes', 'global_daily_writes', 'second_approver', 'emergency_stop', 'proposal_ttl_hours', 'maker_checker_scopes', 'require_reason'))
     OR jsonb_typeof(p_body -> 'enabled') <> 'boolean'
     OR (p_body ? 'second_approver' AND jsonb_typeof(p_body -> 'second_approver') <> 'boolean')
     OR (p_body ? 'emergency_stop' AND jsonb_typeof(p_body -> 'emergency_stop') <> 'boolean')
     OR (p_body ? 'require_reason' AND jsonb_typeof(p_body -> 'require_reason') <> 'boolean')
     OR (p_body ? 'proposal_ttl_hours' AND (jsonb_typeof(p_body -> 'proposal_ttl_hours') <> 'number' OR (p_body ->> 'proposal_ttl_hours')::numeric NOT BETWEEN 1 AND 168))
     OR (p_body ? 'maker_checker_scopes' AND (jsonb_typeof(p_body -> 'maker_checker_scopes') <> 'array' OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_body -> 'maker_checker_scopes') v WHERE v NOT IN ('draft_records', 'comments', 'status_moves', 'documents'))))
     OR jsonb_typeof(p_body -> 'scopes') <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body -> 'scopes') x WHERE x <> ALL (scopes))
     OR jsonb_typeof(p_body -> 'per_user_daily_writes') <> 'number' OR (p_body ->> 'per_user_daily_writes')::numeric NOT BETWEEN 1 AND 500
     OR (p_body ->> 'per_user_daily_writes')::numeric <> trunc((p_body ->> 'per_user_daily_writes')::numeric)
     OR jsonb_typeof(p_body -> 'global_daily_writes') <> 'number' OR (p_body ->> 'global_daily_writes')::numeric NOT BETWEEN 1 AND 50000
     OR (p_body ->> 'global_daily_writes')::numeric <> trunc((p_body ->> 'global_daily_writes')::numeric) THEN
    PERFORM public.wfe_err1('/write', 'invalid', 'The write block is {enabled, scopes {draft_records, comments, status_moves, documents} each {enabled, approval_required}, per_user_daily_writes 1..500, global_daily_writes 1..50000, second_approver, emergency_stop, proposal_ttl_hours 1..168, maker_checker_scopes, require_reason (optional)}.');
  END IF;
  FOREACH sc IN ARRAY scopes LOOP
    IF jsonb_typeof(p_body -> 'scopes' -> sc) <> 'object'
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body -> 'scopes' -> sc) x WHERE x NOT IN ('enabled', 'approval_required'))
       OR jsonb_typeof(p_body -> 'scopes' -> sc -> 'enabled') <> 'boolean'
       OR jsonb_typeof(p_body -> 'scopes' -> sc -> 'approval_required') <> 'boolean' THEN
      PERFORM public.wfe_err1(concat('/scopes/', sc), 'invalid', 'A scope is {enabled, approval_required}, both true or false.');
    END IF;
  END LOOP;
  PERFORM 1 FROM public.settings WHERE key = 'ai.config' FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('ai.config') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  cur := public.ai_write_cfg();
  IF NOT p_body ? 'second_approver' THEN p_body := p_body || jsonb_build_object('second_approver', cur -> 'second_approver'); END IF;
  IF NOT p_body ? 'proposal_ttl_hours' THEN p_body := p_body || jsonb_build_object('proposal_ttl_hours', coalesce(cur -> 'proposal_ttl_hours', '24'::jsonb)); END IF;
  IF NOT p_body ? 'maker_checker_scopes' THEN p_body := p_body || jsonb_build_object('maker_checker_scopes', coalesce(cur -> 'maker_checker_scopes', '["status_moves", "documents"]'::jsonb)); END IF;
  IF NOT p_body ? 'require_reason' THEN p_body := p_body || jsonb_build_object('require_reason', coalesce(cur -> 'require_reason', 'false'::jsonb)); END IF;
  IF cur = p_body THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the AI write configuration.')); END IF;
  UPDATE public.settings SET value = public.ai_cfg() || jsonb_build_object('write', p_body), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'ai.config';
  PERFORM public.log_audit_write('ai_write_config_update', 'setting', 'ai.config', jsonb_build_object('write', cur), jsonb_build_object('write', p_body), btrim(p_reason));
  RETURN public.ai_write_state();
END $$;

CREATE OR REPLACE FUNCTION admin_set_ai_write_key(p_scope text, p_enc text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: admin only. app_actor() must be signed in and calc_require_admin('ai') passes before the key is stored; a reason is required.
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_scope IS NULL OR p_scope NOT IN ('draft_records', 'comments', 'status_moves', 'documents') THEN
    PERFORM public.wfe_err1('/scope', 'invalid', 'The scope is draft_records, comments, status_moves or documents.');
  END IF;
  IF p_enc IS NULL OR p_enc NOT LIKE 'v1:%' OR char_length(p_enc) > 4000 THEN
    PERFORM public.wfe_err1('/key', 'invalid', 'The key is missing or too long.');
  END IF;
  INSERT INTO public.ai_write_keys (scope, key_enc, updated_by, updated_at) VALUES (p_scope, p_enc, public.app_actor(), clock_timestamp())
  ON CONFLICT (scope) DO UPDATE SET key_enc = EXCLUDED.key_enc, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('ai_write_key_update', 'setting', 'ai.config', NULL, jsonb_build_object('scope', p_scope, 'has_key', true), btrim(p_reason));
  RETURN public.ai_write_state();
END $$;

CREATE OR REPLACE FUNCTION ai_write_key_enc(p_scope text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE e text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_scope IS NULL OR p_scope NOT IN ('draft_records', 'comments', 'status_moves', 'documents') THEN RETURN NULL; END IF;
  SELECT key_enc INTO e FROM public.ai_write_keys WHERE scope = p_scope;
  RETURN e;
END $$;

-- The one gate every write step passes: mode, write switch, scope switch, token, the right, the daily write caps.
-- Returns {approval_required}. A status move always needs an approval, whatever the scope switch says.
CREATE OR REPLACE FUNCTION ai_write_gate(p_scope text, p_count boolean DEFAULT true) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); c jsonb := public.ai_cfg(); w jsonb := public.ai_write_cfg();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_scope IS NULL OR p_scope NOT IN ('draft_records', 'comments', 'status_moves', 'documents') THEN
    PERFORM public.wfe_err1('/scope', 'invalid', 'The scope is draft_records, comments, status_moves or documents.');
  END IF;
  IF coalesce((w ->> 'emergency_stop')::boolean, false) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'AI writing is stopped by the emergency stop.'));
  END IF;
  IF (c ->> 'access') <> 'read_write' OR NOT (w ->> 'enabled')::boolean OR NOT (w -> 'scopes' -> p_scope ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'AI writing is switched off for this scope.'));
  END IF;
  IF NOT public.app_has_permission(public.app_actor(), 'ai', 'create') THEN RAISE EXCEPTION 'AI writing needs the ai.write right' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ai_write_keys WHERE scope = p_scope) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This scope has no write token yet.'));
  END IF;
  IF p_count AND ((SELECT count(*) FROM public.ai_write_requests WHERE created_at >= date_trunc('day', now()) AND user_id = a) >= (w ->> 'per_user_daily_writes')::int
     OR (SELECT count(*) FROM public.ai_write_requests WHERE created_at >= date_trunc('day', now())) >= (w ->> 'global_daily_writes')::int) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The daily AI write limit is reached.'));
  END IF;
  RETURN jsonb_build_object('approval_required', p_scope = 'status_moves' OR (w -> 'scopes' -> p_scope ->> 'approval_required')::boolean);
END $$;

CREATE OR REPLACE FUNCTION ai_write_propose(p_client_id text, p_scope text, p_kind text, p_target jsonb, p_payload jsonb, p_dry jsonb, p_instruction text, p_provider text, p_model text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); g jsonb; r public.ai_write_requests%ROWTYPE;
BEGIN
  -- grant-gate: the caller gate. ai_write_gate() checks the signed-in actor, the AI write switch and the caller's right for the scope before any row is written; the row is owned by app_actor().
  g := public.ai_write_gate(p_scope, true);
  SELECT * INTO r FROM public.ai_write_requests WHERE user_id = a AND client_id = p_client_id;
  IF NOT FOUND THEN
    INSERT INTO public.ai_write_requests (user_id, client_id, scope, kind, target, payload, dry_run, instruction, approval_required, provider, model)
    VALUES (a, p_client_id, p_scope, p_kind, coalesce(p_target, '{}'::jsonb), coalesce(p_payload, '{}'::jsonb), coalesce(p_dry, '{}'::jsonb),
            CASE WHEN (public.ai_cfg() ->> 'keep_text')::boolean THEN left(p_instruction, 4000) END, (g ->> 'approval_required')::boolean, p_provider, left(p_model, 120))
    RETURNING * INTO r;
    PERFORM public.log_audit_write('ai_write_proposed', 'ai_write', r.id::text, NULL, jsonb_build_object('scope', r.scope, 'kind', r.kind, 'target', r.target, 'approval_required', r.approval_required), 'AI write proposal');
  END IF;
  RETURN to_jsonb(r) - 'user_id';
END $$;

-- Settles a proposal: only the person who asked for it. Approve moves it to running (one execution only); reject closes it.
CREATE OR REPLACE FUNCTION ai_write_decide(p_id uuid, p_approve boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r public.ai_write_requests%ROWTYPE;
BEGIN
  -- grant-gate: owner decision. app_actor() must be signed in and the request row is read only where user_id is that actor.
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.ai_write_requests WHERE id = p_id AND user_id = a FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF r.status <> 'proposed' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This proposal is already settled.')); END IF;
  IF coalesce((public.ai_write_cfg() ->> 'require_reason')::boolean, false) AND char_length(btrim(coalesce(p_reason, ''))) < 3 THEN
    PERFORM public.wfe_err1('/reason', 'invalid', 'A reason of at least 3 characters is required for this decision.');
  END IF;
  IF p_approve THEN
    PERFORM public.ai_write_gate(r.scope, false);
    IF ((public.ai_write_cfg() ->> 'second_approver')::boolean OR coalesce(public.ai_write_cfg() -> 'maker_checker_scopes', '["status_moves", "documents"]'::jsonb) ? r.scope) AND r.second_by IS NULL THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A second person with the ai.write right must approve this first (maker-checker).'));
    END IF;
    IF r.created_at < now() - make_interval(hours => coalesce((public.ai_write_cfg() ->> 'proposal_ttl_hours')::int, 24)) THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This proposal has expired. Ask again.')); END IF;
  END IF;
  UPDATE public.ai_write_requests SET status = CASE WHEN p_approve THEN 'running' ELSE 'rejected' END, decided_by = a, decided_at = clock_timestamp(),
         decision_reason = left(btrim(p_reason), 1000), finished_at = CASE WHEN p_approve THEN NULL ELSE clock_timestamp() END WHERE id = p_id RETURNING * INTO r;
  PERFORM public.log_audit_write(CASE WHEN p_approve THEN 'ai_write_approved' ELSE 'ai_write_rejected' END, 'ai_write', r.id::text, NULL, jsonb_build_object('scope', r.scope, 'kind', r.kind), coalesce(nullif(btrim(p_reason), ''), 'AI write decision'));
  RETURN to_jsonb(r) - 'user_id';
END $$;

-- The optional second approval (write.second_approver, off by default): another person who holds ai.write (never the asker) confirms the proposal;
-- the asker then approves it and it runs as the asker. The second person never runs anything as themselves.
CREATE OR REPLACE FUNCTION ai_write_second(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r public.ai_write_requests%ROWTYPE;
BEGIN
  -- grant-gate: second approver. app_actor() must be signed in, the second-approver setting must be on, the actor must not be the requester, and ai_write_gate() checks the AI write right for the scope.
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.ai_write_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR r.user_id = a THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT (public.ai_write_cfg() ->> 'second_approver')::boolean
     AND NOT (coalesce(public.ai_write_cfg() -> 'maker_checker_scopes', '["status_moves", "documents"]'::jsonb) ? r.scope) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A second approval is not switched on for this scope.'));
  END IF;
  IF r.status <> 'proposed' OR r.second_by IS NOT NULL THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This proposal is already settled or already has a second approval.')); END IF;
  IF r.created_at < now() - make_interval(hours => coalesce((public.ai_write_cfg() ->> 'proposal_ttl_hours')::int, 24)) THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This proposal has expired.')); END IF;
  PERFORM public.ai_write_gate(r.scope, false);
  UPDATE public.ai_write_requests SET second_by = a, second_at = clock_timestamp(), second_reason = left(btrim(p_reason), 1000) WHERE id = p_id RETURNING * INTO r;
  PERFORM public.log_audit_write('ai_write_second_approved', 'ai_write', r.id::text, NULL, jsonb_build_object('scope', r.scope, 'kind', r.kind), coalesce(nullif(btrim(p_reason), ''), 'AI write second approval'));
  RETURN to_jsonb(r) - 'user_id';
END $$;

CREATE OR REPLACE FUNCTION ai_write_finish(p_id uuid, p_ok boolean, p_error text, p_result jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r public.ai_write_requests%ROWTYPE;
BEGIN
  -- grant-gate: owner result. app_actor() must be signed in and only the request row of that actor can be finished.
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.ai_write_requests SET status = CASE WHEN p_ok THEN 'applied' ELSE 'failed' END, finished_at = clock_timestamp(),
         error_code = left(p_error, 120), result = p_result
   WHERE id = p_id AND user_id = a AND status = 'running' RETURNING * INTO r;
  IF NOT FOUND THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This proposal is not running.')); END IF;
  PERFORM public.log_audit_write(CASE WHEN p_ok THEN 'ai_write_applied' ELSE 'ai_write_failed' END, 'ai_write', r.id::text, NULL, jsonb_build_object('scope', r.scope, 'kind', r.kind, 'error', r.error_code), 'AI write outcome');
  RETURN to_jsonb(r) - 'user_id';
END $$;

-- The caller's own requests, newest first; an admin of `ai` also sees everyone's (with the person). p_pending: the proposals of other people that
-- wait for a second approval, for a person who holds ai.write while the second approval is on.
CREATE OR REPLACE FUNCTION ai_write_list(p_all boolean DEFAULT false, p_pending boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); allv boolean; pend boolean;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  allv := p_all AND public.app_actor_is_admin('ai', 'edit');
  pend := p_pending AND ((public.ai_write_cfg() ->> 'second_approver')::boolean OR jsonb_array_length(coalesce(public.ai_write_cfg() -> 'maker_checker_scopes', '[]'::jsonb)) > 0) AND public.app_has_permission(public.app_actor(), 'ai', 'create');
  RETURN coalesce((SELECT jsonb_agg(x ORDER BY x.created_at DESC) FROM (
    SELECT q.id, q.scope, q.kind, q.target, q.payload, q.dry_run, q.status, q.approval_required, q.error_code, q.result, q.created_at, q.decided_at, q.finished_at,
           q.provider, q.model, CASE WHEN allv THEN public.wfe_user_ref(q.user_id) ELSE NULL END AS requested_by, q.user_id = a AS mine, q.second_by IS NOT NULL AS second_approved
      FROM public.ai_write_requests q
     WHERE CASE WHEN pend THEN q.status = 'proposed' AND q.second_by IS NULL AND q.user_id <> a AND q.created_at >= now() - make_interval(hours => coalesce((public.ai_write_cfg() ->> 'proposal_ttl_hours')::int, 24)) AND ((public.ai_write_cfg() ->> 'second_approver')::boolean OR coalesce(public.ai_write_cfg() -> 'maker_checker_scopes', '[]'::jsonb) ? q.scope) ELSE allv OR q.user_id = a END
     ORDER BY q.created_at DESC LIMIT 100) x), '[]'::jsonb);
END $$;

-- Retention (the same retention_days as the per-use audit, default 365): the daily sweep also deletes SETTLED write requests older than that.
-- A proposal still waiting or running is never deleted. The instruction text is stored only while keep_text is on (like the prompt text of ai_calls).
CREATE OR REPLACE FUNCTION ai_retention_tick() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE days int; n int; m int;
BEGIN
  -- grant-gate: signed job context. The retention job is the only caller: app_ctx() must name job_name ai_retention.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'ai_retention' THEN RAISE EXCEPTION 'not the ai_retention job' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: the named signed job
  days := coalesce((public.ai_cfg() ->> 'retention_days')::int, 365);
  days := greatest(7, least(3650, days));
  DELETE FROM public.ai_calls WHERE created_at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE public.ai_write_requests SET status = 'expired', finished_at = clock_timestamp()
   WHERE status = 'proposed' AND created_at < now() - make_interval(hours => coalesce((public.ai_write_cfg() ->> 'proposal_ttl_hours')::int, 24));
  DELETE FROM public.ai_write_requests WHERE status IN ('applied', 'failed', 'rejected', 'expired') AND created_at < now() - make_interval(days => days);
  GET DIAGNOSTICS m = ROW_COUNT;
  RETURN n + m;
END $$;

-- admin_set_ai_config keeps the stored write block (the connection screen does not send it), patched in place.
DO $$
DECLARE def text; anchor text := 'UPDATE public.settings SET value = p_body, updated_by';
BEGIN
  def := pg_get_functiondef('public.admin_set_ai_config(jsonb,text,integer)'::regprocedure);
  IF position('''write''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'admin_set_ai_config: the update anchor was not found'; END IF;
    EXECUTE replace(def, anchor, 'UPDATE public.settings SET value = CASE WHEN cur ? ''write'' THEN p_body || jsonb_build_object(''write'', cur -> ''write'') ELSE p_body END, updated_by');
  END IF;
END $$;

-- data reset: configuration and audit (KEEP), patched in place (0361 pattern)
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''ai_write_keys''' IN def) = 0 THEN
    IF position('''phase_gate_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    EXECUTE replace(def, '''phase_gate_rules''', '''phase_gate_rules'', ''ai_write_keys'', ''ai_write_requests''');
  END IF;
END $$;

ALTER TABLE public.ai_write_keys OWNER TO pmis_definer;
ALTER TABLE public.ai_write_requests OWNER TO pmis_definer;
REVOKE ALL ON public.ai_write_keys FROM PUBLIC;
REVOKE ALL ON public.ai_write_requests FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON public.ai_write_keys, public.ai_write_requests TO pmis_definer;
GRANT SELECT, UPDATE ON public.ai_write_keys, public.ai_write_requests TO pmis_reset_owner;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ai_write_cfg()', 'ai_write_state()', 'admin_set_ai_write_config(jsonb,text,integer)', 'admin_set_ai_write_key(text,text,text)',
                           'ai_write_key_enc(text)', 'ai_write_gate(text,boolean)', 'ai_write_propose(text,text,text,jsonb,jsonb,jsonb,text,text,text)',
                           'ai_write_decide(uuid,boolean,text)', 'ai_write_second(uuid,text)', 'ai_write_finish(uuid,boolean,text,jsonb)', 'ai_write_list(boolean,boolean)', 'ai_retention_tick()', 'admin_set_ai_config(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ai_write_applied_migration', 'workflow', NULL,
        jsonb_build_object('setting', 'ai.config', 'tables', jsonb_build_array('ai_write_keys', 'ai_write_requests'),
                           'doors', jsonb_build_array('ai_write_cfg', 'ai_write_state', 'admin_set_ai_write_config', 'admin_set_ai_write_key', 'ai_write_key_enc', 'ai_write_gate', 'ai_write_propose', 'ai_write_decide', 'ai_write_second', 'ai_write_finish', 'ai_write_list')),
        'AI write side (migration 2020). Off by default.');
