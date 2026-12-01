-- 1900_link_merge_follow_readers (LH-3, R3-18, owner yes 2026-11-30): the read-time merge follow of migration 1001 in the two other readers. Read only and additive:
-- no table, no write, no grant of a role changes; stored and versioned link values are never rewritten; the rows each reader returns for a live target are unchanged.
--  * record_related(): in a "to" group (what this record points to), a target that is not listed is followed through register_link_survivor() (1001): the live
--    survivor is listed with state 'merged' and merged_from_entity_id; when nothing resolves, one generic group {direction 'to', register_key, field, items [],
--    no_access true} says a linked record is not available, the same for a missing, deleted, unreadable, cyclic or over-long chain. "from" groups only ever list
--    records the caller can read, so the void warning of the web (which counts them) shows no hidden count.
--  * site_relations_map(): each edge gains `merged` (rows whose link resolves to a live survivor through the same function, run only for rows whose target is not
--    listed) and `broken` no longer counts them. resolved stays the live, readable targets.
-- Both are patched in place and idempotent.
DO $$
DECLARE def text;
  m1 text := E'      IF jsonb_array_length(items) > 0 THEN\n        out := out || jsonb_build_array(jsonb_build_object(''direction'', ''to'',';
  r1 text := E'      IF jsonb_array_length(items) = 0 THEN\n'
    || E'        SELECT coalesce(jsonb_agg(public.related_item(s) || jsonb_build_object(''state'', ''merged'', ''merged_from_entity_id'', src.data ->> l.field)), ''[]''::jsonb) INTO items\n'
    || E'          FROM public.register_link_survivor(l.to_register, src.data ->> l.field) s;\n'
    || E'        IF jsonb_array_length(items) = 0 THEN\n'
    || E'          out := out || jsonb_build_array(jsonb_build_object(''direction'', ''to'', ''register_key'', l.to_register, ''field'', l.field, ''items'', ''[]''::jsonb, ''no_access'', true));\n'
    || E'        END IF;\n      END IF;\n' || m1;
BEGIN
  def := pg_get_functiondef('public.record_related(text,uuid)'::regprocedure);
  IF position('register_link_survivor' IN def) = 0 THEN
    IF position(m1 IN def) = 0 THEN RAISE EXCEPTION 'record_related() has no to-group to patch'; END IF;
    def := replace(def, m1, r1);
    IF position(E'jsonb_array_length(items) > 0 THEN\n        out := out || jsonb_build_array(jsonb_build_object(''direction'', ''to'',' IN def) = 0 THEN RAISE EXCEPTION 'record_related() patch failed'; END IF;
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE def text;
  m2 text := '''resolved'', res, ''broken'', rws - res))';
  r2 text := '''resolved'', res, ''merged'', mrg, ''broken'', rws - res - mrg))';
  m3 text := E'      INTO rws, res\n';
  r3 text := E'           ,count(*) FILTER (WHERE coalesce(r.data ->> p.field_code, '''') <> '''' AND NOT EXISTS (\n'
    || E'             SELECT 1 FROM public.register_records y\n'
    || E'              WHERE y.register_key = p.target_register AND y.entity_id::text = r.data ->> p.field_code AND y.is_current AND y.state <> ''voided''\n'
    || E'                AND public.app_region_read(y.is_global, y.region_id) AND (tregs IS NULL OR y.is_global OR y.region_id = ANY (tregs)))\n'
    || E'             AND EXISTS (SELECT 1 FROM public.register_link_survivor(p.target_register, r.data ->> p.field_code)))\n'
    || E'      INTO rws, res, mrg\n';
BEGIN
  def := pg_get_functiondef('public.site_relations_map(uuid)'::regprocedure);
  IF position('register_link_survivor' IN def) = 0 THEN
    IF position(m2 IN def) = 0 OR position(m3 IN def) = 0 THEN RAISE EXCEPTION 'site_relations_map() has no edge count to patch'; END IF;
    def := replace(def, m3, r3);
    def := replace(def, m2, r2);
    def := replace(def, 'regs int[]; tregs int[]; n integer;', 'regs int[]; tregs int[]; mrg integer; n integer;');
    EXECUTE def;
  END IF;
END $$;
