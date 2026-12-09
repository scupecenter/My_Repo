-- 9505_definer_doors_d (tighten only): the door rule on sla_resolve_start, sv_screen_module, wh_item_deletable, custom_field_json, invoice_supplier_options, register_link_pairs, register_link_def, wf_version_delete_open, modules_without_grants_json, entity_alias_resolve, register_links_of and register_table_links_def.
-- Same signatures, owners and results; the three bodies that were LANGUAGE sql move to plpgsql so they can raise. Door: a signed-in person, the signed job or a migration (module view where the caller is a screen).
-- EXECUTE is explicit in app_grants.sql (REVOKE FROM PUBLIC, GRANT to sham_app).
-- Mirror: db/sql/9505_definer_doors_d.sql (byte-identical to prisma/migrations/9505_definer_doors_d/migration.sql).

CREATE OR REPLACE FUNCTION sla_resolve_start(p_task uuid, p_ref text)
 RETURNS date
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
DECLARE t public.task_instances%ROWTYPE; d date; key text; months integer;
BEGIN
  -- door rule (9505, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'sla_resolve_start: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_ref IS NULL OR p_ref NOT LIKE 'DLP:%:%' OR split_part(p_ref, ':', 3) NOT IN ('dlp.months.cw', 'dlp.months.te') THEN
    RETURN public.sla_resolve_start_pre_0145(p_task, p_ref);
  END IF;
  SELECT * INTO t FROM public.task_instances WHERE id = p_task;
  IF NOT FOUND THEN RETURN NULL; END IF;
  key := split_part(p_ref, ':', 3);
  d := public.sla_task_date(t.site_id, split_part(p_ref, ':', 2));
  IF d IS NULL THEN RETURN NULL; END IF;
  months := coalesce(public.dlp_months_at(key, d), CASE WHEN key = 'dlp.months.cw' THEN 3 ELSE 12 END);
  RETURN (d + make_interval(months => months))::date;
END 
$$;

CREATE OR REPLACE FUNCTION sv_screen_module(p_screen text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
BEGIN
  -- door rule (9505, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'sv_screen_module: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_screen IS NULL THEN RETURN NULL; END IF;
  IF p_screen ~ '^register-[a-z0-9_]{2,60}$' THEN
    RETURN (SELECT d.module_key FROM public.register_definitions d WHERE d.register_key = substr(p_screen, 10) AND d.is_active);
  END IF;
  RETURN CASE p_screen
    WHEN 'sites' THEN 'sites'
    WHEN 'sites-stream' THEN 'sites'
    WHEN 'site-tasks' THEN 'sites'
    WHEN 'tasks-board' THEN 'sites' -- 0118 (F5)
    WHEN 'site-master-master' THEN 'sites' -- 0138
    WHEN 'site-master-design_acq' THEN 'sites' -- 0138
    WHEN 'site-master-sow' THEN 'sites' -- 0138
    WHEN 'site-master-cw' THEN 'sites' -- 0138
    WHEN 'site-master-te' THEN 'sites' -- 0138
    WHEN 'site-master-hoto' THEN 'sites' -- 0138
    WHEN 'site-master-dismantle' THEN 'sites' -- 0138
    WHEN 'site-master-om' THEN 'sites' -- 0138
    WHEN 'dashboard' THEN 'dashboard' -- 0138
    WHEN 'daily-plan' THEN 'daily_plan' -- 0149
    WHEN 'library-archive' THEN 'sites.documents' -- 0151 (W5)
    WHEN 'audit-log' THEN 'audit'
    WHEN 'field-changes' THEN 'audit'
    WHEN 'security-log' THEN 'admin.security_log'
    WHEN 'system-log' THEN 'admin.system_log'
    WHEN 'warehouse-items' THEN 'warehouse'
    WHEN 'warehouse-movements' THEN 'warehouse'
    WHEN 'warehouse-stock' THEN 'warehouse'
    WHEN 'warehouse-dispatch' THEN 'warehouse'
    WHEN 'library-forms' THEN 'sites.documents'
    WHEN 'library-media' THEN 'sites.documents' -- 0396 (GAL-1)
    ELSE NULL END;
END 
$$;

CREATE OR REPLACE FUNCTION wh_item_deletable(p_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $$
BEGIN
  -- door rule (9505, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'wh_item_deletable: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (
SELECT NOT (EXISTS (SELECT 1 FROM public.wh_movement_lines li WHERE li.item_id = p_id)
           OR EXISTS (SELECT 1 FROM public.warehouse_serials s WHERE s.item_id = p_id)
           OR EXISTS (SELECT 1 FROM public.warehouse_site_qty q WHERE q.item_id = p_id)
           OR EXISTS (SELECT 1 FROM public.as_built_items ab WHERE ab.warehouse_item_id = p_id))
  );
END
$$;

CREATE OR REPLACE FUNCTION custom_field_json(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
BEGIN
  -- door rule (9505, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'custom_field_json: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (
SELECT jsonb_strip_nulls(jsonb_build_object(
    'id', fd.id, 'entity_type', fd.entity_type, 'task_code', fd.task_code, 'code', fd.code, 'label_en', fd.label_en, 'label_ar', fd.label_ar, 'data_type', fd.data_type,
    'required', fd.required, 'validation', fd.validation, 'default_value', fd.default_value, 'section', fd.section, 'sort_order', fd.sort_order,
    'in_templates', fd.in_templates, 'in_exports', fd.in_exports, 'in_list_filters', fd.in_list_filters, 'master_export_column', fd.master_export_column,
    'is_active', fd.is_active, 'version', fd.version))
  || jsonb_build_object(
    'list_values', coalesce((SELECT jsonb_agg(jsonb_build_object('value', l.code, 'label_en', l.label_en, 'label_ar', l.label_ar, 'is_active', l.is_active) ORDER BY l.sort_order, l.code)
                             FROM public.field_list_values l WHERE l.field_id = fd.id), '[]'::jsonb),
    'visible_to_role_ids', coalesce((SELECT jsonb_agg(p.role_id ORDER BY p.role_id) FROM public.field_permissions p WHERE p.field_id = fd.id AND p.role_id IS NOT NULL AND p.access::text IN ('read', 'edit')), '[]'::jsonb),
    'editable_by_role_ids', coalesce((SELECT jsonb_agg(p.role_id ORDER BY p.role_id) FROM public.field_permissions p WHERE p.field_id = fd.id AND p.role_id IS NOT NULL AND p.access::text = 'edit'), '[]'::jsonb))
  FROM public.field_definitions fd WHERE fd.id = p_id
  );
END
$$;

CREATE OR REPLACE FUNCTION invoice_supplier_options()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $$
BEGIN
  -- door rule (9505, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'invoice_supplier_options: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (
SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'type', p.type::text) ORDER BY p.name), '[]'::jsonb)
  FROM public.external_parties p WHERE p.is_active
  );
END
$$;

CREATE OR REPLACE FUNCTION register_link_pairs()
 RETURNS TABLE(register_key text, field_code text, target_register text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $$
BEGIN
  -- door rule (9505, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'register_link_pairs: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
SELECT k.register_key, k.field_code, k.target_register FROM public.register_links k WHERE k.is_active;
END
$$;

CREATE OR REPLACE FUNCTION register_link_def(p_register text, p_field text)
 RETURNS TABLE(target_register text, target_record_type text, target_state text, same_site boolean, label_fields jsonb, enforce boolean, data_in jsonb, data_not_like jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $$
BEGIN
  -- door rule (9505, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'register_link_def: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
SELECT k.target_register, k.target_record_type, k.target_state, k.same_site, to_jsonb(k.label_fields), k.enforce, k.data_in, k.data_not_like
    FROM public.register_links k WHERE k.register_key = p_register AND k.field_code = p_field AND k.is_active;
END
$$;

CREATE OR REPLACE FUNCTION wf_version_delete_open(p_wf uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $$
BEGIN
  -- door rule (9505, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'wf_version_delete_open: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (
SELECT EXISTS (SELECT 1 FROM public.workflow_version_archive WHERE workflow_id = p_wf AND archived_xid = pg_current_xact_id())
  );
END
$$;

CREATE OR REPLACE FUNCTION modules_without_grants_json()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $$
BEGIN
  -- door rule (9505, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'modules_without_grants_json: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (
SELECT coalesce(jsonb_agg(jsonb_build_object('module_key', m.module_key, 'registers', m.regs) ORDER BY m.module_key), '[]'::jsonb)
  FROM (
    SELECT d.module_key, jsonb_agg(jsonb_build_object('register_key', d.register_key, 'name_en', d.name_en, 'name_ar', d.name_ar) ORDER BY d.sort_order, d.register_key) AS regs
    FROM public.register_definitions d
    WHERE d.is_active AND d.module_key IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.permission_grants g WHERE g.module_key = d.module_key)
    GROUP BY d.module_key
  ) m
  );
END
$$;

CREATE OR REPLACE FUNCTION entity_alias_resolve(p_kind text, p_value text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $$
BEGIN
  -- door rule (9505, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'entity_alias_resolve: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (
SELECT coalesce((SELECT jsonb_build_object('status', 'mapped', 'target_id', a.target_id, 'label', a.label)
                   FROM public.entity_aliases a WHERE a.kind = p_kind AND a.alias = public.alias_norm(p_value) AND a.is_active),
                  jsonb_build_object('status', 'unknown'))
  );
END
$$;

CREATE OR REPLACE FUNCTION register_links_of(p_register text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $$
BEGIN
  -- door rule (9505, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'register_links_of: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (
SELECT coalesce(jsonb_agg(x.j ORDER BY x.so, x.fc), '[]'::jsonb) FROM (
    SELECT k.sort_order AS so, k.field_code AS fc, jsonb_build_object('field', k.field_code, 'target_register', k.target_register, 'target_record_type', k.target_record_type,
             'same_site', k.same_site, 'enforce', k.enforce) AS j
      FROM public.register_links k WHERE k.register_key = p_register AND k.is_active
    UNION ALL
    SELECT 100000 + t.sort_order, t.field_code, jsonb_build_object('field', t.field_code, 'target_register', public.table_link_view_register(t.source_key), 'target_source', t.source_key,
             'same_site', t.same_site, 'enforce', false)
      FROM public.register_table_links t WHERE t.register_key = p_register AND t.is_active) x
  );
END
$$;

CREATE OR REPLACE FUNCTION register_table_links_def(p_register text, p_field text)
 RETURNS SETOF register_table_links
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $$
BEGIN
  -- door rule (9505, tighten only): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'register_table_links_def: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
SELECT * FROM public.register_table_links t WHERE t.register_key = p_register AND t.field_code = p_field AND t.is_active;
END
$$;
