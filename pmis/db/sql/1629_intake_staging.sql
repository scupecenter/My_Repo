-- 0932 (data intake DI-3, contract 0.15.1629): the staging table and the review queue of the data intake. Depends on 0930 (entity_aliases, alias_norm) and 0931 (data_match).
--
-- A name a file wrote for a site, a contractor or a person is staged (intake_stage): the match engine scores it, and the row waits in the queue. Nothing is linked
-- by staging. A row the engine calls a match is pre-selected; a review or no match is not. There is no automatic acceptance: a reviewer accepts the rows
-- (intake_decide), one click for all pre-selected rows or row by row with another record chosen. Accepting writes only an entity alias (through
-- imp_entity_alias_save, 0930: same right, reason and audit) and the decision on the staged row. It never writes a field of a record. A row whose name already
-- means another record is not changed: it is marked conflict and left for a person. Hide, never delete: a decided row stays, with who decided and when.
-- Reviewers are the holders of templates edit for all regions, the same right as the aliases. No permission is added or widened.

CREATE TABLE intake_staged (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch         TEXT NOT NULL CHECK (char_length(batch) BETWEEN 1 AND 80),
  kind          TEXT NOT NULL CHECK (kind IN ('site', 'contractor', 'user')),
  value         TEXT NOT NULL CHECK (char_length(btrim(value)) BETWEEN 1 AND 200),
  value_norm    TEXT NOT NULL,
  source        TEXT CHECK (char_length(source) <= 200),
  decision      TEXT NOT NULL CHECK (decision IN ('match', 'review', 'none')),
  top_score     INTEGER,
  candidates    JSONB NOT NULL DEFAULT '[]'::jsonb,
  preselected   BOOLEAN NOT NULL DEFAULT false,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'conflict')),
  target_id     UUID,
  decided_by    UUID,
  decided_at    TIMESTAMPTZ(6),
  decision_note TEXT,
  created_by    UUID,
  created_at    TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX intake_staged_pending_uq ON intake_staged (kind, value_norm) WHERE status = 'pending';
CREATE INDEX intake_staged_queue_idx ON intake_staged (status, kind, created_at);
CREATE INDEX intake_staged_batch_idx ON intake_staged (batch);
COMMENT ON TABLE intake_staged IS 'DI-3: a name from a file waiting for a reviewer, with the engine candidates. Written only by intake_stage and intake_decide. Decided rows stay.';

-- Stages up to 500 names of one kind: [{value, source?}] or plain strings. A name that already means a record (its code, or an active alias) is not staged;
-- a name already waiting is not staged twice. Returns the counts.
CREATE OR REPLACE FUNCTION intake_stage(p_kind text, p_values jsonb, p_batch text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); errs jsonb := '[]'::jsonb; b text := left(coalesce(nullif(btrim(p_batch), ''), 'batch ' || to_char(now(), 'YYYY-MM-DD HH24:MI')), 80);
  e jsonb; v text; src text; nv text; m jsonb; top jsonb; staged int := 0; known int := 0; dup int := 0; skipped int := 0; sel boolean;
BEGIN
  IF actor IS NULL OR NOT public.app_can('templates', 'edit') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The data intake queue needs templates edit for all regions (System Admin or a delegate).'));
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('site', 'contractor', 'user') THEN errs := errs || public.reg_err_item('/kind', 'invalid', 'kind is site, contractor or user.'); END IF;
  IF p_values IS NULL OR jsonb_typeof(p_values) <> 'array' OR jsonb_array_length(p_values) NOT BETWEEN 1 AND 500 THEN
    errs := errs || public.reg_err_item('/values', 'invalid', 'A list of 1 to 500 names.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  FOR e IN SELECT x FROM jsonb_array_elements(p_values) AS x LOOP
    v := btrim(CASE WHEN jsonb_typeof(e) = 'string' THEN e #>> '{}' ELSE e ->> 'value' END);
    src := CASE WHEN jsonb_typeof(e) = 'object' THEN left(e ->> 'source', 200) END;
    nv := public.alias_norm(v);
    IF v IS NULL OR nv = '' OR char_length(v) > 200 THEN skipped := skipped + 1; CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM public.intake_staged s WHERE s.kind = p_kind AND s.value_norm = nv AND s.status = 'pending') THEN dup := dup + 1; CONTINUE; END IF;
    m := public.data_match(p_kind, v, 5);
    top := m -> 'candidates' -> 0;
    IF m ->> 'decision' = 'match' AND top ->> 'reason' IN ('code', 'alias') THEN known := known + 1; CONTINUE; END IF;
    sel := m ->> 'decision' = 'match';
    INSERT INTO public.intake_staged (batch, kind, value, value_norm, source, decision, top_score, candidates, preselected, created_by)
    VALUES (b, p_kind, left(v, 200), nv, src, m ->> 'decision', (top ->> 'score')::int, m -> 'candidates', sel, actor);
    staged := staged + 1;
  END LOOP;
  PERFORM public.log_audit_write('intake.stage', 'intake_batch', b, NULL,
    jsonb_build_object('kind', p_kind, 'staged', staged, 'already_known', known, 'already_waiting', dup, 'skipped', skipped), 'stage names for review');
  RETURN jsonb_build_object('batch', b, 'staged', staged, 'already_known', known, 'already_waiting', dup, 'skipped', skipped);
END $$;

-- The queue: rows of one status (pending by default), best match first, with the counts of every status.
CREATE OR REPLACE FUNCTION intake_queue(p_status text DEFAULT 'pending', p_kind text DEFAULT NULL, p_batch text DEFAULT NULL, p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lim int := least(greatest(coalesce(p_limit, 100), 1), 500); items jsonb; counts jsonb;
BEGIN
  IF public.app_actor() IS NULL OR NOT public.app_can('templates', 'edit') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The data intake queue needs templates edit for all regions (System Admin or a delegate).'));
  END IF;
  IF p_status IS NOT NULL AND p_status NOT IN ('pending', 'accepted', 'rejected', 'conflict') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'status is pending, accepted, rejected or conflict.'))));
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.preselected DESC, q.top_score DESC NULLS LAST, q.created_at, q.id), '[]'::jsonb) INTO items FROM (
    SELECT s.id, s.batch, s.kind, s.value, s.source, s.decision, s.top_score, s.candidates, s.preselected, s.status, s.target_id, s.decided_at, s.decision_note, s.created_at
    FROM public.intake_staged s
    WHERE (p_status IS NULL OR s.status = p_status) AND (p_kind IS NULL OR s.kind = p_kind) AND (p_batch IS NULL OR s.batch = p_batch)
    ORDER BY s.preselected DESC, s.top_score DESC NULLS LAST, s.created_at, s.id LIMIT lim) q;
  SELECT coalesce(jsonb_object_agg(c.status, c.n), '{}'::jsonb) INTO counts FROM (SELECT status, count(*) AS n FROM public.intake_staged GROUP BY status) c;
  RETURN jsonb_build_object('items', items, 'counts', counts, 'thresholds', public.imports_match_cfg());
END $$;

-- Decides rows. action accept: the chosen record (p_target: the code of a site, the name of a contractor, the email or employee id of a person; only with one row)
-- or else the top candidate. p_ids NULL means every pending pre-selected row (of p_batch when given): the one click. action reject: the row is closed, no alias.
-- Returns what happened per row. A reason is required.
CREATE OR REPLACE FUNCTION intake_decide(p_action text, p_ids uuid[], p_reason text, p_target text DEFAULT NULL, p_batch text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); errs jsonb := '[]'::jsonb; r public.intake_staged%ROWTYPE; ids uuid[]; tcode text; tid uuid; tlabel text; n int;
  cur uuid; accepted int := 0; rejected int := 0; conflicts int := 0; failed jsonb := '[]'::jsonb;
BEGIN
  IF actor IS NULL OR NOT public.app_can('templates', 'edit') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The data intake queue needs templates edit for all regions (System Admin or a delegate).'));
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('accept', 'reject') THEN errs := errs || public.reg_err_item('/action', 'invalid', 'action is accept or reject.'); END IF;
  IF coalesce(char_length(btrim(p_reason)), 0) < 3 THEN errs := errs || public.reg_err_item('/reason', 'required', 'A reason is required.'); END IF;
  IF p_ids IS NOT NULL AND cardinality(p_ids) NOT BETWEEN 1 AND 500 THEN errs := errs || public.reg_err_item('/ids', 'invalid', '1 to 500 rows.'); END IF;
  IF p_ids IS NULL AND p_action = 'reject' THEN errs := errs || public.reg_err_item('/ids', 'required', 'Name the rows to reject.'); END IF;
  IF p_target IS NOT NULL AND btrim(p_target) <> '' AND (p_ids IS NULL OR cardinality(p_ids) <> 1 OR p_action <> 'accept') THEN
    errs := errs || public.reg_err_item('/target', 'invalid', 'Another record can be chosen for one row only.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  IF p_ids IS NULL THEN
    SELECT coalesce(array_agg(s.id ORDER BY s.created_at, s.id), '{}') INTO ids FROM public.intake_staged s
     WHERE s.status = 'pending' AND s.preselected AND (p_batch IS NULL OR s.batch = p_batch);
  ELSE ids := p_ids; END IF;
  FOR r IN SELECT * FROM public.intake_staged s WHERE s.id = ANY (ids) AND s.status = 'pending' ORDER BY s.created_at, s.id FOR UPDATE LOOP
    IF p_action = 'reject' THEN
      UPDATE public.intake_staged SET status = 'rejected', decided_by = actor, decided_at = now(), decision_note = left(btrim(p_reason), 500) WHERE id = r.id;
      PERFORM public.log_audit_write('intake.reject', 'intake_staged', r.id::text, to_jsonb(r), NULL, btrim(p_reason));
      rejected := rejected + 1; CONTINUE;
    END IF;
    tcode := coalesce(nullif(btrim(p_target), ''), r.candidates -> 0 ->> 'code');
    SELECT count(*), min(t.id::text)::uuid, min(t.name) INTO n, tid, tlabel FROM public.entity_alias_target(r.kind, tcode) t;
    IF tcode IS NULL OR n <> 1 THEN
      failed := failed || jsonb_build_object('id', r.id, 'value', r.value, 'reason', CASE WHEN tcode IS NULL THEN 'no_candidate' WHEN n = 0 THEN 'target_not_found' ELSE 'target_ambiguous' END);
      CONTINUE;
    END IF;
    SELECT a.target_id INTO cur FROM public.entity_aliases a WHERE a.kind = r.kind AND a.alias = r.value_norm AND a.is_active;
    IF cur IS NOT NULL AND cur <> tid THEN
      UPDATE public.intake_staged SET status = 'conflict', decided_by = actor, decided_at = now(), decision_note = 'The name already means another record.' WHERE id = r.id;
      conflicts := conflicts + 1; CONTINUE;
    END IF;
    PERFORM public.imp_entity_alias_save(r.kind, r.value, r.value, tcode, true, 'from the review queue', btrim(p_reason));
    UPDATE public.intake_staged SET status = 'accepted', target_id = tid, decided_by = actor, decided_at = now(), decision_note = left(btrim(p_reason), 500) WHERE id = r.id;
    PERFORM public.log_audit_write('intake.accept', 'intake_staged', r.id::text, to_jsonb(r), jsonb_build_object('target_id', tid, 'label', tlabel), btrim(p_reason));
    accepted := accepted + 1;
  END LOOP;
  RETURN jsonb_build_object('accepted', accepted, 'rejected', rejected, 'conflicts', conflicts, 'failed', failed);
END $$;

-- Row security and rights: everyone with the module reads through the definer functions only; the table is written only by them.
ALTER TABLE intake_staged ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_definer ON intake_staged FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON intake_staged TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['intake_stage(text,jsonb,text)', 'intake_queue(text,text,text,integer)', 'intake_decide(text,uuid[],text,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON intake_staged FROM pmis_app;
    GRANT EXECUTE ON FUNCTION intake_stage(text,jsonb,text), intake_queue(text,text,text,integer), intake_decide(text,uuid[],text,text,text) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): the queue and its decisions are kept with the aliases (KEEP). A row whose candidate a reset removed fails as target_not_found when
-- decided, never silently. data_reset_plan() is patched in place, once, and raises when the anchor is gone.
DO $$
DECLARE def text; anchor text := '''ui_assets'''; hits int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''intake_staged''' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'data_reset_plan: expected one ui_assets row to patch, found %', hits; END IF;
    def := replace(def, anchor, anchor || ', ''intake_staged''');
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.intake_staged TO pmis_reset_owner;
