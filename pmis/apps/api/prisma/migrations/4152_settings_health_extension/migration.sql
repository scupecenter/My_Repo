-- 4152_settings_health_extension (triggers gap C.9, links gap 8 full scope, extension gap 30): widen the read only health check, and resolve SLA end events to live fields.
-- Additive and read only. No table, no column, no trigger, no setting, no permission key. Two replaced functions; nothing written.
-- Mirror: db/sql/4152_settings_health_extension.sql (kept identical to this file).

-- Extension gap 30: sla_end_ref_valid gains the live-field check. The closed list stays the grammar; each register-backed event must now resolve to an active
-- register_fields row. 'task.layout_submitted_date' is a built-in task values date (0074), not a register field, so it stays accepted as listed. Called from the
-- rule save path (0052:628); no CHECK constraint references it, so the STABLE volatility is safe. Existing seeds (0019:281 and the hlc fields) resolve.
CREATE OR REPLACE FUNCTION public.sla_end_ref_valid(p_ref text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT CASE
    WHEN p_ref IS NULL THEN true
    WHEN p_ref = 'task.layout_submitted_date' THEN true
    WHEN p_ref IN ('gecol.installation_finish', 'hlc.installation_date', 'hlc.in_service_date')
      THEN EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = split_part(p_ref, '.', 1) AND f.code = split_part(p_ref, '.', 2) AND f.is_active)
    ELSE false
  END
$$;
COMMENT ON FUNCTION public.sla_end_ref_valid(text) IS '0052 grammar plus 4152: each register-backed end event must resolve to an active register_fields row.';

CREATE OR REPLACE FUNCTION public.settings_reference_health() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (WITH mods AS (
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
  UNION ALL
  -- 4152: SLA end events carried by rule-set items (0052:657) get the same check as sla_rules
  SELECT 'sla_end_event', x.end_ref, 'end_field_missing'
    FROM (SELECT DISTINCT end_ref FROM public.sla_rule_set_items WHERE end_ref ~ '^(gecol|hlc)\.') x
    WHERE NOT EXISTS (SELECT 1 FROM f WHERE f.register_key = split_part(x.end_ref, '.', 1) AND f.code = split_part(x.end_ref, '.', 2))
  UNION ALL
  -- 4152: alert rules aimed at a register that exists but is retired
  SELECT 'alert_rule', r.code, 'register_key_retired'
    FROM public.alert_rules r WHERE r.enabled AND coalesce(r.params ->> 'register_key', '') <> ''
      AND EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = r.params ->> 'register_key' AND NOT d.is_active)
  UNION ALL
  SELECT 'alert_rule', r.code, 'link_register_retired'
    FROM public.alert_rules r WHERE r.enabled AND r.link ~ '^/registers/[a-z0-9_]+'
      AND EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = substring(r.link FROM '^/registers/([a-z0-9_]+)') AND NOT d.is_active)
  UNION ALL
  -- 4152 (triggers gap C.9): expiry radar entries (1367, 1450, 4117): the register and the date field of each entry must be live. `warehouse` reads warehouse_items (no register_definitions row).
  SELECT 'radar_entry', e.key, 'register_unknown'
    FROM public.settings s CROSS JOIN LATERAL jsonb_object_keys(CASE WHEN jsonb_typeof(s.value -> 'registers') = 'object' THEN s.value -> 'registers' ELSE '{}'::jsonb END) e(key)
    WHERE s.key = 'expiry.radar' AND split_part(e.key, '#', 1) <> 'warehouse'
      AND NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = split_part(e.key, '#', 1) AND d.is_active)
  UNION ALL
  SELECT 'radar_entry', e.key, 'field_missing'
    FROM public.settings s CROSS JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(s.value -> 'registers') = 'object' THEN s.value -> 'registers' ELSE '{}'::jsonb END) e
    WHERE s.key = 'expiry.radar' AND split_part(e.key, '#', 1) <> 'warehouse' AND jsonb_typeof(e.value) = 'object' AND coalesce(e.value ->> 'field', '') <> ''
      AND EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = split_part(e.key, '#', 1) AND d.is_active)
      AND NOT EXISTS (SELECT 1 FROM f WHERE f.register_key = split_part(e.key, '#', 1) AND f.code = e.value ->> 'field')
  UNION ALL
  -- 4152 (extension gap 30): SLA start events PR:<option> (0052) must name an option the live list field still offers
  SELECT 'sla_start_event', x.start_ref, 'start_option_retired'
    FROM (SELECT start_ref FROM public.sla_rules WHERE start_ref LIKE 'PR:%' AND effective_to IS NULL
          UNION SELECT start_ref FROM public.sla_rule_set_items WHERE start_ref LIKE 'PR:%') x
    WHERE NOT EXISTS (SELECT 1 FROM public.register_fields rf WHERE rf.register_key = 'procurement' AND rf.code = 'scope' AND rf.is_active AND jsonb_typeof(rf.options) = 'array' AND rf.options ? substr(x.start_ref, 4))
)
SELECT coalesce(jsonb_agg(jsonb_build_object('area', area, 'ref', ref, 'problem', problem) ORDER BY area, ref, problem), '[]'::jsonb) FROM probs);
END $$;
ALTER FUNCTION public.settings_reference_health() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.settings_reference_health() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.settings_reference_health() TO pmis_definer, pmis_app;
COMMENT ON FUNCTION public.settings_reference_health() IS '4080/4152: read only list of settings that point at a field, register, module, role, group or user that no longer exists. Writes nothing.';
