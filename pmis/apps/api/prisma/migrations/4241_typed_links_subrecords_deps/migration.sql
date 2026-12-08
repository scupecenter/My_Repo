-- 4241_typed_links_subrecords_deps: typed relations, sub-records and record-level dependency scheduling (records review 2026-12-05, gap I-3; docs/plans/2026-12-05-typed-links-subrecords-deps.md).
--
-- The review (§5.7 items 9–11) found links declared but untyped (no link-type vocabulary, no reverse view), no nested records, and no
-- dependency concept between records (the timeline shows date bars only; the site Gantt computes a critical path at SITE level, SiteGantt.tsx —
-- this is the RECORD-level equivalent). This migration adds all three, following the Jira/Asana/ClickUp/Monday pattern, on the existing
-- register_links / register_records model:
--   1. Typed links: register_links gains link_type (relates_to | blocks | blocked_by | duplicates | duplicated_by, default relates_to)
--      and reverse_label. register_links_of() returns the type; record_related_typed() returns the related records of one record with the
--      type and the direction (forward/reverse). The existing record_related() shape is untouched, so the Related panel keeps working.
--   2. Sub-records: register_records gains parent_entity_id (same register, same site, no cycles). record_set_parent() (entry holder or
--      admin, reason, audit; entry/in_review only — an approved record is never reparented in place), record_children(),
--      record_ancestors() and record_subtree() (depth-capped at 20).
--   3. Dependencies: record_dependencies (predecessor -> successor, one date field each, lag in days; same register and site, no cycles).
--      record_dependency_save()/record_dependency_delete() (entry holder or admin, reason, audit). Auto-shift folds into the existing
--      register_records_computed trigger (reg_computed_apply, patched in place like 0954 — NO new trigger, the trigger budget does not
--      move): when a predecessor's date field moves, its successors' date fields move by the same delta (successor = predecessor + lag),
--      transitively, entry/in_review rows only; a blocked (approved) successor stops its subtree. record_critical_path() returns the
--      longest chain by date span (last date minus first date) for a register+site.
-- Additive. SAFE TO REPEAT. No grant, role or permission key changes: the doors require an entry holder of the record or a System Admin.
-- Mirror: db/sql/4241_typed_links_subrecords_deps.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

-- 1. Typed links ---------------------------------------------------------------
ALTER TABLE public.register_links ADD COLUMN IF NOT EXISTS link_type text NOT NULL DEFAULT 'relates_to'
  CHECK (link_type IN ('relates_to', 'blocks', 'blocked_by', 'duplicates', 'duplicated_by'));
ALTER TABLE public.register_links ADD COLUMN IF NOT EXISTS reverse_label text CHECK (reverse_label IS NULL OR char_length(btrim(reverse_label)) BETWEEN 1 AND 80);

-- register_links_of() now also returns the type and the reverse label (same signature, patched in place).
CREATE OR REPLACE FUNCTION public.register_links_of(p_register text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx() ->> 'via', '') <> 'job' THEN
    RAISE EXCEPTION 'register_links_of: a signed-in actor or a signed job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('field', k.field_code, 'target_register', k.target_register, 'target_record_type', k.target_record_type,
           'same_site', k.same_site, 'enforce', k.enforce, 'link_type', k.link_type, 'reverse_label', k.reverse_label) ORDER BY k.sort_order, k.field_code), '[]'::jsonb)
  FROM public.register_links k WHERE k.register_key = p_register AND k.is_active);
END
$$;

-- The save door for a link type: an admin of settings, reason, audit.
CREATE OR REPLACE FUNCTION public.register_link_type_save(p_register text, p_field text, p_type text, p_reverse_label text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.register_links%ROWTYPE; before jsonb; after jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_type NOT IN ('relates_to', 'blocks', 'blocked_by', 'duplicates', 'duplicated_by') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/link_type', 'invalid', 'relates_to, blocks, blocked_by, duplicates or duplicated_by.')));
  END IF;
  SELECT * INTO cur FROM public.register_links WHERE register_key = p_register AND field_code = p_field FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such declared link.')); END IF;
  SELECT to_jsonb(cur) INTO before;
  UPDATE public.register_links SET link_type = p_type, reverse_label = nullif(btrim(coalesce(p_reverse_label, '')), '') WHERE register_key = p_register AND field_code = p_field;
  SELECT to_jsonb(x) INTO after FROM public.register_links x WHERE x.register_key = p_register AND x.field_code = p_field;
  PERFORM public.log_audit_write('register_link_type_update', 'register_link', p_register || '.' || p_field, before, after, btrim(p_reason));
  RETURN jsonb_build_object('register_key', p_register, 'field_code', p_field, 'link_type', p_type);
END $$;

-- The related records of one record, with the link type and the direction. Forward = this record holds the link field; reverse = another
-- record's link field names this record. Read only; the caller sees only records of regions they may read.
CREATE OR REPLACE FUNCTION public.record_related_typed(p_register text, p_entity uuid)
RETURNS TABLE (other_register text, other_entity uuid, other_record uuid, other_code text, field_code text, link_type text, direction text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
#variable_conflict use_column
BEGIN
  -- grant-gate: a signed-in actor, or a signed job context (via = job with a job_name); nothing else.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'record_related_typed: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
  SELECT k.target_register, t.entity_id, t.id, t.data ->> 'code', k.field_code, k.link_type, 'forward'
    FROM public.register_links k
    JOIN public.register_records s ON s.register_key = p_register AND s.entity_id = p_entity AND s.is_current
    JOIN public.register_records t ON t.register_key = k.target_register AND t.is_current AND t.state <> 'voided'
         AND (t.entity_id::text = s.data ->> k.field_code OR t.id::text = s.data ->> k.field_code)
   WHERE k.register_key = p_register AND k.is_active AND public.app_region_read(t.is_global, t.region_id)
  UNION ALL
  SELECT k.register_key, s.entity_id, s.id, s.data ->> 'code', k.field_code, k.link_type, 'reverse'
    FROM public.register_links k
    JOIN public.register_records t ON t.register_key = k.target_register AND t.entity_id = p_entity AND t.is_current
    JOIN public.register_records s ON s.register_key = k.register_key AND s.is_current AND s.state <> 'voided'
         AND (t.entity_id::text = s.data ->> k.field_code OR t.id::text = s.data ->> k.field_code)
   WHERE k.target_register = p_register AND k.is_active AND public.app_region_read(s.is_global, s.region_id);
END $$;

-- 2. Sub-records ---------------------------------------------------------------
ALTER TABLE public.register_records ADD COLUMN IF NOT EXISTS parent_entity_id uuid;
CREATE INDEX IF NOT EXISTS register_records_parent ON public.register_records (parent_entity_id) WHERE parent_entity_id IS NOT NULL;

-- May the caller change this record: an admin of settings, or an entry holder of its register+region (same gate as the link-trigger proposals).
CREATE OR REPLACE FUNCTION public.record_may_edit(p_record public.register_records) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.app_actor_is_admin('settings', 'edit')
      OR EXISTS (SELECT 1 FROM public.reg_entry_holders(p_record.register_key, p_record.region_id) e WHERE e.user_id = public.app_actor())
$$;

CREATE OR REPLACE FUNCTION public.record_set_parent(p_record uuid, p_parent_entity uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE rec public.register_records%ROWTYPE; par public.register_records%ROWTYPE; anc uuid; depth int := 0;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO rec FROM public.register_records WHERE id = p_record AND is_current FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such record.')); END IF;
  IF NOT public.record_may_edit(rec) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such record.')); END IF;
  IF rec.state NOT IN ('entry', 'in_review') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/parent_entity_id', 'invalid', 'Only a record in entry or in review can be reparented.')));
  END IF;
  IF p_parent_entity IS NULL THEN
    UPDATE public.register_records SET parent_entity_id = NULL WHERE id = p_record;
    PERFORM public.log_audit_write('record_set_parent', 'register_record', rec.entity_id::text,
      jsonb_build_object('parent_entity_id', rec.parent_entity_id), jsonb_build_object('parent_entity_id', NULL), btrim(p_reason));
    RETURN jsonb_build_object('id', p_record, 'parent_entity_id', NULL);
  END IF;
  IF p_parent_entity = rec.entity_id THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/parent_entity_id', 'invalid', 'A record cannot be its own parent.')));
  END IF;
  SELECT * INTO par FROM public.register_records WHERE entity_id = p_parent_entity AND is_current;
  IF NOT FOUND OR par.state = 'voided' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/parent_entity_id', 'invalid', 'Not a current record.')));
  END IF;
  IF par.register_key <> rec.register_key OR par.site_id IS DISTINCT FROM rec.site_id THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/parent_entity_id', 'invalid', 'A sub-record has the same register and the same site as its parent.')));
  END IF;
  anc := p_parent_entity;
  WHILE anc IS NOT NULL AND depth < 20 LOOP
    IF anc = rec.entity_id THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/parent_entity_id', 'cycle', 'The parent is already below this record.')));
    END IF;
    SELECT parent_entity_id INTO anc FROM public.register_records WHERE entity_id = anc AND is_current;
    depth := depth + 1;
  END LOOP;
  UPDATE public.register_records SET parent_entity_id = p_parent_entity WHERE id = p_record;
  PERFORM public.log_audit_write('record_set_parent', 'register_record', rec.entity_id::text,
    jsonb_build_object('parent_entity_id', rec.parent_entity_id), jsonb_build_object('parent_entity_id', p_parent_entity), btrim(p_reason));
  RETURN jsonb_build_object('id', p_record, 'parent_entity_id', p_parent_entity);
END $$;

CREATE OR REPLACE FUNCTION public.record_children(p_entity uuid)
RETURNS TABLE (entity_id uuid, record_id uuid, register_key text, code text, state text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
#variable_conflict use_column
BEGIN
  -- grant-gate: a signed-in actor, or a signed job context (via = job with a job_name); nothing else.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'record_children: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
  SELECT r.entity_id, r.id, r.register_key, r.data ->> 'code', r.state FROM public.register_records r
   WHERE r.parent_entity_id = p_entity AND r.is_current AND r.state <> 'voided' AND public.app_region_read(r.is_global, r.region_id)
   ORDER BY r.created_at;
END $$;

CREATE OR REPLACE FUNCTION public.record_ancestors(p_entity uuid)
RETURNS TABLE (entity_id uuid, record_id uuid, register_key text, code text, depth int)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
#variable_conflict use_column
BEGIN
  -- grant-gate: a signed-in actor, or a signed job context (via = job with a job_name); nothing else.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'record_ancestors: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
  WITH RECURSIVE chain AS (
    SELECT r.parent_entity_id AS e, 1 AS d FROM public.register_records r WHERE r.entity_id = p_entity AND r.is_current
    UNION ALL
    SELECT r.parent_entity_id, c.d + 1 FROM chain c JOIN public.register_records r ON r.entity_id = c.e AND r.is_current
     WHERE c.e IS NOT NULL AND c.d < 20
  )
  SELECT r.entity_id, r.id, r.register_key, r.data ->> 'code', c.d FROM chain c
    JOIN public.register_records r ON r.entity_id = c.e AND r.is_current
   WHERE c.e IS NOT NULL AND public.app_region_read(r.is_global, r.region_id) ORDER BY c.d;
END $$;

CREATE OR REPLACE FUNCTION public.record_subtree(p_entity uuid)
RETURNS TABLE (entity_id uuid, record_id uuid, register_key text, code text, depth int)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
#variable_conflict use_column
BEGIN
  -- grant-gate: a signed-in actor, or a signed job context (via = job with a job_name); nothing else.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'record_subtree: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
  WITH RECURSIVE tree AS (
    SELECT r.entity_id AS e, 0 AS d FROM public.register_records r WHERE r.entity_id = p_entity AND r.is_current
    UNION ALL
    SELECT r.entity_id, t.d + 1 FROM tree t JOIN public.register_records r ON r.parent_entity_id = t.e AND r.is_current AND r.state <> 'voided'
     WHERE t.d < 20
  )
  SELECT r.entity_id, r.id, r.register_key, r.data ->> 'code', t.d FROM tree t
    JOIN public.register_records r ON r.entity_id = t.e AND r.is_current
   WHERE t.d > 0 AND public.app_region_read(r.is_global, r.region_id) ORDER BY t.d, r.created_at;
END $$;

-- 3. Dependencies --------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.record_dependencies (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  register_key        text NOT NULL REFERENCES public.register_definitions (register_key) ON DELETE CASCADE ON UPDATE CASCADE,
  site_id             uuid,
  predecessor_entity  uuid NOT NULL,
  successor_entity    uuid NOT NULL,
  predecessor_field   text NOT NULL CHECK (predecessor_field ~ '^[a-z][a-z0-9_]{0,40}$'),
  successor_field     text NOT NULL CHECK (successor_field ~ '^[a-z][a-z0-9_]{0,40}$'),
  lag_days            integer NOT NULL DEFAULT 0 CHECK (lag_days BETWEEN 0 AND 3650),
  created_by          uuid REFERENCES public.users (id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  CHECK (predecessor_entity <> successor_entity),
  UNIQUE (predecessor_entity, successor_entity, predecessor_field, successor_field)
);
CREATE INDEX IF NOT EXISTS record_dependencies_pred ON public.record_dependencies (predecessor_entity);
CREATE INDEX IF NOT EXISTS record_dependencies_succ ON public.record_dependencies (successor_entity);

ALTER TABLE public.record_dependencies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.record_dependencies FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_seed_write ON public.record_dependencies FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());

CREATE OR REPLACE FUNCTION public.record_dependency_save(p_id uuid, p_predecessor uuid, p_successor uuid, p_pred_field text, p_succ_field text, p_lag_days integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE pred public.register_records%ROWTYPE; succ public.register_records%ROWTYPE; cur public.record_dependencies%ROWTYPE;
  before jsonb; after jsonb; did uuid; walk uuid[] := ARRAY[p_successor]; nxt uuid; depth int := 0;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO pred FROM public.register_records WHERE entity_id = p_predecessor AND is_current;
  SELECT * INTO succ FROM public.register_records WHERE entity_id = p_successor AND is_current;
  IF NOT FOUND OR pred.state = 'voided' OR succ.state = 'voided' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/successor', 'invalid', 'Both records must be current records.')));
  END IF;
  IF pred.register_key <> succ.register_key OR pred.site_id IS DISTINCT FROM succ.site_id THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/successor', 'invalid', 'A dependency stays in one register and one site.')));
  END IF;
  IF NOT public.record_may_edit(succ) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such record.')); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = pred.register_key AND f.code = p_pred_field AND f.is_active AND f.field_type = 'date') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/predecessor_field', 'invalid', 'A date field of the register.')));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = succ.register_key AND f.code = p_succ_field AND f.is_active AND f.field_type = 'date') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/successor_field', 'invalid', 'A date field of the register.')));
  END IF;
  IF p_lag_days IS NULL OR p_lag_days NOT BETWEEN 0 AND 3650 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/lag_days', 'invalid', 'Whole days, 0 to 3650.')));
  END IF;
  IF p_predecessor = p_successor THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/successor', 'invalid', 'A record cannot depend on itself.')));
  END IF;
  -- no cycle: walking the successors of the successor must never reach the predecessor
  WHILE array_length(walk, 1) > 0 AND depth < 100 LOOP
    nxt := walk[1]; walk := walk[2:];
    IF nxt = p_predecessor THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/successor', 'cycle', 'The dependency would close a loop.')));
    END IF;
    walk := walk || ARRAY(SELECT d.successor_entity FROM public.record_dependencies d WHERE d.predecessor_entity = nxt AND NOT (d.successor_entity = ANY (walk)));
    depth := depth + 1;
  END LOOP;
  IF p_id IS NOT NULL THEN
    SELECT * INTO cur FROM public.record_dependencies WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such dependency.')); END IF;
    SELECT to_jsonb(cur) INTO before;
    UPDATE public.record_dependencies SET lag_days = p_lag_days WHERE id = p_id;
    SELECT to_jsonb(x) INTO after FROM public.record_dependencies x WHERE x.id = p_id;
    PERFORM public.log_audit_write('record_dependency_update', 'record_dependency', p_id::text, before, after, btrim(p_reason));
    did := p_id;
  ELSE
    INSERT INTO public.record_dependencies (register_key, site_id, predecessor_entity, successor_entity, predecessor_field, successor_field, lag_days, created_by)
    VALUES (pred.register_key, pred.site_id, p_predecessor, p_successor, p_pred_field, p_succ_field, p_lag_days, public.app_actor())
    ON CONFLICT (predecessor_entity, successor_entity, predecessor_field, successor_field) DO NOTHING RETURNING id INTO did;
    IF did IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/successor', 'duplicate', 'This dependency already exists.')));
    END IF;
    SELECT to_jsonb(x) INTO after FROM public.record_dependencies x WHERE x.id = did;
    PERFORM public.log_audit_write('record_dependency_create', 'record_dependency', did::text, NULL, after, btrim(p_reason));
  END IF;
  RETURN jsonb_build_object('id', did);
END $$;

CREATE OR REPLACE FUNCTION public.record_dependency_delete(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.record_dependencies%ROWTYPE;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.record_dependencies WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such dependency.')); END IF;
  DELETE FROM public.record_dependencies WHERE id = p_id;
  PERFORM public.log_audit_write('record_dependency_delete', 'record_dependency', p_id::text, to_jsonb(cur), NULL, btrim(p_reason));
  RETURN jsonb_build_object('id', p_id);
END $$;

-- Auto-shift, called from reg_computed_apply() (patched below): when a predecessor's date field moves, its successors move by the same
-- delta, transitively. Only the top-level save shifts (pg_trigger_depth() = 1); nested saves skip. Entry/in_review rows only; a blocked
-- (approved/voided) successor stops its subtree. The successor's new date is the predecessor's new date + lag_days.
CREATE OR REPLACE FUNCTION public.record_dep_shift(p_op text, p_old public.register_records, p_new public.register_records) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE f text; delta int; moved jsonb := '{}'::jsonb; e uuid; d int; row record; new_date date; succ public.register_records%ROWTYPE;
BEGIN
  IF p_op <> 'UPDATE' OR pg_trigger_depth() <> 1 THEN RETURN; END IF;
  IF public.app_is_seeding() THEN RETURN; END IF;
  FOR f IN SELECT code FROM public.register_fields WHERE register_key = p_new.register_key AND is_active AND field_type = 'date' LOOP
    IF (p_old.data ->> f) IS DISTINCT FROM (p_new.data ->> f)
       AND coalesce(p_old.data ->> f, '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND coalesce(p_new.data ->> f, '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
      delta := (p_new.data ->> f)::date - (p_old.data ->> f)::date;
      IF delta = 0 THEN CONTINUE; END IF;
      moved := moved || jsonb_build_object(f, delta);
    END IF;
  END LOOP;
  IF moved = '{}'::jsonb THEN RETURN; END IF;
  -- transitive walk from the changed record, depth first; moved holds entity -> depth, so each record shifts once
  FOR row IN WITH RECURSIVE walk AS (
      SELECT d.successor_entity AS e, d.successor_field AS sf, (p_new.data ->> d.predecessor_field)::date + d.lag_days AS nd, 1 AS depth
        FROM public.record_dependencies d WHERE d.predecessor_entity = p_new.entity_id AND (d.predecessor_field = ANY (SELECT jsonb_object_keys(moved)))
      UNION ALL
      SELECT d.successor_entity, d.successor_field, w.nd + d.lag_days, w.depth + 1
        FROM walk w JOIN public.record_dependencies d ON d.predecessor_entity = w.e AND d.predecessor_field = w.sf
       WHERE w.depth < 50
    ) SELECT DISTINCT ON (e) e, sf, nd, depth FROM walk ORDER BY e, depth LOOP
    SELECT * INTO succ FROM public.register_records WHERE entity_id = row.e AND is_current;
    IF NOT FOUND OR succ.state NOT IN ('entry', 'in_review') THEN CONTINUE; END IF;
    new_date := row.nd;
    IF (succ.data ->> row.sf) IS DISTINCT FROM new_date::text THEN
      UPDATE public.register_records SET data = jsonb_set(data, ARRAY[row.sf], to_jsonb(new_date::text), true) WHERE id = succ.id;
    END IF;
  END LOOP;
END $$;

-- reg_computed_apply() is patched in place (0954 pattern): the shift runs after the computed fields, before RETURN NEW. The anchor is the
-- function's return, which survives other in-place patches of the same function (e.g. 4244); the migration fails loudly if the anchor is gone.
DO $$
DECLARE def text; marker text; new_def text;
BEGIN
  def := pg_get_functiondef('public.reg_computed_apply()'::regprocedure);
  IF position('record_dep_shift' IN def) = 0 THEN
    marker := E'  RETURN NEW;\nEND';
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'reg_computed_apply() has no return to patch'; END IF;
    new_def := replace(def, marker, E'  PERFORM public.record_dep_shift(TG_OP, OLD, NEW);\n' || marker);
    EXECUTE new_def;
  END IF;
END $$;

-- Critical path, record level: the longest chain by date span (last date minus first date) over the dependencies of a register+site.
-- Returns the chain (entity, code, date) in order and the total span in days.
CREATE OR REPLACE FUNCTION public.record_critical_path(p_register text, p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE best jsonb; span int;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'record_critical_path: a signed-in actor is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  WITH RECURSIVE chains AS (
    SELECT d.predecessor_entity AS first_e, d.predecessor_entity AS last_e, d.predecessor_field AS first_f,
           (SELECT r.data ->> d.predecessor_field FROM public.register_records r WHERE r.entity_id = d.predecessor_entity AND r.is_current) AS first_d,
           d.successor_entity AS cur_e, d.successor_field AS cur_f,
           (SELECT r.data ->> d.successor_field FROM public.register_records r WHERE r.entity_id = d.successor_entity AND r.is_current) AS cur_d,
           ARRAY[d.predecessor_entity, d.successor_entity] AS path,
           jsonb_build_object(d.predecessor_entity::text, (SELECT r.data ->> d.predecessor_field FROM public.register_records r WHERE r.entity_id = d.predecessor_entity AND r.is_current),
                              d.successor_entity::text, (SELECT r.data ->> d.successor_field FROM public.register_records r WHERE r.entity_id = d.successor_entity AND r.is_current)) AS dates,
           1 AS depth
      FROM public.record_dependencies d
     WHERE d.register_key = p_register AND (p_site IS NULL OR d.site_id = p_site)
    UNION ALL
    SELECT c.first_e, c.last_e, c.first_f, c.first_d, d.successor_entity, d.successor_field,
           (SELECT r.data ->> d.successor_field FROM public.register_records r WHERE r.entity_id = d.successor_entity AND r.is_current),
           c.path || d.successor_entity,
           c.dates || jsonb_build_object(d.successor_entity::text, (SELECT r.data ->> d.successor_field FROM public.register_records r WHERE r.entity_id = d.successor_entity AND r.is_current)),
           c.depth + 1
      FROM chains c JOIN public.record_dependencies d ON d.predecessor_entity = c.cur_e AND d.predecessor_field = c.cur_f
     WHERE c.depth < 50 AND NOT (d.successor_entity = ANY (c.path))
  ), scored AS (
    SELECT path, dates, first_d, cur_d, (cur_d::date - first_d::date) AS span_days FROM chains
     WHERE first_d ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND cur_d ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  )
  SELECT jsonb_build_object('path', (SELECT jsonb_agg(jsonb_build_object('entity_id', e, 'code', (SELECT r.data ->> 'code' FROM public.register_records r WHERE r.entity_id = e AND r.is_current), 'date', s.dates ->> e::text) ORDER BY u.o) FROM unnest(s.path) WITH ORDINALITY AS u(e, o)),
         'total_days', s.span_days)
    INTO best FROM scored s ORDER BY s.span_days DESC, array_length(s.path, 1) DESC LIMIT 1;
  IF best IS NULL THEN RETURN jsonb_build_object('path', '[]'::jsonb, 'total_days', 0); END IF;
  RETURN best;
END $$;

-- data reset (0152): dependencies are configuration (KEEP), patched in place and idempotently.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''record_dependencies''' IN def) = 0 THEN
    IF position('''phase_gate_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''phase_gate_rules''', '''phase_gate_rules'', ''record_dependencies''');
  END IF;
  EXECUTE def;
END $$;

ALTER TABLE public.record_dependencies OWNER TO pmis_definer;
REVOKE ALL ON public.record_dependencies FROM PUBLIC;
GRANT SELECT ON public.record_dependencies TO pmis_definer;
GRANT SELECT, UPDATE ON public.register_records TO pmis_definer;
GRANT SELECT ON public.register_links, public.register_definitions, public.register_fields, public.users TO pmis_definer;
DO $$
BEGIN
  ALTER FUNCTION public.register_links_of(text) OWNER TO pmis_definer;
  ALTER FUNCTION public.register_link_type_save(text, text, text, text, text) OWNER TO pmis_definer;
  ALTER FUNCTION public.record_related_typed(text, uuid) OWNER TO pmis_definer;
  ALTER FUNCTION public.record_may_edit(public.register_records) OWNER TO pmis_definer;
  ALTER FUNCTION public.record_set_parent(uuid, uuid, text) OWNER TO pmis_definer;
  ALTER FUNCTION public.record_children(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION public.record_ancestors(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION public.record_subtree(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION public.record_dependency_save(uuid, uuid, uuid, text, text, integer, text) OWNER TO pmis_definer;
  ALTER FUNCTION public.record_dependency_delete(uuid, text) OWNER TO pmis_definer;
  ALTER FUNCTION public.record_dep_shift(text, public.register_records, public.register_records) OWNER TO pmis_definer;
  ALTER FUNCTION public.record_critical_path(text, uuid) OWNER TO pmis_definer;
  ALTER FUNCTION public.reg_computed_apply() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.register_links_of(text), public.register_link_type_save(text, text, text, text, text),
    public.record_related_typed(text, uuid), public.record_may_edit(public.register_records), public.record_set_parent(uuid, uuid, text),
    public.record_children(uuid), public.record_ancestors(uuid), public.record_subtree(uuid),
    public.record_dependency_save(uuid, uuid, uuid, text, text, integer, text), public.record_dependency_delete(uuid, text),
    public.record_dep_shift(text, public.register_records, public.register_records), public.record_critical_path(text, uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.register_links_of(text), public.register_link_type_save(text, text, text, text, text),
    public.record_related_typed(text, uuid), public.record_may_edit(public.register_records), public.record_set_parent(uuid, uuid, text),
    public.record_children(uuid), public.record_ancestors(uuid), public.record_subtree(uuid),
    public.record_dependency_save(uuid, uuid, uuid, text, text, integer, text), public.record_dependency_delete(uuid, text),
    public.record_dep_shift(text, public.register_records, public.register_records), public.record_critical_path(text, uuid) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.register_links_of(text), public.record_related_typed(text, uuid),
      public.record_children(uuid), public.record_ancestors(uuid), public.record_subtree(uuid), public.record_critical_path(text, uuid) TO pmis_app;
  END IF;
END $$;
