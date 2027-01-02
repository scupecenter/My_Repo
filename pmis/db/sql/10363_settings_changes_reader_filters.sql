-- 10363: the audit reader learns the two filters the settings recent-changes
-- list needs inside the reader, before its LIMIT: entity_prefix (a setting
-- section: the key itself or key.*) and exclude_actor_id (not my changes).
-- Filtering either after the limit silently dropped matching rows whenever
-- newer setting changes filled the page. Same signature, scope, audit of the
-- read and grants as 044 (CREATE OR REPLACE keeps them); no table, policy or
-- default changes. Sorts after 10362.
CREATE OR REPLACE FUNCTION log_audit_read(p jsonb, p_limit integer) RETURNS SETOF audit_log
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE sc jsonb := public.log_audit_scope_json(); isfull boolean; lim int := least(greatest(coalesce(p_limit, 50), 1), 100001);
BEGIN
  IF jsonb_array_length(sc) = 0 THEN RAISE EXCEPTION 'audit log: no reader right' USING ERRCODE = 'insufficient_privilege'; END IF;
  isfull := EXISTS (SELECT 1 FROM jsonb_array_elements(sc) s WHERE s ->> 'm' IS NULL AND s ->> 'r' IS NULL);
  IF NOT coalesce((p ->> 'no_audit')::boolean, false) THEN
    PERFORM public.log_audit_write('audit_log.read', 'audit_log', NULL, NULL, p - 'cursor_at' - 'cursor_id' - 'no_audit', NULL);
  END IF;
  RETURN QUERY
  SELECT a.* FROM public.audit_log a
  WHERE (isfull OR (a.module_key IS NOT NULL AND public.log_in_scope(sc, a.module_key, a.region_id) AND (a.region_id IS NOT NULL OR EXISTS (SELECT 1 FROM jsonb_array_elements(sc) s WHERE s ->> 'r' IS NULL))))
    AND (p ->> 'from' IS NULL OR a.at >= (p ->> 'from')::timestamptz)
    AND (p ->> 'to' IS NULL OR a.at < (p ->> 'to')::timestamptz)
    AND (p ->> 'actor_id' IS NULL OR a.actor_id = (p ->> 'actor_id')::uuid OR a.on_behalf_of = (p ->> 'actor_id')::uuid)
    AND (p ->> 'site_id' IS NULL OR a.site_id = (p ->> 'site_id')::uuid)
    AND (p ->> 'region_id' IS NULL OR a.region_id = (p ->> 'region_id')::int)
    AND (p ->> 'entity_type' IS NULL OR a.entity_type = p ->> 'entity_type')
    AND (p ->> 'entity_id' IS NULL OR a.entity_id = p ->> 'entity_id')
    AND (p ->> 'entity_prefix' IS NULL OR a.entity_id = p ->> 'entity_prefix'
         OR a.entity_id LIKE replace(replace(replace(p ->> 'entity_prefix', '\', '\\'), '%', '\%'), '_', '\_') || '.%' ESCAPE '\')
    AND (p ->> 'exclude_actor_id' IS NULL OR a.actor_id IS DISTINCT FROM (p ->> 'exclude_actor_id')::uuid)
    AND (p ->> 'action' IS NULL OR a.action = p ->> 'action')
    AND (p ->> 'module_key' IS NULL OR a.module_key = p ->> 'module_key')
    AND (p ->> 'via' IS NULL OR a.via = p ->> 'via')
    AND (p ->> 'ip' IS NULL OR a.ip = p ->> 'ip')
    AND (p ->> 'session_id' IS NULL OR a.session_id = (p ->> 'session_id')::uuid)
    AND (p ->> 'batch_id' IS NULL OR a.batch_id = (p ->> 'batch_id')::uuid)
    AND (p ->> 'bulk_action_id' IS NULL OR a.after ->> 'bulk_action_id' = p ->> 'bulk_action_id')
    AND (p ->> 'admin_override' IS NULL OR a.is_admin_override = (p ->> 'admin_override')::boolean)
    AND (p ->> 'privileged' IS NULL OR public.log_is_privileged(a.action, a.entity_type, a.is_admin_override) = (p ->> 'privileged')::boolean)
    AND (p ->> 'q' IS NULL OR a.action ILIKE '%' || (p ->> 'q') || '%' OR a.entity_id ILIKE '%' || (p ->> 'q') || '%' OR a.reason ILIKE '%' || (p ->> 'q') || '%'
         OR a.request_id = p ->> 'q')
    AND (p ->> 'cursor_at' IS NULL OR (a.at, a.id) < ((p ->> 'cursor_at')::timestamptz, (p ->> 'cursor_id')::bigint))
  ORDER BY a.at DESC, a.id DESC
  LIMIT lim;
END $$;
