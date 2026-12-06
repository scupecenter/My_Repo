-- 1160 (FR-13): undo of a bulk change on a register (bulk edit of one field, find and replace), audit based.
-- Mirror: db/sql/1160_bulk_change_batches.sql (kept byte-identical to apps/api/prisma/migrations/1160_bulk_change_batches/migration.sql).
--   Additive: four functions, no table, no grant or permission change, nothing deleted. The reset plan is unchanged (no new table).
--   A batch is one audit row (action register_bulk_batch) written through log_audit_write: the register, the kind and the list of
--   { id, field, before, after } of the records the bulk change really changed. The undo itself is done by the API record by record through
--   the normal edit path (rights, field rules, locks, If-Match), only on a record that still holds the value the batch wrote. When the undo ran,
--   a second audit row (register_bulk_batch_undo) closes the batch, so it cannot be undone twice.
--   Only the person who made the batch, or a System Admin, reads or closes it. Import batches keep their own undo (import_batches.status).

CREATE OR REPLACE FUNCTION bulk_batch_record(p_key text, p_kind text, p_items jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nid uuid := gen_random_uuid(); x jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = p_key AND d.is_active AND d.enabled) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This register is not available.'));
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('edit', 'find_replace') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind', 'invalid', 'edit or find_replace.')));
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/items', 'invalid', 'From 1 to 1000 changed records.')));
  END IF;
  FOR x IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    IF jsonb_typeof(x) <> 'object' OR (x ->> 'id') IS NULL OR (x ->> 'id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR (x ->> 'field') IS NULL OR (x ->> 'field') !~ '^[a-z][a-z0-9_]{0,59}$' OR NOT (x ? 'before') OR NOT (x ? 'after') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/items', 'invalid', 'Each item names a record id, a field, the value before and the value after.')));
    END IF;
  END LOOP;
  IF length(p_items::text) > 400000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/items', 'too_large', 'The batch is too large.')));
  END IF;
  PERFORM public.log_audit_write('register_bulk_batch', 'register_batch', nid::text, NULL,
    jsonb_build_object('register_key', p_key, 'kind', p_kind, 'items', p_items), 'bulk change');
  RETURN jsonb_build_object('batch_id', nid, 'register_key', p_key, 'kind', p_kind, 'count', jsonb_array_length(p_items));
END $$;

-- One batch with its items, for the person who made it (or a System Admin). `undone` is true once the closing row exists.
CREATE OR REPLACE FUNCTION bulk_batch_get(p_batch uuid, p_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a public.audit_log%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO a FROM public.audit_log l WHERE l.action = 'register_bulk_batch' AND l.entity_type = 'register_batch' AND l.entity_id = p_batch::text
    AND l.after ->> 'register_key' = p_key;
  IF NOT FOUND OR (a.actor_id IS DISTINCT FROM public.app_actor() AND NOT coalesce(public.app_user_is_system_admin(public.app_actor()), false)) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The bulk change does not exist or is not yours.'));
  END IF;
  RETURN jsonb_build_object('batch_id', p_batch, 'register_key', p_key, 'kind', a.after ->> 'kind', 'at', a.at, 'items', a.after -> 'items',
    'undone', EXISTS (SELECT 1 FROM public.audit_log u WHERE u.action = 'register_bulk_batch_undo' AND u.entity_type = 'register_batch' AND u.entity_id = p_batch::text));
END $$;

-- Closes a batch after the undo ran (once): the counts of the records put back and of those left because they changed since.
CREATE OR REPLACE FUNCTION bulk_batch_close(p_batch uuid, p_key text, p_done integer, p_left integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE b jsonb;
BEGIN
  b := public.bulk_batch_get(p_batch, p_key);
  IF (b ->> 'undone')::boolean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This bulk change was already undone.'));
  END IF;
  PERFORM public.log_audit_write('register_bulk_batch_undo', 'register_batch', p_batch::text, NULL,
    jsonb_build_object('register_key', p_key, 'undone', greatest(p_done, 0), 'left', greatest(p_left, 0)), 'undo of a bulk change');
  RETURN jsonb_build_object('batch_id', p_batch, 'undone', greatest(p_done, 0), 'left', greatest(p_left, 0));
END $$;

-- The last bulk changes of the caller on a register that are still open to undo (newest first, at most 20, items not included).
CREATE OR REPLACE FUNCTION bulk_batch_recent(p_key text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('batch_id', t.entity_id, 'kind', t.kind, 'count', t.n, 'field', t.field, 'at', t.at) ORDER BY t.at DESC), '[]'::jsonb)
  FROM (
    SELECT l.entity_id, l.after ->> 'kind' AS kind, jsonb_array_length(l.after -> 'items') AS n, l.after -> 'items' -> 0 ->> 'field' AS field, l.at
    FROM public.audit_log l
    WHERE l.action = 'register_bulk_batch' AND l.entity_type = 'register_batch' AND l.actor_id = public.app_actor() AND l.after ->> 'register_key' = p_key
      AND NOT EXISTS (SELECT 1 FROM public.audit_log u WHERE u.action = 'register_bulk_batch_undo' AND u.entity_type = 'register_batch' AND u.entity_id = l.entity_id)
    ORDER BY l.at DESC LIMIT 20
  ) t
$$;

GRANT SELECT ON public.audit_log TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['bulk_batch_record(text,text,jsonb)', 'bulk_batch_get(uuid,text)', 'bulk_batch_close(uuid,text,integer,integer)', 'bulk_batch_recent(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f); END IF;
  END LOOP;
END $$;
