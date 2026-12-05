-- 4333 message_related: a message thread may be about one record
-- =====================================================================================================================
-- A thread may carry one optional related record: a site, a task or a register record. The starter must be able to see
-- it (the module view right and the region, the same check the Linked records panel of 0650 uses), and a participant
-- who may not see the record is not told which one it is. No new grant, role or permission key.

ALTER TABLE public.message_threads
  ADD COLUMN related_kind text,
  ADD COLUMN related_id uuid,
  ADD CONSTRAINT message_threads_related_pair_ck CHECK ((related_kind IS NULL) = (related_id IS NULL)),
  ADD CONSTRAINT message_threads_related_kind_ck CHECK (related_kind IN ('site', 'task', 'record'));

-- May the signed-in actor see this record? The module view and the region, as in the Linked records panel (0650).
CREATE OR REPLACE FUNCTION public.msg_can_see_related(p_kind text, p_id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r int; g boolean; m text; regs int[];
BEGIN
  IF p_kind IS NULL OR p_id IS NULL THEN RETURN true; END IF;
  IF p_kind = 'site' THEN
    SELECT s.region_id, false INTO r, g FROM public.sites s WHERE s.id = p_id; m := 'sites';
  ELSIF p_kind = 'task' THEN
    SELECT t.region_id, false INTO r, g FROM public.task_instances t WHERE t.id = p_id; m := 'sites';
  ELSIF p_kind = 'record' THEN
    SELECT x.region_id, x.is_global, d.module_key INTO r, g, m
    FROM public.register_records x JOIN public.register_definitions d ON d.register_key = x.register_key
    WHERE x.entity_id = p_id AND x.is_current;
  ELSE
    RETURN false;
  END IF;
  IF NOT FOUND THEN RETURN false; END IF;
  regs := public.wf_actor_regions(m, 'view');
  RETURN public.app_region_read(g, r) AND (regs IS NULL OR r IS NULL OR r = ANY(regs));
END $$;

-- msg_start gains the optional related record; the old three-argument shape is dropped so the defaults cannot be misread.
DROP FUNCTION public.msg_start(uuid, text, text);
CREATE OR REPLACE FUNCTION public.msg_start(p_to uuid, p_subject text, p_body text, p_related_kind text DEFAULT NULL, p_related_id uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); tid uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.msg_can_start(a, p_to) THEN
    RAISE EXCEPTION 'you can message your direct manager and the people who report to you' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (p_related_kind IS NULL) <> (p_related_id IS NULL) THEN
    RAISE EXCEPTION 'related_kind and related_id come together' USING ERRCODE = 'raise_exception';
  END IF;
  IF p_related_kind IS NOT NULL AND NOT public.msg_can_see_related(p_related_kind, p_related_id) THEN
    RAISE EXCEPTION 'no such record, or you cannot see it' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.message_threads (subject, created_by, related_kind, related_id) VALUES (btrim(p_subject), a, p_related_kind, p_related_id) RETURNING id INTO tid;
  INSERT INTO public.message_participants (thread_id, user_id, last_read_at) VALUES (tid, a, now()), (tid, p_to, NULL);
  INSERT INTO public.messages (thread_id, author_id, body, is_original) VALUES (tid, a, p_body, true);
  RETURN tid;
END $$;

DO $$
BEGIN
  ALTER FUNCTION public.msg_can_see_related(text, uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.msg_can_see_related(text, uuid) FROM PUBLIC;
  ALTER FUNCTION public.msg_start(uuid, text, text, text, uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.msg_start(uuid, text, text, text, uuid) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.msg_can_see_related(text, uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.msg_start(uuid, text, text, text, uuid) TO pmis_app;
  END IF;
END $$;
