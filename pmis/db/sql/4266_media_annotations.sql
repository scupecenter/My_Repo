-- 4266_media_annotations (FT-13, contract 0.15.4266): image/PDF proofing — pinned annotations become actionable tasks.
-- Mirror: db/sql/4266_media_annotations.sql (kept identical).
--
-- WHY. QC/snag review is core construction: a reviewer must pin "crack here" on a site photo or an as-built PDF and have it become a
-- tracked item. Today the only annotation draws on a photo BEFORE upload (AnnotatePhoto.tsx, baked into a new -annotated.png file) and
-- MediaViewer has no annotation at all, so the feedback is disconnected from the approval.
--
-- WHAT THIS ADDS (and nothing else):
--   1. media_annotations: one row per pin on a stored media item (document_file or snag_photo, PDF page number, x/y as fractions of
--      the image, feedback text, status, the linked task + checklist item, the approval round). annotation_rounds: one row per
--      approve / request changes / reject decision on a pin, with the reviewer and a note.
--   2. media_annotation_add / media_annotation_decide / media_annotation_resolve / media_annotation_link_task: the only write doors,
--      definer-owned like the rest of the engine. Adding needs the Library view (checked by the API) and the media's region in the
--      caller's Sites read scope; a pin on a task creates a checklist item through the existing task_checklist_add, so the task's own
--      rights apply. Approve closes the pin as approved; request changes or reject keeps it open and opens the next round.
--   3. Video annotation is FT-44 (SKIP): pins are for images and PDFs only; a video answers 422.
-- Additive. SAFE TO REPEAT.

CREATE TABLE IF NOT EXISTS public.media_annotations (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  media_kind         text NOT NULL CHECK (media_kind IN ('document_file', 'snag_photo')),
  media_id           uuid NOT NULL,
  page_no            integer NOT NULL DEFAULT 1 CHECK (page_no >= 1),
  x                  numeric(5, 4) NOT NULL CHECK (x >= 0 AND x <= 1),
  y                  numeric(5, 4) NOT NULL CHECK (y >= 0 AND y <= 1),
  body               text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 2000),
  author_id          uuid REFERENCES public.users (id) ON DELETE SET NULL,
  status             text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'approved')),
  task_id            uuid REFERENCES public.task_instances (id) ON DELETE SET NULL,
  checklist_item_id  uuid,
  round              integer NOT NULL DEFAULT 1 CHECK (round >= 1),
  region_id          integer NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  resolved_at        timestamptz
);
CREATE INDEX IF NOT EXISTS media_annotations_media ON public.media_annotations (media_kind, media_id, created_at);
CREATE INDEX IF NOT EXISTS media_annotations_task ON public.media_annotations (task_id);

CREATE TABLE IF NOT EXISTS public.annotation_rounds (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  annotation_id uuid NOT NULL REFERENCES public.media_annotations (id) ON DELETE CASCADE,
  round         integer NOT NULL CHECK (round >= 1),
  decision      text NOT NULL CHECK (decision IN ('approve', 'request_changes', 'reject')),
  decided_by    uuid REFERENCES public.users (id) ON DELETE SET NULL,
  note          text CHECK (note IS NULL OR length(note) <= 1000),
  decided_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS annotation_rounds_annotation ON public.annotation_rounds (annotation_id, round);

ALTER TABLE public.media_annotations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_annotations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON public.media_annotations;
-- Region-scoped read (the register_records pattern): a direct table read sees only rows of the caller's visible regions.
-- Writes go through the SECURITY DEFINER doors (pmis_definer is BYPASSRLS); pmis_app has no write grant on the tables.
CREATE POLICY rls_select ON public.media_annotations FOR SELECT USING (public.app_region_read(false, region_id));
ALTER TABLE public.annotation_rounds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.annotation_rounds FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON public.annotation_rounds;
CREATE POLICY rls_select ON public.annotation_rounds FOR SELECT USING (EXISTS (SELECT 1 FROM public.media_annotations a WHERE a.id = annotation_rounds.annotation_id AND public.app_region_read(false, a.region_id)));

DROP TRIGGER IF EXISTS a_wf_backstop ON public.media_annotations;
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.media_annotations FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
DROP TRIGGER IF EXISTS a_wf_backstop ON public.annotation_rounds;
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.annotation_rounds FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

-- The region of a stored media item: its document slot, or its snag. Null when the item does not exist.
CREATE OR REPLACE FUNCTION public.media_annotation_region(p_kind text, p_id uuid) RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'media_annotation_region: a signed-in actor is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (SELECT CASE WHEN p_kind = 'document_file' THEN (SELECT s.region_id FROM public.document_files f JOIN public.document_slots s ON s.id = f.slot_id WHERE f.id = p_id)
              WHEN p_kind = 'snag_photo' THEN (SELECT sg.region_id FROM public.snag_photos p JOIN public.snags sg ON sg.id = p.snag_id WHERE p.id = p_id)
         END);
END
$$;

CREATE OR REPLACE FUNCTION public.media_annotation_json(a media_annotations) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'id', a.id, 'media_kind', a.media_kind, 'media_id', a.media_id, 'page_no', a.page_no,
    'x', a.x, 'y', a.y, 'body', a.body, 'author_id', a.author_id, 'status', a.status,
    'task_id', a.task_id, 'checklist_item_id', a.checklist_item_id, 'round', a.round,
    'region_id', a.region_id, 'created_at', a.created_at, 'resolved_at', a.resolved_at)
$$;

CREATE OR REPLACE FUNCTION public.annotation_round_json(r annotation_rounds) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'id', r.id, 'annotation_id', r.annotation_id, 'round', r.round, 'decision', r.decision,
    'decided_by', r.decided_by, 'note', r.note, 'decided_at', r.decided_at)
$$;

-- Pin feedback on a stored image or PDF. A video answers 422 (FT-44). With a task, the pin also becomes a checklist item on that
-- task through task_checklist_add, so the task's own rights apply. The media's region must be in the caller's Sites read scope.
CREATE OR REPLACE FUNCTION public.media_annotation_add(p_kind text, p_media_id uuid, p_page integer, p_x numeric, p_y numeric, p_body text, p_task uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  a public.media_annotations%ROWTYPE;
  region integer;
  regs int[];
  item uuid;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_kind NOT IN ('document_file', 'snag_photo') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/media_kind', 'code', 'invalid', 'message', 'The media is a document file or a snag photo.'))));
  END IF;
  region := public.media_annotation_region(p_kind, p_media_id);
  IF region IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  regs := public.wf_actor_regions('sites', 'view');
  IF regs IS NOT NULL AND NOT (region = ANY (regs)) THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_kind = 'document_file' AND EXISTS (SELECT 1 FROM public.document_files WHERE id = p_media_id AND mime_type LIKE 'video/%') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/media_kind', 'code', 'invalid', 'message', 'Video annotation is not built (FT-44).'))));
  END IF;
  IF p_kind = 'snag_photo' AND EXISTS (SELECT 1 FROM public.snag_photos WHERE id = p_media_id AND mime_type LIKE 'video/%') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/media_kind', 'code', 'invalid', 'message', 'Video annotation is not built (FT-44).'))));
  END IF;
  IF coalesce(p_page, 1) < 1 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/page_no', 'code', 'invalid', 'message', 'The page number starts at 1.'))));
  END IF;
  IF p_x IS NULL OR p_x < 0 OR p_x > 1 OR p_y IS NULL OR p_y < 0 OR p_y > 1 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/x', 'code', 'invalid', 'message', 'The pin sits inside the image: x and y are 0 to 1.'))));
  END IF;
  IF length(btrim(coalesce(p_body, ''))) < 1 OR length(btrim(coalesce(p_body, ''))) > 2000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/body', 'code', 'invalid_length', 'message', 'Write the feedback in 1 to 2000 characters.'))));
  END IF;
  IF p_task IS NOT NULL THEN
    item := public.task_checklist_add(p_task, left(btrim(p_body), 200));
  END IF;
  INSERT INTO public.media_annotations (media_kind, media_id, page_no, x, y, body, author_id, status, task_id, checklist_item_id, region_id)
    VALUES (p_kind, p_media_id, coalesce(p_page, 1), p_x, p_y, btrim(p_body), public.app_actor(), 'open', p_task, item, region)
    RETURNING * INTO a;
  RETURN public.media_annotation_json(a);
END $$;

-- An approval round on a pin: approve closes it as approved; request changes or reject keeps it open and opens the next round.
CREATE OR REPLACE FUNCTION public.media_annotation_decide(p_id uuid, p_decision text, p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a public.media_annotations%ROWTYPE; regs int[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_decision NOT IN ('approve', 'request_changes', 'reject') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/decision', 'code', 'invalid', 'message', 'Decide approve, request changes or reject.'))));
  END IF;
  IF p_note IS NOT NULL AND length(p_note) > 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/note', 'code', 'invalid_length', 'message', 'The note is at most 1000 characters.'))));
  END IF;
  SELECT * INTO a FROM public.media_annotations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  regs := public.wf_actor_regions('sites', 'view');
  IF regs IS NOT NULL AND NOT (a.region_id = ANY (regs)) THEN PERFORM public.wf_err('not_found'); END IF;
  IF a.status = 'approved' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The pin is already approved.'));
  END IF;
  INSERT INTO public.annotation_rounds (annotation_id, round, decision, decided_by, note)
    VALUES (p_id, a.round, p_decision, public.app_actor(), nullif(btrim(coalesce(p_note, '')), ''));
  IF p_decision = 'approve' THEN
    UPDATE public.media_annotations SET status = 'approved', resolved_at = now() WHERE id = p_id RETURNING * INTO a;
  ELSE
    UPDATE public.media_annotations SET status = 'open', round = round + 1 WHERE id = p_id RETURNING * INTO a;
  END IF;
  -- The pin's author hears the decision in the bell (the unified notifications store), unless they decided it themselves.
  IF a.author_id IS NOT NULL AND a.author_id IS DISTINCT FROM public.app_actor() THEN
    INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
    VALUES (a.author_id, 'in_app', 'system',
      CASE p_decision WHEN 'approve' THEN 'Your proofing pin was approved'
                      WHEN 'reject' THEN 'Your proofing pin was rejected'
                      ELSE 'Changes were requested on your proofing pin' END,
      left(a.body, 200), '/library/media');
  END IF;
  RETURN public.media_annotation_json(a);
END $$;

-- Close or reopen a pin without an approval decision: its author or a System Admin.
CREATE OR REPLACE FUNCTION public.media_annotation_resolve(p_id uuid, p_resolved boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a public.media_annotations%ROWTYPE; regs int[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO a FROM public.media_annotations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  regs := public.wf_actor_regions('sites', 'view');
  IF regs IS NOT NULL AND NOT (a.region_id = ANY (regs)) THEN PERFORM public.wf_err('not_found'); END IF;
  IF a.status = 'approved' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The pin is already approved.'));
  END IF;
  IF NOT public.app_actor_is_system_admin() AND a.author_id IS DISTINCT FROM public.app_actor() THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  UPDATE public.media_annotations
     SET status = CASE WHEN coalesce(p_resolved, false) THEN 'resolved' ELSE 'open' END,
         resolved_at = CASE WHEN coalesce(p_resolved, false) THEN now() ELSE NULL END
   WHERE id = p_id RETURNING * INTO a;
  RETURN public.media_annotation_json(a);
END $$;

-- Attach a task to a pin later: the pin becomes a checklist item on that task.
CREATE OR REPLACE FUNCTION public.media_annotation_link_task(p_id uuid, p_task uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  a public.media_annotations%ROWTYPE;
  item uuid;
  regs int[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO a FROM public.media_annotations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  regs := public.wf_actor_regions('sites', 'view');
  IF regs IS NOT NULL AND NOT (a.region_id = ANY (regs)) THEN PERFORM public.wf_err('not_found'); END IF;
  IF a.checklist_item_id IS NOT NULL THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The pin already has a task.'));
  END IF;
  item := public.task_checklist_add(p_task, left(a.body, 200));
  UPDATE public.media_annotations SET task_id = p_task, checklist_item_id = item WHERE id = p_id RETURNING * INTO a;
  RETURN public.media_annotation_json(a);
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.media_annotations, public.annotation_rounds TO pmis_definer;
GRANT SELECT ON public.media_annotations, public.annotation_rounds TO pmis_app;
GRANT INSERT ON public.notifications TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['media_annotation_region(text,uuid)', 'media_annotation_json(media_annotations)', 'annotation_round_json(annotation_rounds)',
    'media_annotation_add(text,uuid,integer,numeric,numeric,text,uuid)', 'media_annotation_decide(uuid,text,text)',
    'media_annotation_resolve(uuid,boolean)', 'media_annotation_link_task(uuid,uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.media_annotation_region(text, uuid), public.media_annotation_json(media_annotations),
      public.annotation_round_json(annotation_rounds), public.media_annotation_add(text, uuid, integer, numeric, numeric, text, uuid),
      public.media_annotation_decide(uuid, text, text), public.media_annotation_resolve(uuid, boolean), public.media_annotation_link_task(uuid, uuid) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152, 0887/5067 pattern): the pins are Library/media content, so they go with the documents part.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''media_annotations''' IN def) = 0 THEN
    IF position('(''task_level_voters'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the task_level_voters row was not found'; END IF;
    def := replace(def, '(''task_level_voters'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),',
      '(''task_level_voters'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''media_annotations'', ''delete'', ''documents'', ''ARRAY[''''documents'''']''), (''annotation_rounds'', ''delete'', ''documents'', ''ARRAY[''''documents'''']''),');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''media_annotations''' IN def) = 0 THEN
    IF position('''team_scope_checks'', ''comment_mentions'', ' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the cascaded anchor was not found'; END IF;
    def := replace(def, '''team_scope_checks'', ''comment_mentions'', ',
      '''team_scope_checks'', ''comment_mentions'', ''media_annotations'', ''annotation_rounds'', ');
    EXECUTE def;
  END IF;
END $$;

GRANT SELECT, DELETE ON public.media_annotations, public.annotation_rounds TO pmis_reset_owner;
