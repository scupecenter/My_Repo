-- 4083_settings_reference_health (links review gap 8, with 37, 38 and 41): a read only check of the settings that point at something by name.
-- Mirror: apps/api/prisma/migrations/4083_settings_reference_health/migration.sql (kept identical).
-- Additive. No table, no column, no trigger, no setting, no permission key. One STABLE function; it writes nothing.
-- Why: these settings are validated only when they are saved. Later a field is hidden, a register is retired, a role is removed, and the setting points at nothing
-- and does nothing, silently. The function lists each such reference with the area, what it points at and the problem. It never returns record data.
-- Families checked: register links (field, label fields), link triggers (source and target field), link fills (link, source and target field), alert rules (module audience, register key, in-app
-- register link), SLA end events (register.field), derive rules (registers, link field, source field), duplicate-row policy (register keys), staff registry
-- visibility entries (user, role, group). Not checkable in the database: the route of an alert rule link (routes live in the web app), the notification
-- policy and mail kinds (read from their own screens).
CREATE OR REPLACE FUNCTION public.settings_reference_health() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
BEGIN
  -- grant-gate: a signed-in actor, or a signed job context (via = job with a job_name); nothing else.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'settings_reference_health: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (
WITH mods AS (
  SELECT module_key AS k FROM public.register_definitions WHERE module_key IS NOT NULL
  UNION SELECT split_part(module_key, '.', 1) FROM public.permission_grants
  UNION SELECT module_key FROM public.role_default_modules
  UNION SELECT module_key FROM public.user_role_assignment_modules
), f AS (
  SELECT register_key, code FROM public.register_fields WHERE is_active
), probs(area, ref, problem) AS (
  -- register links: the link field itself and the label fields of the target
  SELECT 'register_link', l.register_key || '.' || l.field_code, 'link_field_missing'
    FROM public.register_links l WHERE l.is_active AND NOT EXISTS (SELECT 1 FROM f WHERE f.register_key = l.register_key AND f.code = l.field_code)
  UNION ALL
  SELECT 'register_link', l.register_key || '.' || l.field_code || ' > ' || x, 'label_field_missing'
    FROM public.register_links l CROSS JOIN LATERAL unnest(l.label_fields) AS x
    WHERE l.is_active AND NOT EXISTS (SELECT 1 FROM f WHERE f.register_key = l.target_register AND f.code = x)
  UNION ALL
  -- link triggers (both kinds): the source field is a field of the register that holds the link, the target field one of the linked register
  SELECT 'link_trigger', t.register_key || '.' || t.field_code || ' source ' || t.source_field, 'source_field_missing'
    FROM public.link_triggers t WHERE t.enabled AND NOT EXISTS (SELECT 1 FROM f WHERE f.register_key = t.register_key AND f.code = t.source_field)
  UNION ALL
  SELECT 'link_trigger', t.register_key || '.' || t.field_code || ' target ' || t.target_field, 'target_field_missing'
    FROM public.link_triggers t JOIN public.register_links l ON l.register_key = t.register_key AND l.field_code = t.field_code
    WHERE t.enabled AND NOT EXISTS (SELECT 1 FROM f WHERE f.register_key = l.target_register AND f.code = t.target_field)
  UNION ALL
  -- link fills (register_link_fills, 0772): the declared link must be live, the source field a field of the register that holds the link, the target field one of the linked register
  SELECT 'link_fill', x.register_key || '.' || x.link_field || ' link', 'link_missing'
    FROM public.register_link_fills x WHERE x.is_active AND NOT EXISTS (SELECT 1 FROM public.register_links l WHERE l.register_key = x.register_key AND l.field_code = x.link_field AND l.is_active)
  UNION ALL
  SELECT 'link_fill', x.register_key || '.' || x.link_field || ' source ' || x.source_field, 'source_field_missing'
    FROM public.register_link_fills x WHERE x.is_active AND NOT EXISTS (SELECT 1 FROM f WHERE f.register_key = x.register_key AND f.code = x.source_field)
  UNION ALL
  SELECT 'link_fill', x.register_key || '.' || x.link_field || ' target ' || x.target_field, 'target_field_missing'
    FROM public.register_link_fills x JOIN public.register_links l ON l.register_key = x.register_key AND l.field_code = x.link_field
    WHERE x.is_active AND NOT EXISTS (SELECT 1 FROM f WHERE f.register_key = l.target_register AND f.code = x.target_field)
  UNION ALL
  -- alert rules (gap 37): the module audience, the register key param and an in-app register link
  SELECT 'alert_rule', r.code, 'audience_module_unknown'
    FROM public.alert_rules r WHERE r.enabled AND r.audience ->> 'type' = 'module' AND NOT EXISTS (SELECT 1 FROM mods WHERE k = r.audience ->> 'module')
  UNION ALL
  SELECT 'alert_rule', r.code, 'register_key_unknown'
    FROM public.alert_rules r WHERE r.enabled AND coalesce(r.params ->> 'register_key', '') <> ''
      AND NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = r.params ->> 'register_key')
  UNION ALL
  SELECT 'alert_rule', r.code, 'link_register_unknown'
    FROM public.alert_rules r WHERE r.enabled AND r.link ~ '^/registers/[a-z0-9_]+'
      AND NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = substring(r.link FROM '^/registers/([a-z0-9_]+)'))
  UNION ALL
  -- SLA end events (gap 30): register.field must still be a live field
  SELECT 'sla_end_event', x.end_ref, 'end_field_missing'
    FROM (SELECT DISTINCT end_ref FROM public.sla_rules WHERE end_ref ~ '^(gecol|hlc)\.' AND effective_to IS NULL) x
    WHERE NOT EXISTS (SELECT 1 FROM f WHERE f.register_key = split_part(x.end_ref, '.', 1) AND f.code = split_part(x.end_ref, '.', 2))
  UNION ALL
  -- derive rules (gap 41)
  SELECT 'derive_rule', r ->> 'key', 'register_unknown'
    FROM public.settings s CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.value -> 'rules') = 'array' THEN s.value -> 'rules' ELSE '[]'::jsonb END) r
    WHERE s.key = 'derive.rules' AND coalesce((r ->> 'enabled')::boolean, true)
      AND (NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = r ->> 'target_register')
        OR NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = r ->> 'source_register'))
  UNION ALL
  SELECT 'derive_rule', r ->> 'key', 'link_field_missing'
    FROM public.settings s CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.value -> 'rules') = 'array' THEN s.value -> 'rules' ELSE '[]'::jsonb END) r
    WHERE s.key = 'derive.rules' AND coalesce((r ->> 'enabled')::boolean, true) AND coalesce(r ->> 'link_field', '') <> ''
      AND NOT EXISTS (SELECT 1 FROM f WHERE f.register_key = r ->> 'target_register' AND f.code = r ->> 'link_field')
  UNION ALL
  SELECT 'derive_rule', r ->> 'key', 'source_field_missing'
    FROM public.settings s CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.value -> 'rules') = 'array' THEN s.value -> 'rules' ELSE '[]'::jsonb END) r
    WHERE s.key = 'derive.rules' AND coalesce((r ->> 'enabled')::boolean, true) AND coalesce(r ->> 'source', '') NOT IN ('', 'external_party')
      AND NOT EXISTS (SELECT 1 FROM f WHERE f.register_key = r ->> 'source_register' AND f.code = r ->> 'source')
  UNION ALL
  -- duplicate-row policy (gap 41)
  SELECT 'duplicate_rows', k.key, 'register_unknown'
    FROM public.settings s CROSS JOIN LATERAL jsonb_object_keys(CASE WHEN jsonb_typeof(s.value -> 'registers') = 'object' THEN s.value -> 'registers' ELSE '{}'::jsonb END) AS k(key)
    WHERE s.key = 'imports.duplicate_rows' AND NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = k.key)
  UNION ALL
  -- staff registry visibility (gap 38): an entry with no user, role or group behind it
  SELECT 'staff_visibility', e.field || ' ' || e.mode || ' ' || e.kind, 'ref_missing'
    FROM public.staff_registry_visibility_entries e
    WHERE (e.kind = 'user' AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = e.ref_id))
       OR (e.kind = 'role' AND NOT EXISTS (SELECT 1 FROM public.roles r WHERE r.id = e.ref_id))
       OR (e.kind = 'group' AND NOT EXISTS (SELECT 1 FROM public.groups g WHERE g.id = e.ref_id))
)
SELECT coalesce(jsonb_agg(jsonb_build_object('area', area, 'ref', ref, 'problem', problem) ORDER BY area, ref, problem), '[]'::jsonb) FROM probs
  );
END $$;
ALTER FUNCTION public.settings_reference_health() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.settings_reference_health() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.settings_reference_health() TO pmis_definer, pmis_app;
COMMENT ON FUNCTION public.settings_reference_health() IS '4083: read only list of settings that point at a field, register, module, role, group or user that no longer exists. Writes nothing.';
