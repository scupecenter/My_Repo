-- 2895_msg_task_proposals (MSG-1 GAP-3): propose a task from a message.
-- Mirror: apps/api/prisma/migrations/2895_msg_task_proposals/migration.sql (kept byte-identical).
--
-- Additive. Any member of a thread proposes a task from one of its messages; the proposal is listed in the thread; the
-- proposer withdraws it while it is pending; a member links it to an EXISTING task they can see, exactly the
-- meeting_decision_link_task pattern of 2120: the system has no ad-hoc task creation (task instances are spawned by the
-- site flow), so a proposal never creates a task. Whether such a creation path is wanted is a future owner decision.
-- No permission key, role or grant: every door checks thread membership, linking names an existing task.

CREATE TABLE public.message_task_proposals (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id   uuid NOT NULL REFERENCES public.message_threads(id) ON UPDATE CASCADE ON DELETE CASCADE,
  message_id  uuid NOT NULL REFERENCES public.messages(id) ON UPDATE CASCADE ON DELETE CASCADE,
  proposed_by uuid NOT NULL REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  title       text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'linked', 'withdrawn')),
  task_id     uuid REFERENCES public.task_instances(id) ON UPDATE CASCADE ON DELETE SET NULL,
  linked_by   uuid REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  linked_at   timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX message_task_proposals_thread ON public.message_task_proposals (thread_id, created_at DESC);
CREATE INDEX message_task_proposals_task ON public.message_task_proposals (task_id) WHERE task_id IS NOT NULL;

ALTER TABLE public.message_task_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_task_proposals FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.message_task_proposals FOR SELECT USING (public.app_is_seeding() OR public.msg_is_participant(thread_id));
CREATE POLICY rls_seed_write ON public.message_task_proposals FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());

CREATE OR REPLACE FUNCTION public.msg_task_proposal_json(r public.message_task_proposals) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', r.id, 'thread_id', r.thread_id, 'message_id', r.message_id, 'title', r.title,
    'status', r.status, 'task_id', r.task_id, 'proposed_by', r.proposed_by, 'linked_by', r.linked_by,
    'linked_at', r.linked_at, 'created_at', r.created_at)
$$;

-- Propose a task from a message of a thread the caller is in. The title defaults to the start of the message text.
CREATE OR REPLACE FUNCTION public.msg_task_propose(p_message uuid, p_title text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); m public.messages%ROWTYPE; r public.message_task_proposals%ROWTYPE; t text := btrim(coalesce(p_title, ''));
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO m FROM public.messages WHERE id = p_message;
  IF m.id IS NULL OR m.deleted_at IS NOT NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Unknown message.')); END IF;
  IF NOT public.msg_is_participant(m.thread_id) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a member of the thread proposes a task.'));
  END IF;
  IF t = '' THEN t := left(btrim(m.body), 200); END IF;
  IF char_length(t) NOT BETWEEN 1 AND 200 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A proposal needs a title of 1 to 200 characters.')); END IF;
  INSERT INTO public.message_task_proposals (thread_id, message_id, proposed_by, title) VALUES (m.thread_id, m.id, a, t) RETURNING * INTO r;
  PERFORM public.log_audit_write('message_task_propose', 'message_thread', m.thread_id::text, NULL,
    jsonb_build_object('proposal_id', r.id, 'message_id', m.id), NULL);
  RETURN public.msg_task_proposal_json(r);
END $$;

-- The proposals of a thread, newest first, members only.
CREATE OR REPLACE FUNCTION public.msg_task_proposal_list(p_thread uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.msg_is_participant(p_thread) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a member of the thread lists its proposals.'));
  END IF;
  RETURN coalesce((SELECT jsonb_agg(public.msg_task_proposal_json(r) ORDER BY r.created_at DESC)
                   FROM public.message_task_proposals r WHERE r.thread_id = p_thread), '[]'::jsonb);
END $$;

-- The proposer withdraws a pending proposal.
CREATE OR REPLACE FUNCTION public.msg_task_proposal_withdraw(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r public.message_task_proposals%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.message_task_proposals WHERE id = p_id;
  IF r.id IS NULL OR NOT public.msg_is_participant(r.thread_id) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Unknown proposal.')); END IF;
  IF r.proposed_by <> a THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the proposer withdraws.')); END IF;
  IF r.status <> 'pending' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Only a pending proposal can be withdrawn.')); END IF;
  UPDATE public.message_task_proposals SET status = 'withdrawn', updated_at = now() WHERE id = r.id;
  PERFORM public.log_audit_write('message_task_proposal_withdraw', 'message_thread', r.thread_id::text, NULL, jsonb_build_object('proposal_id', r.id), NULL);
END $$;

-- Link a pending proposal to an EXISTING task (the meeting_decision_link_task pattern of 2120): the caller is a member
-- of the thread and the task must exist. A thread has no site, so any existing task may be named, as a site-less meeting.
CREATE OR REPLACE FUNCTION public.msg_task_proposal_link_task(p_id uuid, p_task uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r public.message_task_proposals%ROWTYPE; ts uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.message_task_proposals WHERE id = p_id;
  IF r.id IS NULL OR NOT public.msg_is_participant(r.thread_id) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Unknown proposal.')); END IF;
  IF r.status <> 'pending' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Only a pending proposal can be linked.')); END IF;
  SELECT ti.site_id INTO ts FROM public.task_instances ti WHERE ti.id = p_task;
  IF ts IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Unknown task.')); END IF;
  UPDATE public.message_task_proposals SET status = 'linked', task_id = p_task, linked_by = a, linked_at = now(), updated_at = now() WHERE id = r.id;
  PERFORM public.log_audit_write('message_task_proposal_link_task', 'message_thread', r.thread_id::text, NULL,
    jsonb_build_object('proposal_id', r.id, 'task_id', p_task), NULL);
END $$;

-- The source of a task: proposals that name it, for the members of the source thread (the task view can show "from a message").
CREATE OR REPLACE FUNCTION public.msg_task_proposal_for_task(p_task uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(public.msg_task_proposal_json(r) ORDER BY r.created_at DESC)
                   FROM public.message_task_proposals r
                   WHERE r.task_id = p_task AND r.status = 'linked' AND public.msg_is_participant(r.thread_id)), '[]'::jsonb);
END $$;

GRANT EXECUTE ON FUNCTION public.msg_task_propose(uuid, text) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.msg_task_proposal_list(uuid) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.msg_task_proposal_withdraw(uuid) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.msg_task_proposal_link_task(uuid, uuid) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.msg_task_proposal_for_task(uuid) TO pmis_app;

-- Data reset coverage (0152): the proposals are conversation records, KEEP like the messages they come from. data_reset_plan() is patched in place, once, and raises when the anchor is gone.
DO $$
DECLARE def text; anchor text := '''ui_assets'''; hits int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''message_task_proposals''' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'data_reset_plan: expected one ui_assets row to patch, found %', hits; END IF;
    def := replace(def, anchor, anchor || ', ''message_task_proposals''');
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.message_task_proposals TO pmis_reset_owner;
