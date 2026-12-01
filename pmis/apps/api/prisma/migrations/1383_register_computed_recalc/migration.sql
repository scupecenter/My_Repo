-- 0.15.1383 (XL-6 e1): a formula change back-fills the rows the register screen shows. When the admin saves a computed column or
-- changes its formula, the rows written before it carried no value (or the old one) until someone re-saved each row. The column
-- screen's create and formula-changing patch call reg_computed_recalc in the same step: every latest, non-voided version of the
-- register's rows is recomputed with the trigger's own evaluator (094 + 0954: NULL or empty inputs and a division by zero give
-- NULL, and the key is then removed from the row) and the response carries the count. Additive: one new definer function, no
-- table, grant, role or audit change. The BEFORE trigger re-derives the same value on each touched row, so a stale sibling
-- column is healed too. Superseded versions keep the values they had (history).
CREATE OR REPLACE FUNCTION reg_computed_recalc(p_register text, p_code text) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE fm jsonb; r record; res numeric; a numeric; b numeric; n int := 0;
BEGIN
  SELECT x.options -> 'formula' INTO fm FROM public.register_fields x
   WHERE x.register_key = p_register AND x.code = p_code AND x.is_active AND x.derived AND x.field_type = 'number'
     AND jsonb_typeof(x.options) = 'object' AND x.options ? 'formula';
  IF fm IS NULL THEN RETURN 0; END IF;
  FOR r IN SELECT id, data FROM public.register_records q
           WHERE q.register_key = p_register AND q.state <> 'voided'
             AND NOT EXISTS (SELECT 1 FROM public.register_records v WHERE v.entity_id = q.entity_id AND v.version_no > q.version_no)
           ORDER BY q.id LOOP
    res := NULL;
    BEGIN
      IF fm ? 'expr' THEN
        res := round(public.reg_expr_eval(fm -> 'expr', r.data), 4);
      ELSIF fm ->> 'op' = 'days_between' THEN
        res := (r.data ->> (fm ->> 'b'))::date - (r.data ->> (fm ->> 'a'))::date;
      ELSE
        a := (r.data ->> (fm ->> 'a'))::numeric; b := (r.data ->> (fm ->> 'b'))::numeric;
        res := CASE fm ->> 'op' WHEN 'sum' THEN a + b WHEN 'diff' THEN a - b WHEN 'product' THEN a * b WHEN 'ratio' THEN CASE WHEN b = 0 THEN NULL ELSE round(a / b, 4) END END;
      END IF;
    EXCEPTION WHEN others THEN res := NULL;
    END;
    UPDATE public.register_records rr SET data = CASE WHEN res IS NULL THEN rr.data - p_code ELSE jsonb_set(rr.data, ARRAY[p_code], to_jsonb(res)) END WHERE rr.id = r.id;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
ALTER FUNCTION reg_computed_recalc(text, text) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION reg_computed_recalc(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION reg_computed_recalc(text, text) TO pmis_definer, pmis_app;
