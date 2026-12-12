-- 8076_recurrence_carry_over (contract 0.15.9877): the "carried to" read of a meeting - which later meetings the open
--   actions of this meeting were carried to. Stacked on 6021_recurrence_carry_over: on a fresh database 6021 adds the
--   carried_from child column (text, "<entity id of the previous meeting>#<row number>") and the carry itself, so this
--   migration only adds the read function, in 6021's tag format. No function of 6021 is redefined here (function-rebuild rule).
-- Mirror: db/sql/8076_recurrence_carry_over.sql (kept byte-identical to prisma/migrations/8076_recurrence_carry_over/migration.sql).

-- Read only, runs as the caller (row security shows only the meetings the caller may read). The "carried to" state is
-- derived (an approved meeting is not edited): a later action whose carried_from is "<this meeting's entity id>#<row>".
CREATE OR REPLACE FUNCTION meeting_carried_to(p_record uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(j.o ORDER BY j.d NULLS LAST, j.rn), '[]'::jsonb)
    FROM (SELECT jsonb_build_object('row', s.rn, 'record_id', x.id, 'title', x.data ->> 'title', 'meeting_date', x.data ->> 'meeting_date') AS o,
                 x.data ->> 'meeting_date' AS d, s.rn
            FROM public.register_records r
            CROSS JOIN LATERAL jsonb_array_elements(coalesce(r.data -> 'action_items_list', '[]'::jsonb)) WITH ORDINALITY AS s(it, rn)
            JOIN public.register_records x ON x.register_key = 'meetings' AND x.is_current AND x.state <> 'voided' AND x.entity_id <> r.entity_id
            CROSS JOIN LATERAL jsonb_array_elements(coalesce(x.data -> 'action_items_list', '[]'::jsonb)) y
           WHERE r.id = p_record AND r.register_key = 'meetings' AND jsonb_typeof(s.it) = 'object'
             AND y ->> 'carried_from' = r.entity_id::text || '#' || s.rn) j
$$;

DO $$
BEGIN
  ALTER FUNCTION meeting_carried_to(uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION meeting_carried_to(uuid) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION meeting_carried_to(uuid) TO pmis_app;
  END IF;
END $$;
