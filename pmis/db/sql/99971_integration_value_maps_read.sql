-- 99971_integration_value_maps_read (ERP linkage, carrier #3784): the Mapping screen's authoritative reads and the
-- inbound binding precondition. Mirror: db/sql/99971_integration_value_maps_read.sql (kept byte-identical).
--   1. integration_value_maps_json(link): the whole-set read the value-map editor saves against (rows in sort order
--      plus the link row_version the PUT takes as If-Match). Until now only the PUT door existed, so the screen's
--      GET answered 404 on the real API while the mocks hid it.
--   2. inbound_overview_json() gains link_id/match_mode/match_key/ops_enabled (the 9573 columns), patched in place
--      (the 9433 pattern, idempotent), so the Mapping screen reads the current binding instead of "unavailable".
--   3. admin_save_inbound_source_link gains the source revision as a precondition (the 6-argument door is dropped):
--      a stale editor is refused with precondition_failed instead of silently overwriting a newer binding.
-- No new table; RLS, grants and the reset plan are unchanged. Additive, SAFE TO REPEAT.

CREATE OR REPLACE FUNCTION public.integration_value_maps_json(p_link uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE l public.integration_links%ROWTYPE;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'view') OR public.app_actor_is_admin('admin.integrations', 'edit')
       OR public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO l FROM public.integration_links WHERE id = p_link;
  IF NOT FOUND OR l.archived_at IS NOT NULL THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object(
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'field_code', m.field_code, 'map_kind', m.map_kind, 'from_value', m.from_value, 'to_value', m.to_value,
        'precision', m.precision) ORDER BY m.sort, m.field_code, m.map_kind, m.from_value)
      FROM public.integration_value_maps m WHERE m.link_id = p_link), '[]'::jsonb),
    'version', l.row_version);
END $$;

-- The overview shows the ERP binding of each source, patched in place and idempotent.
DO $$
DECLARE def text; q text := chr(39); marker text := q || 'archived' || q || ', s.archived_at IS NOT NULL, ' || q || 'rev' || q || ', s.rev,';
BEGIN
  def := pg_get_functiondef('public.inbound_overview_json()'::regprocedure);
  IF position('match_mode' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'inbound_overview_json() has no archived/rev entry to anchor on'; END IF;
    EXECUTE replace(def, marker, marker || chr(10) || '    ' || q || 'link_id' || q || ', s.link_id, ' || q || 'match_mode' || q || ', s.match_mode, ' || q || 'match_key' || q || ', s.match_key, ' || q || 'ops_enabled' || q || ', s.ops_enabled,');
  END IF;
END $$;

-- The binding save with the source revision as a precondition; the unguarded 6-argument door is dropped.
DROP FUNCTION IF EXISTS public.admin_save_inbound_source_link(uuid, uuid, text, text, boolean, text);
CREATE OR REPLACE FUNCTION public.admin_save_inbound_source_link(p_source uuid, p_link uuid, p_match_mode text, p_match_key text, p_ops_enabled boolean, p_reason text, p_rev integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.inbound_sources%ROWTYPE; l public.integration_links%ROWTYPE;
BEGIN
  IF a IS NULL OR NOT (public.app_actor_is_admin('admin.integrations', 'edit') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.inbound_sources WHERE id = p_source FOR UPDATE;
  IF NOT FOUND OR cur.archived_at IS NOT NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_rev IS NULL OR p_rev <> cur.rev THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF coalesce(p_match_mode, 'create') NOT IN ('create', 'match', 'upsert') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/match_mode', 'code', 'invalid', 'message', 'create, match or upsert.'))));
  END IF;
  IF p_match_mode IN ('match', 'upsert') THEN
    IF p_link IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/link_id', 'code', 'required', 'message', 'match and upsert need a link.')))); END IF;
    IF p_match_key IS NULL OR btrim(p_match_key) = '' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/match_key', 'code', 'required', 'message', 'match and upsert need the pointer of the external ref.')))); END IF;
  END IF;
  IF p_link IS NOT NULL THEN
    SELECT * INTO l FROM public.integration_links WHERE id = p_link;
    IF NOT FOUND OR l.archived_at IS NOT NULL THEN PERFORM public.wf_err('not_found'); END IF;
  END IF;
  UPDATE public.inbound_sources SET link_id = p_link, match_mode = coalesce(p_match_mode, 'create'),
    match_key = nullif(btrim(coalesce(p_match_key, '')), ''), ops_enabled = coalesce(p_ops_enabled, false),
    rev = rev + 1, updated_at = now() WHERE id = p_source;
  PERFORM public.log_audit_write('inbound_source_link_saved', 'inbound_source', p_source::text, to_jsonb(cur),
    to_jsonb((SELECT s FROM public.inbound_sources s WHERE s.id = p_source)), btrim(p_reason));
  RETURN jsonb_build_object('id', p_source, 'rev', cur.rev + 1);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['integration_value_maps_json(uuid)', 'admin_save_inbound_source_link(uuid,uuid,text,text,boolean,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.integration_value_maps_json(uuid),
      public.admin_save_inbound_source_link(uuid,uuid,text,text,boolean,text,integer) TO pmis_app;
  END IF;
END $$;

-- 9996 redefined inbound_overview_json after 9901, wiping the retry-policy fields 9901 patched in;
-- re-apply that exact patch here (idempotent, drift raises) so the settings screen reads the policy.
DO $$
DECLARE d text; o text;
BEGIN
  d := pg_get_functiondef('public.inbound_overview_json()'::regprocedure);
  IF position('retry_policy_enabled' IN d) = 0 THEN
    o := $q$'pull_token', s.pull_token_enc IS NOT NULL,$q$;
    IF position(o IN d) = 0 THEN RAISE EXCEPTION '99971: inbound_overview_json has no pull_token entry to anchor on'; END IF;
    d := replace(d, o, o || $q$
    'retry_policy_enabled', s.retry_policy_enabled, 'retry_max_attempts', s.retry_max_attempts,
    'retry_backoff_base_seconds', s.retry_backoff_base_seconds, 'retry_backoff_multiplier', s.retry_backoff_multiplier,
    'retry_backoff_max_seconds', s.retry_backoff_max_seconds, 'retry_jitter_percent', s.retry_jitter_percent,
    'retry_dead_letter_enabled', s.retry_dead_letter_enabled, 'retry_alert_enabled', s.retry_alert_enabled,
    'retry_alert_on', s.retry_alert_on,$q$);
    EXECUTE d;
  END IF;
END $$;
