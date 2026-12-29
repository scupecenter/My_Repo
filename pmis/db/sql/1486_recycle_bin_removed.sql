-- 1486_recycle_bin_removed (contract 0.15.1486, item 29): the "Recently removed" index of the recycle bin, read only.
-- Mirror: db/sql/1486_recycle_bin_removed.sql (kept identical).
--
-- One reader, recycle_bin_removed_json(), lists what was removed inside the retention window of the existing setting recycle_bin.settings (30 to 730 days, default 90):
-- deleted users (users.deleted_at), deactivated saved views (saved_views.deactivated_at) and, from the audit log rows that already exist, deleted matrix cells (matrix_cell_delete), retired library form templates
-- (library_form_template_retire) and deleted register columns (register_field_delete). Newest first, at most 500. Each item carries its kind, the audit before-image
-- name when there is one, who removed it and when. It changes no table, column, grant on data or row level security policy; the only grant is EXECUTE on the reader.
-- and deactivated saved views (saved_views.deactivated_at). Alert rules are never deleted (a rule is only switched off with `enabled`), so none are listed.

CREATE OR REPLACE FUNCTION recycle_bin_removed_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE days integer; items jsonb; counts jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'recycle bin: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  days := coalesce((SELECT (value ->> 'retention_days')::integer FROM public.settings WHERE key = 'recycle_bin.settings'), 90);
  WITH r AS (
    SELECT 'user'::text AS kind, u.id::text AS ref, u.display_name AS name, NULL::text AS name_ar, u.deleted_at AS removed_at, u.deleted_by AS removed_by, d.display_name AS removed_by_name, NULL::text AS reason
    FROM public.users u LEFT JOIN public.users d ON d.id = u.deleted_by
    WHERE u.deleted_at IS NOT NULL AND u.deleted_at >= now() - make_interval(days => days)
    UNION ALL
    SELECT 'saved_view', v.id::text, v.name, NULL, v.deactivated_at, v.deactivated_by, d.display_name, NULL
    FROM public.saved_views v LEFT JOIN public.users d ON d.id = v.deactivated_by
    WHERE NOT v.is_active AND v.deactivated_at IS NOT NULL AND v.deactivated_at >= now() - make_interval(days => days)
    UNION ALL
    SELECT CASE a.action WHEN 'matrix_cell_delete' THEN 'matrix_cell' WHEN 'library_form_template_retire' THEN 'form_template' ELSE 'register_field' END,
      a.entity_id,
      coalesce(a.before ->> 'label_en', a.before ->> 'name_en', a.before ->> 'title', a.before ->> 'code', a.before ->> 'register_key', a.entity_id),
      coalesce(a.before ->> 'label_ar', a.before ->> 'name_ar'),
      a.at, a.actor_id, u.display_name, a.reason
    FROM public.audit_log a LEFT JOIN public.users u ON u.id = a.actor_id
    WHERE a.action IN ('matrix_cell_delete', 'library_form_template_retire', 'register_field_delete') AND a.at >= now() - make_interval(days => days)
  ), top AS (SELECT * FROM r ORDER BY removed_at DESC LIMIT 500)
  SELECT (SELECT coalesce(jsonb_object_agg(kind, n), '{}'::jsonb) FROM (SELECT kind, count(*) AS n FROM r GROUP BY kind) c),
    (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', t.kind, 'ref', t.ref, 'name', t.name, 'name_ar', t.name_ar, 'removed_at', t.removed_at, 'removed_by', t.removed_by,
      'removed_by_name', t.removed_by_name, 'reason', t.reason, 'kept_until', t.removed_at + make_interval(days => days)) ORDER BY t.removed_at DESC), '[]'::jsonb) FROM top t)
  INTO counts, items;
  RETURN jsonb_build_object('retention_days', days, 'counts', counts, 'items', items);
END $$;

DO $$
BEGIN
  ALTER FUNCTION recycle_bin_removed_json() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION recycle_bin_removed_json() FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION recycle_bin_removed_json() TO pmis_app;
  END IF;
END $$;
