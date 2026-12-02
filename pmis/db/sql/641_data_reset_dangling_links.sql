-- 0641: the data reset preview shows the links that would dangle (contract 0.15.570). Information first, never blocking.
-- A record of a register that is NOT in the scope can point at a record that IS (today: data ->> 'procurement_record_id', the link the closure of the parts follows
-- for invoices, advances and car bookings). The closure already takes the parts that depend on a chosen part; this counts what is left outside it, per part that
-- points and per part pointed at, so the System Admin sees it before asking for the reset and can add the part to the scope with one click (the screen only changes the
-- chosen parts; the closure, the hash and the four-eyes approval stay exactly as they are). Nothing is deleted or blocked by this count; it is read only.
-- Additive: one read-only function and a full CREATE OR REPLACE of data_reset_plan_json (same body as before, plus the dangling_links key). No table, no grant on a table, no right.

CREATE OR REPLACE FUNCTION data_reset_dangling_links(p_parts text[]) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH c AS (SELECT public.data_reset_closure(p_parts) AS parts),
  src AS (
    SELECT rr.id, rr.data ->> 'procurement_record_id' AS k,
           CASE WHEN rr.register_key = 'contractors' OR (rr.register_key = 'car_dispatcher' AND rr.record_type = 'vehicle') THEN NULL
                ELSE coalesce(public.data_reset_register_part(rr.register_key), 'sites') END AS sp
    FROM public.register_records rr WHERE rr.data ? 'procurement_record_id' AND coalesce(rr.data ->> 'procurement_record_id', '') <> ''
  ), hit AS (
    SELECT s.id, s.sp, coalesce(public.data_reset_register_part(t.register_key), 'sites') AS tp
    FROM src s CROSS JOIN c
    JOIN public.register_records t ON t.id::text = s.k OR t.entity_id::text = s.k
    WHERE s.sp IS NOT NULL AND NOT (s.sp = ANY (c.parts)) AND coalesce(public.data_reset_register_part(t.register_key), 'sites') = ANY (c.parts)
  ), g AS (SELECT sp, tp, count(DISTINCT id) AS n FROM hit GROUP BY sp, tp)
  SELECT coalesce(jsonb_agg(jsonb_build_object('source_part', g.sp, 'target_part', g.tp, 'links', g.n,
           'source_label_en', ps.label_en, 'source_label_ar', ps.label_ar, 'target_label_en', pt.label_en, 'target_label_ar', pt.label_ar)
         ORDER BY ps.ord, pt.ord), '[]'::jsonb)
  FROM g JOIN public.data_reset_parts() ps ON ps.code = g.sp JOIN public.data_reset_parts() pt ON pt.code = g.tp
$$;
COMMENT ON FUNCTION data_reset_dangling_links(text[]) IS '0641: links of records outside the scope that point at records inside it (read only, for the reset preview).';
REVOKE ALL ON FUNCTION data_reset_dangling_links(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION data_reset_dangling_links(text[]) TO pmis_reset_owner, pmis_definer, pmis_identity_owner;

-- The plan of a scope for the screen, as 0152 defined it, with the 0370 keys (narrow, narrowable) and the new dangling_links key. One full definition; the stored text is not patched.
CREATE OR REPLACE FUNCTION data_reset_plan_json(p_parts text[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE plan jsonb; err text; sj jsonb := public.data_reset_scope_json(p_parts); c text[] := public.data_reset_closure(p_parts); req text[];
BEGIN
  req := CASE WHEN p_parts IS NULL THEN c ELSE p_parts END;
  IF public.data_reset_maintenance() THEN
    -- while a run is open the plan is not counted (the counts would be of the data being deleted, and a read must not write while the run starts)
    plan := jsonb_build_object('plan', '[]'::jsonb, 'parts', '[]'::jsonb, 'files', 0);
  ELSE
    BEGIN
      plan := public.data_reset_core(false, NULL, NULL, NULL, NULL, p_parts, NULL);
    EXCEPTION WHEN others THEN
      -- a table without a decision (a later migration) or a right missing: the screen says why, and the run is refused (plan_incomplete)
      err := left(SQLERRM, 1000);
      plan := jsonb_build_object('plan', '[]'::jsonb, 'parts', '[]'::jsonb, 'files', 0);
    END;
  END IF;
  RETURN jsonb_build_object(
    'scope', sj, 'narrow', public.data_reset_narrow(),
    'tables', (SELECT coalesce(jsonb_agg(jsonb_build_object('table', e ->> 'tbl', 'action', e ->> 'action', 'part', e ->> 'part', 'rows', (e ->> 'rows')::bigint,
                 'delete', (e ->> 'delete')::bigint, 'keep', (e ->> 'keep')::bigint)), '[]'::jsonb) FROM jsonb_array_elements(plan -> 'plan') e),
    'delete_rows', (SELECT coalesce(sum((e ->> 'delete')::bigint), 0) FROM jsonb_array_elements(plan -> 'plan') e WHERE e ->> 'tbl' <> 'users'),
    'keep_rows', (SELECT coalesce(sum((e ->> 'keep')::bigint), 0) FROM jsonb_array_elements(plan -> 'plan') e),
    'accounts_to_deactivate', coalesce((SELECT (e ->> 'delete')::bigint FROM jsonb_array_elements(plan -> 'plan') e WHERE e ->> 'tbl' = 'users'), 0),
    'files', (plan ->> 'files')::bigint,
    'error', err,
    'dangling_links', public.data_reset_dangling_links(p_parts),
    'parts', (SELECT jsonb_agg(jsonb_build_object('code', p.code, 'group', p.grp, 'kind', p.kind, 'label_en', p.label_en, 'label_ar', p.label_ar,
                'depends_on', to_jsonb(p.depends_on),
                'dependents', to_jsonb(ARRAY(SELECT d.code FROM public.data_reset_parts() d WHERE p.code = ANY (d.depends_on) ORDER BY d.ord)),
                'rows', coalesce((x ->> 'rows')::bigint, 0), 'tables', coalesce(x -> 'tables', '{}'::jsonb),
                'narrowable', p.code = ANY (public.data_reset_narrowable()), 'requested', p.code = ANY (req), 'selected', p.code = ANY (c), 'added', p.code = ANY (c) AND NOT (p.code = ANY (req)))
              ORDER BY p.ord)
              FROM public.data_reset_parts() p LEFT JOIN LATERAL (SELECT e AS x FROM jsonb_array_elements(plan -> 'parts') e WHERE e ->> 'code' = p.code) y ON true));
END $$;
