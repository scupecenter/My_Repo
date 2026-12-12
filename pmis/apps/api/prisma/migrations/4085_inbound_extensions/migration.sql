-- 4085_inbound_extensions (links review gap 12, extensions): additive. Mirror of apps/api/prisma/migrations/4085_inbound_extensions/migration.sql (byte-identical).
-- 1. user and external team fields can be mapped (a user by e-mail address, a team by its name; each must match exactly one active row).
-- 2. a source can UPDATE existing records: mode propose_change + a match field. The change is staged in inbound_proposals and a system administrator applies or
--    declines it; applying edits the open entry record, or opens a new version of an approved one and edits that. Nothing is ever applied or submitted by the push itself.
--    A job has no signed-in person, so the push cannot write to a record; the person who applies it does, under their own rights.
-- 3. the entry holders notice is already sent by fa_new_draft (the site's region is passed to it); a register row without holders notifies nobody.

ALTER TABLE inbound_sources ADD COLUMN IF NOT EXISTS mode text NOT NULL DEFAULT 'create_draft' CHECK (mode IN ('create_draft', 'propose_change'));
ALTER TABLE inbound_sources ADD COLUMN IF NOT EXISTS match_field text;

CREATE TABLE IF NOT EXISTS inbound_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES inbound_sources (id),
  request_id uuid REFERENCES inbound_requests (id),
  record_id uuid NOT NULL,
  patch jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'applied', 'declined', 'stale')),
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid,
  decided_at timestamptz,
  decision_reason text,
  result_record_id uuid
);
CREATE INDEX IF NOT EXISTS inbound_proposals_source_idx ON inbound_proposals (source_id, status, created_at DESC);
REVOKE ALL ON inbound_proposals FROM PUBLIC;

-- Row security forced, one definer-only policy (the standard of 9178): only the door-owner roles reach the rows; pmis_app sees and writes none.
ALTER TABLE inbound_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE inbound_proposals FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_definer ON inbound_proposals;
CREATE POLICY rls_definer ON inbound_proposals TO pmis_definer, pmis_reset_owner USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION inbound_map_body(p_source uuid, p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s public.inbound_sources%ROWTYPE; m jsonb; v jsonb; f public.register_fields%ROWTYPE; out jsonb := '{}'::jsonb; errs jsonb := '[]'::jsonb; txt text;
BEGIN
  SELECT * INTO s FROM public.inbound_sources WHERE id = p_source;
  IF NOT FOUND THEN RETURN jsonb_build_object('mapped', '{}'::jsonb, 'errors', jsonb_build_array('no_source')); END IF;
  IF jsonb_typeof(p_body) <> 'object' THEN RETURN jsonb_build_object('mapped', '{}'::jsonb, 'errors', jsonb_build_array('body_not_object')); END IF;
  FOR m IN SELECT * FROM jsonb_array_elements(s.field_map) LOOP
    v := p_body #> string_to_array(m ->> 'from', '.');
    IF v IS NULL OR jsonb_typeof(v) = 'null' THEN CONTINUE; END IF;
    SELECT * INTO f FROM public.register_fields x WHERE x.register_key = s.register_key AND x.code = m ->> 'to';
    IF NOT FOUND THEN errs := errs || to_jsonb('unknown_field:' || (m ->> 'to')); CONTINUE; END IF;
    IF jsonb_typeof(v) NOT IN ('string', 'number', 'boolean') THEN errs := errs || to_jsonb('not_a_value:' || (m ->> 'from')); CONTINUE; END IF;
    txt := v #>> '{}';
    IF char_length(txt) > 2000 THEN errs := errs || to_jsonb('too_long:' || (m ->> 'from')); CONTINUE; END IF;
    BEGIN
      IF f.field_type = 'number' THEN
        out := out || jsonb_build_object(f.code, txt::numeric);
      ELSIF f.field_type = 'date' THEN
        out := out || jsonb_build_object(f.code, to_char(txt::date, 'YYYY-MM-DD'));
      ELSIF f.field_type = 'yes_no' THEN
        out := out || jsonb_build_object(f.code, lower(txt) IN ('true', 'yes', '1'));
        IF lower(txt) NOT IN ('true', 'false', 'yes', 'no', '1', '0') THEN errs := errs || to_jsonb('not_yes_no:' || (m ->> 'from')); END IF;
      ELSIF f.field_type = 'user' THEN
        -- the sender names the person by e-mail address; the register keeps the user id. One active, not deleted account or the request is refused.
        IF (SELECT count(*) FROM public.users u WHERE lower(u.email) = lower(btrim(txt)) AND u.deleted_at IS NULL AND u.status = 'active') = 1 THEN
          out := out || jsonb_build_object(f.code, (SELECT u.id::text FROM public.users u WHERE lower(u.email) = lower(btrim(txt)) AND u.deleted_at IS NULL AND u.status = 'active'));
        ELSE
          errs := errs || to_jsonb('unknown_user:' || (m ->> 'from'));
        END IF;
      ELSIF f.field_type = 'external_team' THEN
        -- the sender names the team by its name; exactly one active team must carry it
        IF (SELECT count(*) FROM public.external_teams t WHERE lower(t.name) = lower(btrim(txt)) AND t.is_active) = 1 THEN
          out := out || jsonb_build_object(f.code, (SELECT t.id::text FROM public.external_teams t WHERE lower(t.name) = lower(btrim(txt)) AND t.is_active));
        ELSE
          errs := errs || to_jsonb('unknown_team:' || (m ->> 'from'));
        END IF;
      ELSIF f.field_type = 'list' AND jsonb_typeof(f.options) = 'array' AND NOT (f.options ? txt) THEN
        errs := errs || to_jsonb('not_an_option:' || (m ->> 'from'));
      ELSIF f.field_type IN ('text', 'list') THEN
        out := out || jsonb_build_object(f.code, txt);
      ELSE
        errs := errs || to_jsonb('unsupported_type:' || f.code);
      END IF;
    EXCEPTION WHEN OTHERS THEN
      errs := errs || to_jsonb('bad_value:' || (m ->> 'from'));
    END;
  END LOOP;
  IF out = '{}'::jsonb AND jsonb_array_length(errs) = 0 THEN errs := errs || to_jsonb('nothing_mapped'::text); END IF;
  RETURN jsonb_build_object('mapped', out, 'errors', errs);
END $$;

CREATE OR REPLACE FUNCTION admin_save_inbound_source(p_id uuid, p_code text, p_label text, p_register text, p_type text, p_site uuid, p_map jsonb, p_enabled boolean,
  p_dry_run boolean, p_cap integer, p_rate integer, p_ips text[], p_reason text, p_rev integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE errs jsonb := '[]'::jsonb; cur public.inbound_sources%ROWTYPE; d public.register_definitions%ROWTYPE; m jsonb; froms text[] := '{}'; tos text[] := '{}'; ip text; before jsonb; after jsonb;
        mp jsonb := coalesce(p_map, '[]'::jsonb); en boolean := coalesce(p_enabled, false);
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.inbound_sources WHERE id = p_id FOR UPDATE;
  IF FOUND THEN
    IF p_rev IS NOT NULL AND p_rev <> cur.rev THEN PERFORM public.wf_err('precondition_failed'); END IF;
    IF cur.archived_at IS NOT NULL THEN PERFORM public.wf_err('conflict'); END IF;
    IF p_code IS DISTINCT FROM cur.code THEN errs := errs || public.reg_err_item('/code', 'immutable', 'The code of a source cannot change.'); END IF;
  END IF;
  IF p_code IS NULL OR p_code !~ '^[a-z][a-z0-9_-]{2,39}$' THEN errs := errs || public.reg_err_item('/code', 'invalid', '3 to 40 characters: lower case letters, digits, - and _, starting with a letter.'); END IF;
  IF char_length(btrim(coalesce(p_label, ''))) NOT BETWEEN 1 AND 120 THEN errs := errs || public.reg_err_item('/label', 'invalid', 'A label of 1 to 120 characters.'); END IF;
  SELECT * INTO d FROM public.register_definitions WHERE register_key = p_register;
  IF NOT FOUND THEN
    errs := errs || public.reg_err_item('/register_key', 'invalid', 'A register of the system.');
  ELSE
    IF p_type IS NOT NULL AND NOT (p_type = ANY (d.record_types)) THEN errs := errs || public.reg_err_item('/record_type', 'invalid', 'A record type of the register.'); END IF;
    IF d.site_scoped AND (p_site IS NULL OR NOT EXISTS (SELECT 1 FROM public.sites x WHERE x.id = p_site)) THEN errs := errs || public.reg_err_item('/site_id', 'required', 'This register is kept per site: choose the site the drafts belong to.'); END IF;
    IF NOT d.site_scoped AND p_site IS NOT NULL THEN errs := errs || public.reg_err_item('/site_id', 'invalid', 'This register is not kept per site.'); END IF;
  END IF;
  IF jsonb_typeof(mp) <> 'array' OR jsonb_array_length(mp) > 40 THEN
    errs := errs || public.reg_err_item('/field_map', 'invalid', 'A list of at most 40 entries.');
  ELSE
    FOR m IN SELECT * FROM jsonb_array_elements(mp) LOOP
      IF jsonb_typeof(m) <> 'object' OR (SELECT count(*) FROM jsonb_object_keys(m) q WHERE q NOT IN ('from', 'to')) > 0 OR (m ->> 'from') IS NULL OR (m ->> 'to') IS NULL
         OR (m ->> 'from') !~ '^[A-Za-z0-9_]{1,40}(\.[A-Za-z0-9_]{1,40}){0,3}$' THEN
        errs := errs || public.reg_err_item('/field_map', 'invalid', 'Each entry has from (a key or a dotted path of the body) and to (a field of the register).');
      ELSIF (m ->> 'from') = ANY (froms) OR (m ->> 'to') = ANY (tos) THEN
        errs := errs || public.reg_err_item('/field_map', 'duplicate', 'A key and a field appear once each.');
      ELSIF d.register_key IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = d.register_key AND f.code = m ->> 'to' AND NOT f.derived
                AND f.field_type IN ('text', 'number', 'date', 'list', 'yes_no', 'user', 'external_team')) THEN
        errs := errs || public.reg_err_item('/field_map', 'invalid', 'The target must be a typed (not derived) text, number, date, list, yes/no, user or external team field of the register.');
      END IF;
      froms := froms || (m ->> 'from'); tos := tos || (m ->> 'to');
    END LOOP;
  END IF;
  IF p_cap IS NULL OR p_cap NOT BETWEEN 1 AND 5000 THEN errs := errs || public.reg_err_item('/daily_cap', 'invalid', '1 to 5000.'); END IF;
  IF p_rate IS NULL OR p_rate NOT BETWEEN 1 AND 600 THEN errs := errs || public.reg_err_item('/rate_per_min', 'invalid', '1 to 600.'); END IF;
  IF coalesce(cardinality(p_ips), 0) > 50 THEN errs := errs || public.reg_err_item('/ip_allowlist', 'invalid', 'At most 50 addresses or ranges.'); END IF;
  FOREACH ip IN ARRAY coalesce(p_ips, '{}') LOOP
    BEGIN PERFORM ip::inet; EXCEPTION WHEN OTHERS THEN errs := errs || public.reg_err_item('/ip_allowlist', 'invalid', 'An address or a range, such as 203.0.113.7 or 203.0.113.0/24.'); EXIT; END;
  END LOOP;
  IF en AND (jsonb_typeof(mp) <> 'array' OR jsonb_array_length(mp) = 0) THEN errs := errs || public.reg_err_item('/enabled', 'invalid', 'Add at least one field map entry before switching a source on.'); END IF;
  IF en AND NOT EXISTS (SELECT 1 FROM public.inbound_keys k WHERE k.source_id = p_id AND k.status = 'active') THEN errs := errs || public.reg_err_item('/enabled', 'invalid', 'Create a signing key before switching a source on.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  IF cur.id IS NULL THEN
    INSERT INTO public.inbound_sources (id, code, label, register_key, record_type, site_id, field_map, enabled, dry_run, daily_cap, rate_per_min, ip_allowlist, created_by)
    VALUES (p_id, p_code, btrim(p_label), p_register, p_type, p_site, mp, false, true, p_cap, p_rate, coalesce(p_ips, '{}'), public.app_actor());
    before := NULL;
  ELSE
    before := jsonb_build_object('label', cur.label, 'register_key', cur.register_key, 'record_type', cur.record_type, 'site_id', cur.site_id, 'field_map', cur.field_map, 'enabled', cur.enabled,
      'dry_run', cur.dry_run, 'daily_cap', cur.daily_cap, 'rate_per_min', cur.rate_per_min, 'ip_allowlist', to_jsonb(cur.ip_allowlist));
    UPDATE public.inbound_sources SET label = btrim(p_label), register_key = p_register, record_type = p_type, site_id = p_site, field_map = mp, enabled = en,
      dry_run = coalesce(p_dry_run, dry_run), daily_cap = p_cap, rate_per_min = p_rate, ip_allowlist = coalesce(p_ips, '{}'), rev = rev + 1, updated_at = clock_timestamp() WHERE id = p_id;
  END IF;
  SELECT * INTO cur FROM public.inbound_sources WHERE id = p_id;
  after := jsonb_build_object('code', cur.code, 'label', cur.label, 'register_key', cur.register_key, 'record_type', cur.record_type, 'site_id', cur.site_id, 'field_map', cur.field_map,
    'enabled', cur.enabled, 'dry_run', cur.dry_run, 'daily_cap', cur.daily_cap, 'rate_per_min', cur.rate_per_min, 'ip_allowlist', to_jsonb(cur.ip_allowlist));
  PERFORM public.log_audit_write('inbound_source_save', 'inbound_source', p_id::text, before, after, btrim(p_reason));
  RETURN public.inbound_overview_json();
END $$;

CREATE OR REPLACE FUNCTION inbound_ingest(p_request uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.inbound_requests%ROWTYPE; s public.inbound_sources%ROWTYPE; res jsonb; draft uuid; reg int; st text; why text;
BEGIN
  SELECT * INTO r FROM public.inbound_requests WHERE id = p_request FOR UPDATE;
  IF NOT FOUND OR r.status NOT IN ('accepted', 'retry') OR r.payload IS NULL THEN RETURN coalesce(r.status, 'missing'); END IF;
  SELECT * INTO s FROM public.inbound_sources WHERE id = r.source_id;
  IF NOT s.enabled OR s.archived_at IS NOT NULL THEN
    UPDATE public.inbound_requests SET status = 'dead', reason = 'source_off', payload = NULL, next_attempt_at = NULL WHERE id = r.id;
    RETURN 'dead';
  END IF;
  res := public.inbound_map_body(s.id, r.payload);
  IF jsonb_array_length(res -> 'errors') > 0 THEN
    UPDATE public.inbound_requests SET status = 'rejected', reason = left((res -> 'errors' ->> 0), 200), payload = NULL, next_attempt_at = NULL, attempts = attempts + 1 WHERE id = r.id;
    RETURN 'rejected';
  END IF;
  IF s.mode = 'propose_change' THEN
    -- an update of an existing record: find the one current record with the same match key and stage the change for a person to apply
    DECLARE mk text := res -> 'mapped' ->> s.match_field; hit uuid; hits int; pid uuid;
    BEGIN
      IF mk IS NULL THEN
        UPDATE public.inbound_requests SET status = 'rejected', reason = 'no_match_key', payload = NULL, next_attempt_at = NULL, attempts = attempts + 1 WHERE id = r.id;
        RETURN 'rejected';
      END IF;
      SELECT count(*), (array_agg(x.id))[1] INTO hits, hit FROM public.register_records x
       WHERE x.register_key = s.register_key AND x.data ->> s.match_field = mk AND x.state <> 'voided'
         AND (s.site_id IS NULL OR x.site_id = s.site_id)
         AND NOT EXISTS (SELECT 1 FROM public.register_records y WHERE y.entity_id = x.entity_id AND y.version_no > x.version_no);
      IF hits <> 1 THEN
        UPDATE public.inbound_requests SET status = 'rejected', reason = CASE WHEN hits = 0 THEN 'no_match' ELSE 'ambiguous_match' END, payload = NULL, next_attempt_at = NULL, attempts = attempts + 1 WHERE id = r.id;
        RETURN 'rejected';
      END IF;
      IF s.dry_run THEN
        UPDATE public.inbound_requests SET status = 'dry_run', mapped = res -> 'mapped', record_id = hit, payload = NULL, next_attempt_at = NULL, attempts = attempts + 1 WHERE id = r.id;
        RETURN 'dry_run';
      END IF;
      INSERT INTO public.inbound_proposals (source_id, request_id, record_id, patch) VALUES (s.id, r.id, hit, res -> 'mapped') RETURNING id INTO pid;
      UPDATE public.inbound_requests SET status = 'accepted', mapped = res -> 'mapped', record_id = hit, payload = NULL, next_attempt_at = NULL, attempts = attempts + 1, reason = NULL WHERE id = r.id;
      RETURN 'accepted';
    END;
  END IF;
  IF s.dry_run THEN
    UPDATE public.inbound_requests SET status = 'dry_run', mapped = res -> 'mapped', payload = NULL, next_attempt_at = NULL, attempts = attempts + 1 WHERE id = r.id;
    RETURN 'dry_run';
  END IF;
  BEGIN
    SELECT x.region_id INTO reg FROM public.sites x WHERE x.id = s.site_id;
    draft := public.fa_new_draft(s.register_key, s.record_type, s.site_id, reg, res -> 'mapped');
    UPDATE public.inbound_requests SET status = 'accepted', mapped = res -> 'mapped', record_id = draft, payload = NULL, next_attempt_at = NULL, attempts = attempts + 1, reason = NULL WHERE id = r.id;
    RETURN 'accepted';
  EXCEPTION WHEN OTHERS THEN
    why := left(SQLERRM, 200);
    st := CASE WHEN r.attempts + 1 >= 5 THEN 'dead' ELSE 'retry' END;
    UPDATE public.inbound_requests SET status = st, reason = why, attempts = attempts + 1,
      next_attempt_at = CASE WHEN st = 'retry' THEN now() + (interval '1 minute' * power(3, least(attempts, 3))) END WHERE id = r.id;
    RETURN st;
  END;
END $$;

CREATE OR REPLACE FUNCTION inbound_overview_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('sources', coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id, 'code', s.code, 'label', s.label, 'register_key', s.register_key, 'record_type', s.record_type, 'site_id', s.site_id, 'field_map', s.field_map,
    'enabled', s.enabled, 'dry_run', s.dry_run, 'daily_cap', s.daily_cap, 'rate_per_min', s.rate_per_min, 'ip_allowlist', to_jsonb(s.ip_allowlist),
    'archived', s.archived_at IS NOT NULL, 'rev', s.rev, 'mode', s.mode, 'match_field', s.match_field,
    'pending_proposals', (SELECT count(*) FROM public.inbound_proposals q WHERE q.source_id = s.id AND q.status = 'pending'),
    'keys', (SELECT coalesce(jsonb_agg(jsonb_build_object('key_id', k.key_id, 'status', k.status, 'created_at', k.created_at, 'expires_at', k.expires_at, 'last_used_at', k.last_used_at) ORDER BY k.created_at), '[]'::jsonb)
               FROM public.inbound_keys k WHERE k.source_id = s.id),
    'today', (SELECT jsonb_build_object('accepted', count(*) FILTER (WHERE x.status = 'accepted'), 'dry_run', count(*) FILTER (WHERE x.status = 'dry_run'),
                'rejected', count(*) FILTER (WHERE x.status = 'rejected'), 'retry', count(*) FILTER (WHERE x.status IN ('retry', 'dead')))
                FROM public.inbound_requests x WHERE x.source_id = s.id AND x.received_at >= date_trunc('day', now()))
  ) ORDER BY s.code), '[]'::jsonb)) FROM public.inbound_sources s
$$;

-- Sets how a source treats a push: open an entry draft (default) or stage a change to an existing record found by a match field.
CREATE OR REPLACE FUNCTION admin_inbound_set_mode(p_id uuid, p_mode text, p_match_field text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.inbound_sources%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason of at least 3 characters.'))); END IF;
  SELECT * INTO cur FROM public.inbound_sources WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR cur.archived_at IS NOT NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_mode IS NULL OR p_mode NOT IN ('create_draft', 'propose_change') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/mode', 'invalid', 'create_draft or propose_change.')));
  END IF;
  IF p_mode = 'propose_change' AND (
       p_match_field IS NULL
       OR NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = cur.register_key AND f.code = p_match_field AND NOT f.derived AND f.field_type IN ('text', 'number', 'date', 'list'))
       OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(cur.field_map) m WHERE m ->> 'to' = p_match_field)
     ) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/match_field', 'invalid', 'A text, number, date or list field of the register that is also in the field map.')));
  END IF;
  UPDATE public.inbound_sources SET mode = p_mode, match_field = CASE WHEN p_mode = 'propose_change' THEN p_match_field END, rev = rev + 1, updated_at = clock_timestamp() WHERE id = p_id;
  PERFORM public.log_audit_write('inbound_source_mode', 'inbound_source', p_id::text, jsonb_build_object('mode', cur.mode, 'match_field', cur.match_field),
    jsonb_build_object('mode', p_mode, 'match_field', CASE WHEN p_mode = 'propose_change' THEN p_match_field END), btrim(p_reason));
  RETURN public.inbound_overview_json();
END $$;

CREATE OR REPLACE FUNCTION admin_inbound_proposals(p_source uuid, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN (SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC), '[]'::jsonb) FROM (
    SELECT p.id, p.record_id, p.patch, p.status, p.created_at, p.decided_at, p.decision_reason, p.result_record_id,
           (SELECT r.data FROM public.register_records r WHERE r.id = p.record_id) AS current_data
      FROM public.inbound_proposals p WHERE p.source_id = p_source ORDER BY p.created_at DESC LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)) q);
END $$;

-- Applies or declines one staged change, under the signed-in administrator's own rights (reg_save_record checks them). An open entry record is edited in place;
-- an approved one gets a NEW VERSION (never submitted here) that is edited; a record in review, or one that is no longer the current version, makes the change stale.
CREATE OR REPLACE FUNCTION admin_inbound_proposal_decide(p_id uuid, p_apply boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE p public.inbound_proposals%ROWTYPE; r public.register_records%ROWTYPE; target uuid; ver int; newer boolean;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason of at least 3 characters.'))); END IF;
  SELECT * INTO p FROM public.inbound_proposals WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p.status <> 'pending' THEN PERFORM public.wf_err('conflict'); END IF;
  IF NOT coalesce(p_apply, false) THEN
    UPDATE public.inbound_proposals SET status = 'declined', decided_by = public.app_actor(), decided_at = now(), decision_reason = btrim(p_reason) WHERE id = p.id;
    PERFORM public.log_audit_write('inbound_proposal_decline', 'inbound_proposal', p.id::text, NULL, jsonb_build_object('record_id', p.record_id), btrim(p_reason));
    RETURN jsonb_build_object('status', 'declined');
  END IF;
  SELECT * INTO r FROM public.register_records WHERE id = p.record_id;
  newer := FOUND AND EXISTS (SELECT 1 FROM public.register_records y WHERE y.entity_id = r.entity_id AND y.version_no > r.version_no);
  IF NOT FOUND OR newer OR r.state NOT IN ('entry', 'approved') THEN
    UPDATE public.inbound_proposals SET status = 'stale', decided_by = public.app_actor(), decided_at = now(),
      decision_reason = CASE WHEN NOT FOUND THEN 'record_missing' WHEN newer THEN 'not_current_version' ELSE 'record_in_flow' END WHERE id = p.id;
    RETURN jsonb_build_object('status', 'stale');
  END IF;
  target := r.id; ver := r.version;
  IF r.state = 'approved' THEN
    target := public.reg_new_version(r.id, ver);
    SELECT version INTO ver FROM public.register_records WHERE id = target;
  END IF;
  PERFORM public.reg_save_record(r.register_key, target, ver, NULL::uuid, NULL::text, p.patch, NULL::jsonb, NULL::uuid, false);
  UPDATE public.inbound_proposals SET status = 'applied', decided_by = public.app_actor(), decided_at = now(), decision_reason = btrim(p_reason), result_record_id = target WHERE id = p.id;
  PERFORM public.log_audit_write('inbound_proposal_apply', 'inbound_proposal', p.id::text, NULL, jsonb_build_object('record_id', p.record_id, 'result_record_id', target, 'fields', (SELECT jsonb_agg(k) FROM jsonb_object_keys(p.patch) k)), btrim(p_reason));
  RETURN jsonb_build_object('status', 'applied', 'record_id', target);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['inbound_map_body(uuid,jsonb)', 'inbound_ingest(uuid)', 'inbound_overview_json()', 'admin_inbound_set_mode(uuid,text,text,text)',
    'admin_inbound_proposals(uuid,integer)', 'admin_inbound_proposal_decide(uuid,boolean,text)',
    'admin_save_inbound_source(uuid,text,text,text,text,uuid,jsonb,boolean,boolean,integer,integer,text[],text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  GRANT SELECT, INSERT, UPDATE ON inbound_proposals TO pmis_definer;
  GRANT SELECT, UPDATE ON inbound_proposals TO pmis_reset_owner;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['admin_inbound_set_mode(uuid,text,text,text)', 'admin_inbound_proposals(uuid,integer)', 'admin_inbound_proposal_decide(uuid,boolean,text)',
      'admin_save_inbound_source(uuid,text,text,text,text,uuid,jsonb,boolean,boolean,integer,integer,text[],text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- Data reset: proposals are a log like the requests (patched in place, idempotent).
DO $$
DECLARE def text; n2 text := '''inbound_requests'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('inbound_proposals' IN def) = 0 THEN
    IF position(n2 IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the inbound log list was not found'; END IF;
    def := replace(def, n2, n2 || '''inbound_proposals'', ');
    EXECUTE def;
  END IF;
END $$;
