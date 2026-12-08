-- 1720 (LH-9 follow-up): per-kind "closed" states, due date and last activity for the entity page. Additive. Stacked on 0921 (entity_kinds).
-- No permission, RLS or grant change on an existing table or function.
--   * entity_kinds gains closed_states (the states that count as closed for that kind: the open counts and the overdue count of the page), due_expr and
--     activity_expr (code, alias t, like label_expr: where the due date and the last change of that kind are read). A kind with no expression has no overdue
--     or no last activity, shown as such. closed_states is edited in Settings > Registers > Entity kinds through the existing admin_save_entity_kind.
--   * entity_facts(kind, ids): open flag, overdue flag and last activity of the given records, SECURITY INVOKER (row security of the caller applies, as entity_ref).
SELECT set_config('app.region_ids', '*', true);

ALTER TABLE entity_kinds ADD COLUMN IF NOT EXISTS closed_states text[] NOT NULL DEFAULT ARRAY['approved', 'closed', 'done', 'completed', 'voided', 'cancelled'];
ALTER TABLE entity_kinds ADD COLUMN IF NOT EXISTS due_expr text;
ALTER TABLE entity_kinds ADD COLUMN IF NOT EXISTS activity_expr text;
COMMENT ON COLUMN entity_kinds.closed_states IS '1720 (LH-9): states of this kind that count as closed (edited in Settings).';
COMMENT ON COLUMN entity_kinds.due_expr IS '1720 (LH-9): SQL over alias t for the due date of a record of this kind (code, not edited in Settings); NULL = the kind has no due date.';
COMMENT ON COLUMN entity_kinds.activity_expr IS '1720 (LH-9): SQL over alias t for the last change of a record of this kind (code, not edited in Settings); NULL = none.';

UPDATE entity_kinds SET due_expr = 't.due_date', activity_expr = 't.updated_at', closed_states = ARRAY['approved', 'na', 'skipped'] WHERE kind = 'task';
UPDATE entity_kinds SET due_expr = 't.target_date', activity_expr = 't.updated_at', closed_states = ARRAY['closed', 'cancelled'] WHERE kind = 'snag';
UPDATE entity_kinds SET activity_expr = 't.updated_at' WHERE kind IN ('site', 'document', 'register_record');

CREATE OR REPLACE FUNCTION entity_facts(p_kind text, p_ids uuid[]) RETURNS TABLE (ent_id uuid, ent_open boolean, ent_overdue boolean, ent_activity timestamptz)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE k public.entity_kinds%ROWTYPE;
BEGIN
  SELECT * INTO k FROM public.entity_kinds e WHERE e.kind = p_kind AND e.is_active;
  IF NOT FOUND OR p_ids IS NULL OR coalesce(array_length(p_ids, 1), 0) = 0 THEN RETURN; END IF;
  RETURN QUERY EXECUTE format(
    'SELECT x.id, x.is_open, (x.is_open AND x.due IS NOT NULL AND x.due < public.cal_today()), x.act FROM (SELECT t.%I AS id, (%s)::text AS st, (%s)::date AS due, (%s)::timestamptz AS act, '
    'coalesce((%s)::text, '''') <> ALL ($2) AS is_open FROM public.%I t WHERE t.%I = ANY ($1)%s) x',
    k.id_column, coalesce(k.state_expr, 'NULL::text'), coalesce(k.due_expr, 'NULL::date'), coalesce(k.activity_expr, 'NULL::timestamptz'),
    coalesce(k.state_expr, 'NULL::text'), k.source_table, k.id_column, coalesce(' AND ' || k.where_extra, ''))
    USING p_ids, k.closed_states;
END $$;
REVOKE ALL ON FUNCTION entity_facts(text, uuid[]) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT EXECUTE ON FUNCTION public.entity_facts(text, uuid[]) TO pmis_app; END IF;
END $$;

-- The settings reader and writer carry closed_states (patched in place; the rest of 0921 is unchanged).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.entity_kinds_json()'::regprocedure);
  IF position('closed_states' IN def) = 0 THEN
    IF position('''version'', e.version, ''href_template''' IN def) = 0 THEN RAISE EXCEPTION 'entity_kinds_json: the expected text was not found'; END IF;
    def := replace(def, '''version'', e.version, ''href_template''', '''version'', e.version, ''closed_states'', to_jsonb(e.closed_states), ''href_template''');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.admin_save_entity_kind(text,jsonb,text,integer)'::regprocedure);
  IF position('closed_states' IN def) = 0 THEN
    IF position('act boolean; srt int;' IN def) = 0 OR position('ARRAY[''name_en'', ''name_ar'', ''is_active'', ''sort_order'']' IN def) = 0
       OR position('  srt := coalesce((p_patch ->> ''sort_order'')::int, cur.sort_order);' IN def) = 0 OR position('is_active = act, sort_order = srt, version = version + 1' IN def) = 0
       OR position('''sort_order'', cur.sort_order, ''version'', cur.version)' IN def) = 0 OR position('''sort_order'', e.sort_order, ''version'', e.version) INTO after' IN def) = 0
       OR position('  IF errs <> ''[]''::jsonb THEN' IN def) = 0 THEN RAISE EXCEPTION 'admin_save_entity_kind: the expected text was not found'; END IF;
    def := replace(def, 'act boolean; srt int;', 'act boolean; srt int; cs text[];');
    def := replace(def, 'ARRAY[''name_en'', ''name_ar'', ''is_active'', ''sort_order'']', 'ARRAY[''name_en'', ''name_ar'', ''is_active'', ''sort_order'', ''closed_states'']');
    def := replace(def, 'name_en, name_ar, is_active or sort_order.', 'name_en, name_ar, is_active, sort_order or closed_states.');
    def := replace(def, '  IF errs <> ''[]''::jsonb THEN',
      '  IF p_patch ? ''closed_states'' AND (jsonb_typeof(p_patch -> ''closed_states'') <> ''array'' OR jsonb_array_length(p_patch -> ''closed_states'') > 30'
      || ' OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_patch -> ''closed_states'') z WHERE jsonb_typeof(z) <> ''string'' OR (z #>> ''{}'') !~ ''^[a-z][a-z0-9_]{1,40}$'')) THEN'
      || ' errs := errs || public.reg_err_item(''/closed_states'', ''invalid'', ''A list of at most 30 state codes.''); END IF;'
      || E'\n  IF errs <> ''[]''::jsonb THEN');
    def := replace(def, '  srt := coalesce((p_patch ->> ''sort_order'')::int, cur.sort_order);',
      '  srt := coalesce((p_patch ->> ''sort_order'')::int, cur.sort_order);'
      || E'\n  cs := CASE WHEN p_patch ? ''closed_states'' THEN ARRAY(SELECT jsonb_array_elements_text(p_patch -> ''closed_states'')) ELSE cur.closed_states END;');
    def := replace(def, 'is_active = act, sort_order = srt, version = version + 1', 'is_active = act, sort_order = srt, closed_states = cs, version = version + 1');
    def := replace(def, '''sort_order'', cur.sort_order, ''version'', cur.version)', '''sort_order'', cur.sort_order, ''version'', cur.version, ''closed_states'', to_jsonb(cur.closed_states))');
    def := replace(def, '''sort_order'', e.sort_order, ''version'', e.version) INTO after', '''sort_order'', e.sort_order, ''version'', e.version, ''closed_states'', to_jsonb(e.closed_states)) INTO after');
    EXECUTE def;
  END IF;
END $$;
