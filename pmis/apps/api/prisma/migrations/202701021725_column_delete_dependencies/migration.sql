-- 202701021725_column_delete_dependencies (DAY1-50 protected columns, phase 1, contract 0.15.1876): the column impact answer gains a
-- dependency report, shown in the delete dialog before the reason is typed: the computed columns of the register whose formula
-- names the column, the derive rules that read it (as the link field of the target register or the named source value of the
-- source register), the link triggers that watch it, and whether the current register template carries it.
--
-- Read-only: admin_reg_field_impact is patched IN PLACE, so its existing grants stand (CREATE OR REPLACE keeps them). No table,
-- no grant, no role, no row-level rule, no permission key. A delete or a deactivation itself is unchanged: the report informs,
-- it does not block.
-- Mirror: db/sql/202701021725_column_delete_dependencies.sql (kept byte-identical).

CREATE OR REPLACE FUNCTION admin_reg_field_impact(p_register text, p_code text, p_patch jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f public.register_fields%ROWTYPE; u jsonb; conv jsonb := NULL; to_t text; to_cat text; from_t text; used int; deps jsonb;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  SELECT * INTO f FROM public.register_fields WHERE register_key = p_register AND code = p_code;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The column does not exist in this register.')); END IF;
  u := public.reg_field_usage(p_register, p_code);
  used := (u ->> 'records_with_value')::int;
  from_t := public.rcol_eff_type(f.field_type, f.options);
  to_t := coalesce(p_patch ->> 'field_type', from_t);
  to_cat := CASE WHEN p_patch ? 'list_catalogue' THEN p_patch ->> 'list_catalogue' ELSE f.list_catalogue END;
  IF used > 0 AND (to_t <> from_t OR to_cat IS DISTINCT FROM f.list_catalogue) THEN
    conv := public.rcol_conversion(p_register, p_code, to_t, to_cat, false);
  END IF;
  deps := jsonb_build_object(
    'computed_columns', (SELECT coalesce(jsonb_agg(x.code ORDER BY x.code), '[]'::jsonb)
                           FROM public.register_fields x
                          WHERE x.register_key = p_register AND x.code <> p_code AND x.options ? 'formula'
                            AND position('"' || p_code || '"' in (x.options -> 'formula')::text) > 0),
    'derive_rules', (SELECT coalesce(jsonb_agg(r.rule ->> 'key' ORDER BY r.rule ->> 'key'), '[]'::jsonb)
                       FROM public.settings s CROSS JOIN LATERAL jsonb_array_elements(s.value -> 'rules') AS r(rule)
                      WHERE s.key = 'derive.rules'
                        AND ((r.rule ->> 'target_register' = p_register AND r.rule ->> 'link_field' = p_code)
                          OR (r.rule ->> 'source_register' = p_register AND r.rule ->> 'source' = p_code))),
    'link_triggers', (SELECT coalesce(jsonb_agg(t.source_field || ' -> ' || t.target_field ORDER BY t.source_field || ' -> ' || t.target_field), '[]'::jsonb)
                        FROM public.link_triggers t
                        JOIN public.register_links k ON k.register_key = t.register_key AND k.field_code = t.field_code
                       WHERE (t.register_key = p_register AND (t.source_field = p_code OR t.field_code = p_code))
                          OR (k.target_register = p_register AND t.target_field = p_code)),
    'in_template', f.in_template);
  RETURN jsonb_build_object('code', p_code, 'is_system', f.is_system, 'system_reason', f.system_reason, 'usage', u,
    'delete_mode', CASE WHEN f.is_system THEN 'blocked' WHEN used = 0 THEN 'hard' ELSE 'deactivate' END,
    'conversion', conv,
    'required_missing', CASE WHEN coalesce((p_patch ->> 'required')::boolean, false) AND NOT f.required THEN (u ->> 'records_missing_value')::int END,
    'dependencies', deps);
END $$;
