-- 1001_link_merge_follow (LH-3, R3-18): read-time resolution of a link to a merged duplicate. Read only and additive: one helper function, one patch of
-- site_linked_records(); no table, no write, no grant of a role changes. Stored and versioned link values are never rewritten.
-- register_link_survivor(register, entity id text): follows triage_duplicate_of from a voided duplicate to the live record it was merged into. Every hop (the
-- duplicate, any middle record and the survivor) must be a record the caller can read (register view, region rule, SECURITY INVOKER so row-level security
-- applies); at most 5 hops, a cycle, a missing, deleted or unreadable record, or a chain that is not a merge returns no row, so the caller shows one generic
-- "no access" entry that cannot be told apart from a missing target. The hop cap is a technical guard; a longer chain also shows the generic entry.
-- site_linked_records(): a link whose target is not listed now yields: the survivor (state 'merged', merged_from_entity_id set) when the chain resolves, else
-- a generic entry {field, state 'no_access'} with no target, id or label. Which rows are returned does not change. Patched in place, idempotent.
CREATE OR REPLACE FUNCTION register_link_survivor(p_register text, p_entity text) RETURNS SETOF public.register_records
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE cur public.register_records; seen text[] := ARRAY[]::text[]; hop int := 0; regs int[];
BEGIN
  LOOP
    EXIT WHEN hop > 5 OR p_entity = ANY (seen);
    seen := seen || p_entity;
    regs := public.wf_actor_regions(p_register, 'view');
    SELECT * INTO cur FROM public.register_records y
     WHERE y.register_key = p_register AND y.entity_id::text = p_entity AND y.is_current
       AND public.app_region_read(y.is_global, y.region_id) AND (regs IS NULL OR y.is_global OR y.region_id = ANY (regs))
     ORDER BY y.version_no DESC LIMIT 1;
    IF NOT FOUND THEN RETURN; END IF;
    IF cur.state <> 'voided' THEN
      IF hop > 0 THEN RETURN NEXT cur; END IF;
      RETURN;
    END IF;
    IF cur.triage_duplicate_of IS NULL THEN RETURN; END IF;
    p_entity := cur.triage_duplicate_of::text; hop := hop + 1;
  END LOOP;
  RETURN;
END $$;

DO $$
DECLARE def text;
  marker text := E'        IF FOUND THEN\n          SELECT array_agg(e) INTO lf';
  repl text := E'        IF NOT FOUND THEN\n          SELECT * INTO t FROM public.register_link_survivor(def ->> ''target_register'', x.data ->> (l ->> ''field'')) s LIMIT 1;\n'
    || E'          IF FOUND THEN merged_from := (x.data ->> (l ->> ''field''))::uuid;\n'
    || E'          ELSE links := links || jsonb_build_array(jsonb_build_object(''field'', l ->> ''field'', ''state'', ''no_access'')); CONTINUE; END IF;\n'
    || E'        END IF;\n        IF FOUND THEN\n          SELECT array_agg(e) INTO lf';
BEGIN
  def := pg_get_functiondef('public.site_linked_records(uuid)'::regprocedure);
  IF position('register_link_survivor' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'site_linked_records() has no link lookup to patch'; END IF;
    def := replace(def, marker, repl);
    def := replace(def, 'tregs := public.wf_actor_regions(def ->> ''target_register'', ''view'');', 'merged_from := NULL; tregs := public.wf_actor_regions(def ->> ''target_register'', ''view'');');
    def := replace(def, 'out jsonb := ''[]''::jsonb;', 'out jsonb := ''[]''::jsonb; merged_from uuid;');
    def := replace(def, '''state'', t.state, ', '''state'', CASE WHEN merged_from IS NULL THEN t.state ELSE ''merged'' END, ''merged_from_entity_id'', merged_from, ');
    EXECUTE def;
  END IF;
END $$;

DO $$
BEGIN
  REVOKE ALL ON FUNCTION register_link_survivor(text, text) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION register_link_survivor(text, text) TO pmis_app;
  END IF;
END $$;
