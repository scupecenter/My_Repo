-- 9780_integration_field_ownership (contracts 0.15.9917-0.15.9928, ERP linkage PR-B part 1): the routes the Integration
-- screens call that 9569-9581 did not serve yet.
-- Mirror: db/sql/9780_integration_field_ownership.sql (kept byte-identical).
--
--   1. integration_field_ownership (0.15.9920/0.15.9921, settings ERP-SET-Perregis-005/006): which side owns a field of a
--      register (owner this_system|erp|shared, default this_system) and whether an edit of a field the other side owns
--      only warns (owner_warn_on_edit, default true). Configuration; the record editor and ingest enforce it (PR-B part 2).
--   2. Read doors the screens call: identities list (0.15.9917), reconciliation rows (0.15.9918), the register/ERP graph
--      (0.15.9919, G8), ownership list (0.15.9920), link policies (0.15.9926).
--   3. Write doors: ownership save (0.15.9921), dead-letter discard (0.15.9922, new delivery status 'discarded'), link pause
--      (0.15.9924), link silence until a timestamp (0.15.9925, column silenced_until), link policies save (0.15.9926).
--   4. integration_subscriptions.masked_fields (0.15.9927, setting ERP-SET-Persourc-012 destination.mask): the dot-paths
--      blanked in this destination's payloads; applied in the outbound build beside the link mask_list,
--      in the link's mask_mode (drop or hash, section 4b below).
--   5. One conflict enum (0.15.9928): erp_wins joins the policy CHECK (queue|erp_wins|system_wins|newest_wins); the resolve
--      door takes the resolution the screens send (erp_wins|system_wins|newest_wins|manual; the UI's pick incoming maps to
--      erp_wins, current to system_wins).
-- Permission and conventions as 9569-9581: admin.integrations (admin.settings accepted), a reason, If-Match row_version on
-- the versioned saves, one audit row with before and after. Additive, SAFE TO REPEAT.

-- 1. The ownership table (settings ERP-SET-Perregis-005/006).
CREATE TABLE IF NOT EXISTS integration_field_ownership (
  register_key        text NOT NULL CHECK (register_key ~ '^[a-z][a-z0-9_]{0,63}$'),
  field_code          text NOT NULL CHECK (field_code ~ '^[a-z][a-z0-9_]{0,63}$'),
  owner               text NOT NULL DEFAULT 'this_system' CHECK (owner IN ('this_system', 'erp', 'shared')),
  owner_warn_on_edit  boolean NOT NULL DEFAULT true,
  row_version         integer NOT NULL DEFAULT 1,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  updated_by          uuid REFERENCES users (id) ON UPDATE CASCADE,
  PRIMARY KEY (register_key, field_code)
);
ALTER TABLE integration_field_ownership ENABLE ROW LEVEL SECURITY;   -- no policy: only the doors below (owner pmis_definer, BYPASSRLS)
ALTER TABLE integration_field_ownership FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON integration_field_ownership TO pmis_definer;
GRANT SELECT, UPDATE ON integration_field_ownership TO pmis_reset_owner;
REVOKE ALL ON integration_field_ownership FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE 'REVOKE ALL ON integration_field_ownership FROM sham_app, pmis_app';
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN EXECUTE 'REVOKE ALL ON integration_field_ownership FROM sham_app'; END IF;
END $$;

-- 3b/4. New columns: silenced_until on the link, masked_fields on the subscription (ERP-SET-Persourc-012).
ALTER TABLE public.integration_links ADD COLUMN IF NOT EXISTS silenced_until timestamptz;
ALTER TABLE public.integration_subscriptions ADD COLUMN IF NOT EXISTS masked_fields jsonb NOT NULL DEFAULT '[]';

-- 5. One conflict enum: erp_wins joins the policy (master's ruling; spec 8a43fbd5).
ALTER TABLE public.integration_links DROP CONSTRAINT IF EXISTS integration_links_conflict_policy_check;
ALTER TABLE public.integration_links ADD CONSTRAINT integration_links_conflict_policy_check
  CHECK (conflict_policy IN ('queue', 'erp_wins', 'system_wins', 'newest_wins')) NOT VALID;
ALTER TABLE public.integration_links VALIDATE CONSTRAINT integration_links_conflict_policy_check;

-- The discard status of a delivery (0.15.9922): closed without another attempt.
ALTER TABLE public.integration_deliveries DROP CONSTRAINT IF EXISTS integration_deliveries_status_check;
ALTER TABLE public.integration_deliveries ADD CONSTRAINT integration_deliveries_status_check
  CHECK (status IN ('queued', 'sent', 'dead', 'blocked', 'discarded')) NOT VALID;
ALTER TABLE public.integration_deliveries VALIDATE CONSTRAINT integration_deliveries_status_check;

-- 2a. 0.15.9917: GET /settings/integration/identities (the list; the token hash never leaves the database).
CREATE OR REPLACE FUNCTION public.integration_identities_json(p_link uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'view') OR public.app_actor_is_admin('admin.integrations', 'edit')
       OR public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', i.id, 'link_id', i.link_id, 'label', i.label, 'prefixes', i.prefixes, 'expires_at', i.expires_at,
      'ip_allowlist', i.ip_allowlist, 'created_at', i.created_at, 'last_used_at', i.last_used_at,
      'revoked_at', i.revoked_at, 'row_version', i.row_version) ORDER BY i.created_at)
    FROM public.integration_identities i WHERE (p_link IS NULL OR i.link_id = p_link)), '[]'));
END $$;

-- 2b. 0.15.9918: GET /integration/reconciliation: the reconciliation rows (conflicts a reconciliation run queued),
-- keyset-paged on (created_at, id); the cursor is the created_at of the last row of the previous page.
CREATE OR REPLACE FUNCTION public.integration_reconciliation_json(p_link uuid, p_cursor text, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lim int := least(greatest(coalesce(p_limit, 200), 1), 500); cur_ts timestamptz; cur_id uuid;
        items jsonb := '[]'::jsonb; n int := 0; more boolean := false; nxt text; r record;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'view') OR public.app_actor_is_admin('admin.integrations', 'edit')
       OR public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- the cursor is '<created_at>|<id>' of the last row of the previous page; the predicate matches the composite ordering
  IF coalesce(p_cursor, '') <> '' THEN
    cur_ts := split_part(p_cursor, '|', 1)::timestamptz;
    cur_id := nullif(split_part(p_cursor, '|', 2), '')::uuid;
  END IF;
  FOR r IN
    SELECT c.id, c.link_id, c.register_key, c.record_id, c.field_code, c.incoming, c.current, c.state, c.resolution, c.created_at
    FROM public.integration_conflicts c
    WHERE c.source = 'reconciliation' AND (p_link IS NULL OR c.link_id = p_link)
      AND (cur_ts IS NULL OR (c.created_at, c.id) < (cur_ts, cur_id))
    ORDER BY c.created_at DESC, c.id DESC LIMIT lim + 1
  LOOP
    n := n + 1;
    IF n > lim THEN more := true; EXIT; END IF;
    items := items || jsonb_build_object('id', r.id, 'link_id', r.link_id, 'register_key', r.register_key, 'record_id', r.record_id,
      'field_code', r.field_code, 'incoming', r.incoming, 'current', r.current, 'state', r.state, 'resolution', r.resolution,
      'created_at', r.created_at);
    IF more IS FALSE THEN nxt := r.created_at::text || '|' || r.id::text; END IF;
  END LOOP;
  RETURN jsonb_build_object('items', items, 'next_cursor', CASE WHEN more THEN nxt ELSE NULL END);
END $$;

-- 2c. 0.15.9919 (G8): GET /integration/graph: the register-link catalogue's ERP columns as nodes and edges. Nodes are the
-- registers and the ERP entities; an edge is one catalogue row that names an ERP relation.
CREATE OR REPLACE FUNCTION public.integration_graph_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'view') OR public.app_actor_is_admin('admin.integrations', 'edit')
       OR public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- physical columns (9580): register_key / target_register / field_code / is_active; the JSON names stay the published shape
  RETURN jsonb_build_object(
    'nodes', coalesce((SELECT jsonb_agg(n) FROM (
      SELECT DISTINCT jsonb_build_object('kind', 'register', 'id', k.register_key, 'label', k.register_key) AS n FROM public.register_links k
      UNION SELECT DISTINCT jsonb_build_object('kind', 'register', 'id', k.target_register, 'label', k.target_register) FROM public.register_links k
      UNION SELECT DISTINCT jsonb_build_object('kind', 'erp_entity', 'id', k.erp_entity, 'label', k.erp_entity) FROM public.register_links k
        WHERE k.erp_entity IS NOT NULL) nodes), '[]'),
    'edges', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'from', k.register_key, 'to', coalesce(k.erp_entity, k.target_register), 'field', k.field_code,
        'relation', coalesce(k.erp_relation, k.link_type), 'direction', k.direction, 'integrity_mode', k.integrity_mode))
      FROM public.register_links k WHERE k.is_active), '[]'));
END $$;

-- 2d/3a. 0.15.9920: GET /integration/ownership; 0.15.9921: PUT /integration/ownership (one row per call, upsert).
CREATE OR REPLACE FUNCTION public.integration_ownership_json(p_register text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'view') OR public.app_actor_is_admin('admin.integrations', 'edit')
       OR public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'register', o.register_key, 'field', o.field_code, 'owner', o.owner,
      'owner_warn_on_edit', o.owner_warn_on_edit, 'row_version', o.row_version, 'updated_at', o.updated_at)
      ORDER BY o.register_key, o.field_code)
    FROM public.integration_field_ownership o WHERE (p_register IS NULL OR o.register_key = p_register)), '[]'));
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_integration_ownership(p_register text, p_field text, p_owner text, p_warn boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); before jsonb;
BEGIN
  IF a IS NULL OR NOT (public.app_actor_is_system_admin() OR public.app_actor_is_admin('admin.integrations', 'edit') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integration ownership: System Admin or a delegate of admin.integrations' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce(p_owner, '') NOT IN ('this_system', 'erp', 'shared') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/owner', 'code', 'invalid', 'message', 'this_system, erp or shared.'))));
  END IF;
  SELECT to_jsonb(o) INTO before FROM public.integration_field_ownership o WHERE o.register_key = p_register AND o.field_code = p_field;
  INSERT INTO public.integration_field_ownership (register_key, field_code, owner, owner_warn_on_edit, updated_by)
  VALUES (p_register, p_field, p_owner, coalesce(p_warn, true), a)
  ON CONFLICT (register_key, field_code) DO UPDATE
    SET owner = EXCLUDED.owner, owner_warn_on_edit = EXCLUDED.owner_warn_on_edit,
        row_version = integration_field_ownership.row_version + 1, updated_at = now(), updated_by = a;
  PERFORM public.log_audit_write('integration_ownership_saved', 'integration_field_ownership', p_register || '.' || p_field, before,
    to_jsonb((SELECT o FROM public.integration_field_ownership o WHERE o.register_key = p_register AND o.field_code = p_field)), btrim(p_reason));
  RETURN jsonb_build_object('register', p_register, 'field', p_field, 'owner', p_owner, 'owner_warn_on_edit', coalesce(p_warn, true));
END $$;

-- 3b. 0.15.9922: POST /integration/deliveries/:id/discard: a dead delivery is closed without another attempt.
CREATE OR REPLACE FUNCTION public.admin_integration_discard(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.integration_deliveries%ROWTYPE;
BEGIN
  -- fail closed: a signed-in admin actor is required, and every discard is audited.
  IF a IS NULL OR NOT (public.app_actor_is_admin('admin.integrations', 'edit') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.integration_deliveries WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF cur.status <> 'dead' THEN PERFORM public.wf_err('conflict'); END IF;
  UPDATE public.integration_deliveries SET status = 'discarded' WHERE id = p_id;
  PERFORM public.log_audit_write('integration_delivery_discarded', 'integration_delivery', p_id::text, to_jsonb(cur),
    to_jsonb((SELECT v FROM public.integration_deliveries v WHERE v.id = p_id)), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'status', 'discarded');
END $$;

-- 3c. 0.15.9924: POST /integration/links/:id/pause: scheduled runs stop (enabled false) until the link is saved enabled again.
CREATE OR REPLACE FUNCTION public.admin_pause_integration_link(p_link uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.integration_links%ROWTYPE;
BEGIN
  IF a IS NULL OR NOT (public.app_actor_is_admin('admin.integrations', 'edit') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.integration_links WHERE id = p_link FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF cur.archived_at IS NOT NULL THEN PERFORM public.wf_err('conflict'); END IF;
  UPDATE public.integration_links SET enabled = false, row_version = row_version + 1, updated_at = now() WHERE id = p_link;
  PERFORM public.log_audit_write('integration_link_paused', 'integration_link', p_link::text, to_jsonb(cur),
    to_jsonb((SELECT l FROM public.integration_links l WHERE l.id = p_link)), btrim(p_reason));
  RETURN jsonb_build_object('id', p_link, 'enabled', false);
END $$;

-- 3d. 0.15.9925: POST /integration/links/:id/silence: health alerts for the link stay quiet until the timestamp.
CREATE OR REPLACE FUNCTION public.admin_silence_integration_link(p_link uuid, p_until timestamptz, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.integration_links%ROWTYPE;
BEGIN
  IF a IS NULL OR NOT (public.app_actor_is_admin('admin.integrations', 'edit') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_until IS NULL OR p_until <= now() THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/until', 'code', 'invalid', 'message', 'a future timestamp.'))));
  END IF;
  SELECT * INTO cur FROM public.integration_links WHERE id = p_link FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  UPDATE public.integration_links SET silenced_until = p_until, row_version = row_version + 1, updated_at = now() WHERE id = p_link;
  PERFORM public.log_audit_write('integration_link_silenced', 'integration_link', p_link::text, to_jsonb(cur),
    to_jsonb((SELECT l FROM public.integration_links l WHERE l.id = p_link)), btrim(p_reason));
  RETURN jsonb_build_object('id', p_link, 'silenced_until', p_until);
END $$;

-- 2e/3e. 0.15.9926: GET|PUT /integration/links/:id/policies (whole-set, If-Match on the link's row_version).
CREATE OR REPLACE FUNCTION public.integration_link_policies_json(p_link uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'view') OR public.app_actor_is_admin('admin.integrations', 'edit')
       OR public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.integration_links l WHERE l.id = p_link) THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN (SELECT jsonb_build_object('id', l.id, 'schedule', l.schedule, 'dlq', l.dlq,
      'idempotency_required', l.idempotency_required, 'provenance_enabled', l.provenance_enabled,
      'conflict_policy', l.conflict_policy, 'mask_list', l.mask_list, 'mask_mode', l.mask_mode, 'silenced_until', l.silenced_until,
      'version', l.row_version)
    FROM public.integration_links l WHERE l.id = p_link);
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_integration_link_policies(p_link uuid, p jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.integration_links%ROWTYPE;
BEGIN
  IF a IS NULL OR NOT (public.app_actor_is_admin('admin.integrations', 'edit') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p ? 'conflict_policy' AND coalesce(p ->> 'conflict_policy', 'queue') NOT IN ('queue', 'erp_wins', 'system_wins', 'newest_wins') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/conflict_policy', 'code', 'invalid', 'message', 'queue, erp_wins, system_wins or newest_wins.'))));
  END IF;
  IF p ? 'mask_mode' AND coalesce(p ->> 'mask_mode', 'drop') NOT IN ('drop', 'hash') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/mask_mode', 'code', 'invalid', 'message', 'drop or hash.'))));
  END IF;
  SELECT * INTO cur FROM public.integration_links WHERE id = p_link FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF cur.archived_at IS NOT NULL THEN PERFORM public.wf_err('conflict'); END IF;
  IF p_version IS NULL OR p_version <> cur.row_version THEN PERFORM public.wf_err('conflict'); END IF;
  UPDATE public.integration_links SET
    schedule = CASE WHEN p ? 'schedule' THEN coalesce(p -> 'schedule', '{}'::jsonb) ELSE schedule END,
    dlq = CASE WHEN p ? 'dlq' THEN coalesce(p -> 'dlq', dlq) ELSE dlq END,
    idempotency_required = coalesce((p ->> 'idempotency_required')::boolean, idempotency_required),
    provenance_enabled = coalesce((p ->> 'provenance_enabled')::boolean, provenance_enabled),
    conflict_policy = coalesce(p ->> 'conflict_policy', conflict_policy),
    mask_list = coalesce(p -> 'mask_list', mask_list), mask_mode = coalesce(p ->> 'mask_mode', mask_mode),
    row_version = row_version + 1, updated_at = now()
  WHERE id = p_link;
  PERFORM public.log_audit_write('integration_link_policies_saved', 'integration_link', p_link::text, to_jsonb(cur),
    to_jsonb((SELECT l FROM public.integration_links l WHERE l.id = p_link)), btrim(p_reason));
  RETURN jsonb_build_object('id', p_link, 'row_version', cur.row_version + 1);
END $$;

-- 4. 0.15.9927: the masked fields ride the subscription save (ERP-SET-Persourc-012 destination.mask) and the list answer.
-- The 9-parameter door of 9579 is replaced by this 10-parameter one (masked_fields); the old signature is dropped.
DROP FUNCTION IF EXISTS public.admin_save_integration_subscription(uuid, uuid, text, text, text, text[], boolean, text, integer);
CREATE OR REPLACE FUNCTION public.admin_save_integration_subscription(p_id uuid, p_link uuid, p_label text, p_target text, p_secret_enc text,
  p_events text[], p_active boolean, p_reason text, p_version integer, p_masked text[] DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.integration_subscriptions%ROWTYPE; nid uuid;
BEGIN
  IF a IS NULL OR NOT (public.app_actor_is_admin('admin.integrations', 'edit') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce(p_target, '') !~ '^https://[^/[:space:]]+' OR char_length(coalesce(p_target, '')) > 500 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/target', 'code', 'invalid', 'message', 'an https URL, at most 500 chars.'))));
  END IF;
  IF p_events IS NULL OR cardinality(p_events) = 0 OR NOT (p_events <@ public.outbound_event_kinds()) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/events', 'code', 'invalid', 'message', 'at least one known event kind.'))));
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.integration_subscriptions (link_id, label, target, secret_enc, events, active, masked_fields, created_by)
    VALUES (p_link, btrim(p_label), p_target, p_secret_enc, p_events, coalesce(p_active, true), coalesce(to_jsonb(p_masked), '[]'::jsonb), a) RETURNING id INTO nid;
    PERFORM public.log_audit_write('integration_subscription_saved', 'integration_subscription', nid::text, NULL,
      to_jsonb((SELECT s FROM public.integration_subscriptions s WHERE s.id = nid)), btrim(p_reason));
    RETURN jsonb_build_object('id', nid, 'row_version', 1);
  END IF;
  SELECT * INTO cur FROM public.integration_subscriptions WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NULL OR p_version <> cur.row_version THEN PERFORM public.wf_err('conflict'); END IF;
  UPDATE public.integration_subscriptions SET label = btrim(p_label), target = p_target,
    secret_enc = coalesce(p_secret_enc, cur.secret_enc), events = p_events, active = coalesce(p_active, cur.active),
    masked_fields = coalesce(to_jsonb(p_masked), cur.masked_fields),
    row_version = row_version + 1, updated_at = now() WHERE id = p_id;
  PERFORM public.log_audit_write('integration_subscription_saved', 'integration_subscription', p_id::text, to_jsonb(cur),
    to_jsonb((SELECT s FROM public.integration_subscriptions s WHERE s.id = p_id)), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'row_version', cur.row_version + 1);
END $$;

CREATE OR REPLACE FUNCTION public.integration_subscriptions_json(p_link uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'view') OR public.app_actor_is_admin('admin.integrations', 'edit')
       OR public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('subscriptions', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', s.id, 'link_id', s.link_id, 'label', s.label, 'target', s.target, 'events', s.events, 'active', s.active,
      'masked_fields', s.masked_fields,
      'has_secret', s.secret_enc IS NOT NULL, 'row_version', s.row_version, 'archived_at', s.archived_at) ORDER BY s.created_at)
    FROM public.integration_subscriptions s WHERE (p_link IS NULL OR s.link_id = p_link)), '[]'));
END $$;


-- 4b. Per-destination masking applied (0.15.9927 + mask_mode): the fanout hands each subscription's masked_fields
-- to the payload build, which masks them beside the link's mask_list in the link's mask_mode (drop removes,
-- hash replaces with the SHA-256 hex digest). A destination without masked_fields gets the link masking only.
CREATE OR REPLACE FUNCTION public.integration_outbound_build(p_link uuid, p_outbox_id bigint, p_delivery uuid, p_masked jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE l public.integration_links%ROWTYPE; o public.integration_outbox%ROWTYPE; rec public.register_records%ROWTYPE;
  data jsonb := '{}'::jsonb; m text; f text; env jsonb; extra jsonb;
BEGIN
  SELECT * INTO l FROM public.integration_links WHERE id = p_link;
  SELECT * INTO o FROM public.integration_outbox WHERE id = p_outbox_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  extra := CASE WHEN jsonb_typeof(coalesce(p_masked, '[]'::jsonb)) = 'array' THEN p_masked ELSE '[]'::jsonb END;
  IF o.record_id IS NOT NULL THEN
    SELECT c.* INTO rec FROM public.register_records r
      JOIN public.register_records c ON c.entity_id = r.entity_id AND c.is_current WHERE r.id = o.record_id;
    IF NOT FOUND THEN SELECT * INTO rec FROM public.register_records WHERE id = o.record_id; END IF;
    IF FOUND THEN
      data := rec.data;
      FOR m IN SELECT jsonb_array_elements_text(l.mask_list || extra) LOOP
        IF coalesce(l.mask_mode, 'drop') = 'hash' THEN
          IF position('.' IN m) > 0 THEN
            IF data #> string_to_array(m, '.') IS NOT NULL THEN
              data := jsonb_set(data, string_to_array(m, '.'), to_jsonb(public.integration_mask_hash(data #> string_to_array(m, '.'))));
            END IF;
          ELSIF data ? m THEN
            data := jsonb_set(data, ARRAY[m], to_jsonb(public.integration_mask_hash(data -> m)));
          END IF;
        ELSIF position('.' IN m) > 0 THEN data := data #- string_to_array(m, '.'); ELSE data := data - m; END IF;
      END LOOP;
      FOR f IN SELECT jsonb_object_keys(data) LOOP
        data := jsonb_set(data, ARRAY[f], to_jsonb(public.integration_value_map_translate(p_link, f, data ->> f, false)));
      END LOOP;
    END IF;
  END IF;
  env := jsonb_build_object(
    'delivery_id', p_delivery, 'link', l.code, 'contract', l.contract_version, 'op', o.op,
    'register_key', o.register_key, 'record_id', coalesce(rec.id, o.record_id), 'entity_id', rec.entity_id,
    'record_type', coalesce(rec.record_type, o.payload ->> 'record_type'), 'occurred_at', o.occurred_at,
    'data', data, 'change', o.payload);
  RETURN env;
END $$;

CREATE OR REPLACE FUNCTION public.integration_outbound_build(p_link uuid, p_outbox_id bigint, p_delivery uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.integration_outbound_build(p_link, p_outbox_id, p_delivery, '[]'::jsonb)
$$;

CREATE OR REPLACE FUNCTION public.integration_outbound_fanout(p_outbox_id bigint) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o public.integration_outbox%ROWTYPE; l public.integration_links%ROWTYPE; sub record; did uuid; n int := 0; ev text;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'integration_fanout' THEN
    RAISE EXCEPTION 'permission denied: integration_outbound_fanout runs only as the signed integration_fanout job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO o FROM public.integration_outbox WHERE id = p_outbox_id;
  IF NOT FOUND THEN RETURN 0; END IF;
  ev := CASE o.op WHEN 'link_changed' THEN 'register_link_changed' ELSE 'register_record_changed' END;
  FOR l IN SELECT * FROM public.integration_links lk
    WHERE lk.enabled AND lk.archived_at IS NULL AND lk.mode = 'live'
      AND (o.register_key IS NULL OR lk.registers ? o.register_key) LOOP
    FOR sub IN SELECT * FROM public.integration_subscriptions s
      WHERE s.link_id = l.id AND s.active AND s.archived_at IS NULL AND ev = ANY (s.events) LOOP
      did := gen_random_uuid();
      INSERT INTO public.integration_deliveries (id, link_id, subscription_id, outbox_id, register_key, record_id, op, payload, contract)
      VALUES (did, l.id, sub.id, o.id, o.register_key, o.record_id, o.op,
        public.integration_outbound_build(l.id, o.id, did, coalesce(sub.masked_fields, '[]'::jsonb)), l.contract_version)
      ON CONFLICT (link_id, subscription_id, outbox_id) DO NOTHING;
      IF FOUND THEN n := n + 1; END IF;
    END LOOP;
  END LOOP;
  RETURN n;
END $$;

-- Ownership, grants and revokes of the new doors (the 9574 pattern).
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['integration_identities_json(uuid)', 'integration_reconciliation_json(uuid,text,integer)',
    'integration_graph_json()', 'integration_ownership_json(text)', 'admin_save_integration_ownership(text,text,text,boolean,text)',
    'admin_integration_discard(uuid,text)', 'admin_pause_integration_link(uuid,text)', 'admin_silence_integration_link(uuid,timestamp with time zone,text)',
    'integration_link_policies_json(uuid)', 'admin_save_integration_link_policies(uuid,jsonb,text,integer)',
    'admin_save_integration_subscription(uuid,uuid,text,text,text,text[],boolean,text,integer,text[])',
    'integration_subscriptions_json(uuid)', 'integration_outbound_build(uuid,bigint,uuid,jsonb)',
    'integration_outbound_build(uuid,bigint,uuid)', 'integration_outbound_fanout(bigint)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  -- the service calls every one of these doors through the app transaction (the 9579 pattern): the app role keeps EXECUTE
  -- on them, least privilege - nothing else is granted.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['integration_identities_json(uuid)', 'integration_reconciliation_json(uuid,text,integer)',
      'integration_graph_json()', 'integration_ownership_json(text)', 'admin_save_integration_ownership(text,text,text,boolean,text)',
      'admin_integration_discard(uuid,text)', 'admin_pause_integration_link(uuid,text)', 'admin_silence_integration_link(uuid,timestamp with time zone,text)',
      'integration_link_policies_json(uuid)', 'admin_save_integration_link_policies(uuid,jsonb,text,integer)',
      'admin_save_integration_subscription(uuid,uuid,text,text,text,text[],boolean,text,integer,text[])',
      'integration_subscriptions_json(uuid)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- Data reset (0152): field ownership is configuration, KEEP, next to integration_links.
-- data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''integration_field_ownership''' IN def) = 0 THEN
    IF position('''integration_links'', ''integration_identities'', ''integration_connectors''' IN def) > 0 THEN
      def := replace(def, '''integration_links'', ''integration_identities'', ''integration_connectors''', '''integration_links'', ''integration_identities'', ''integration_connectors'', ''integration_field_ownership''');
    ELSIF position('''integration_links'', ''integration_identities''' IN def) > 0 THEN
      def := replace(def, '''integration_links'', ''integration_identities''', '''integration_links'', ''integration_identities'', ''integration_field_ownership''');
    ELSE
      RAISE EXCEPTION 'data_reset_plan: integration_links anchor was not found';
    END IF;
    EXECUTE def;
  END IF;
END $$;
