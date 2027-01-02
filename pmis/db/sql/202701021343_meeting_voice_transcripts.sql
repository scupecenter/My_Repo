-- 202701021343_meeting_voice_transcripts: late binding for the meeting voice transcript
-- storage of carrier #4067 (item 21). It cannot live in 202701021341_activation_settings:
-- migrations replay in lexicographic order, so 12424 runs before 2120_meetings
-- creates public.connect_meetings and public.meeting_is_participant, and the
-- foreign key failed on a fresh database (API mig_probe, 2026-12-23). 99811 sorts
-- after 202701021342_license_completion and before 9981_assignment_project_scope_late_binding.

-- Meeting voice transcript storage (item 21): store_transcript and retention_days in
-- Settings (voice.meeting) govern these lines. One row per caption line on its meeting;
-- only a meeting participant writes or reads, through the two doors below, and every
-- door call first purges lines older than the retention the admin set. The audit row
-- carries lengths only, never the text.
CREATE TABLE public.connect_meeting_voice_transcripts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id      uuid NOT NULL REFERENCES public.connect_meetings(id) ON UPDATE CASCADE ON DELETE CASCADE,
  author_id       uuid NOT NULL REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  body            text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 5000),
  language        text CHECK (language IS NULL OR char_length(language) <= 35),
  translated_body text CHECK (translated_body IS NULL OR char_length(btrim(translated_body)) BETWEEN 1 AND 5000),
  target_language text CHECK (target_language IS NULL OR char_length(target_language) <= 35),
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX meeting_voice_transcripts_meeting
  ON public.connect_meeting_voice_transcripts (meeting_id, created_at);
CREATE INDEX meeting_voice_transcripts_created
  ON public.connect_meeting_voice_transcripts (created_at);

ALTER TABLE public.connect_meeting_voice_transcripts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.connect_meeting_voice_transcripts FORCE ROW LEVEL SECURITY;
DO $$
DECLARE roles text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO roles
    FROM unnest(ARRAY['sham_app', 'sham_app', 'sham_migrator', 'sham_migrator',
                      'sham_reset_owner', 'sham_reset_owner', 'sham_definer', 'sham_definer',
                      'sham_identity_owner', 'sham_identity_owner']) WITH ORDINALITY AS want(rolname, ord)
   WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname);
  IF roles IS NULL THEN
    RAISE EXCEPTION 'no application/owner role exists; refusing to create RLS policies without a TO clause';
  END IF;
  EXECUTE format('CREATE POLICY rls_select ON public.connect_meeting_voice_transcripts FOR SELECT TO %s TO sham_app, pmis_app
  USING (public.app_is_seeding() OR public.meeting_is_participant(meeting_id))', roles);
  EXECUTE format('CREATE POLICY rls_seed_write ON public.connect_meeting_voice_transcripts FOR ALL TO %s TO sham_app, pmis_app
  USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())', roles);
END $$;
-- The SECURITY DEFINER doors write this table as sham_definer; FORCE RLS would
-- otherwise refuse every door write (the seed policy only opens for the migrator).
CREATE POLICY rls_definer ON public.connect_meeting_voice_transcripts TO sham_definer, sham_identity_owner, sham_reset_owner USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION public.meeting_voice_transcript_record(
  p_meeting uuid, p_body text, p_language text, p_translated text,
  p_target text, p_retention_days integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_id uuid; v_at timestamptz;
BEGIN
  IF NOT public.meeting_is_participant(p_meeting) THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'Only a meeting participant stores its transcript.'));
  END IF;
  IF p_body IS NULL OR char_length(btrim(p_body)) NOT BETWEEN 1 AND 5000 THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  DELETE FROM public.connect_meeting_voice_transcripts
   WHERE created_at < now() - make_interval(days => greatest(coalesce(p_retention_days, 30), 1));
  INSERT INTO public.connect_meeting_voice_transcripts
    (meeting_id, author_id, body, language, translated_body, target_language)
  VALUES (p_meeting, public.app_actor(), btrim(p_body), NULLIF(btrim(coalesce(p_language, '')), ''),
    NULLIF(btrim(coalesce(p_translated, '')), ''), NULLIF(btrim(coalesce(p_target, '')), ''))
  RETURNING id, created_at INTO v_id, v_at;
  PERFORM public.log_audit_write('meeting_voice_transcript', 'meeting', p_meeting::text,
    NULL, jsonb_build_object('body_len', char_length(btrim(p_body)),
      'translated_len', char_length(coalesce(btrim(p_translated), ''))), NULL);
  RETURN jsonb_build_object('id', v_id, 'meeting_id', p_meeting, 'created_at', v_at);
END
$$;

CREATE OR REPLACE FUNCTION public.meeting_voice_transcript_list(
  p_meeting uuid, p_retention_days integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE items jsonb;
BEGIN
  PERFORM public.arc19_caller_check('meeting_voice_transcript_list');
  IF NOT public.meeting_is_participant(p_meeting) THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'Only a meeting participant reads its transcript.'));
  END IF;
  DELETE FROM public.connect_meeting_voice_transcripts
   WHERE created_at < now() - make_interval(days => greatest(coalesce(p_retention_days, 30), 1));
  SELECT coalesce(jsonb_agg(x ORDER BY x_created_at, x_id), '[]'::jsonb) INTO items FROM (
    SELECT jsonb_build_object('id', id, 'body', body, 'language', language,
      'translated_body', translated_body, 'target_language', target_language,
      'author_id', author_id, 'created_at', created_at) AS x,
      created_at AS x_created_at, id AS x_id
    FROM public.connect_meeting_voice_transcripts
    WHERE meeting_id = p_meeting
    ORDER BY created_at DESC, id DESC LIMIT 500
  ) recent;
  RETURN jsonb_build_object('meeting_id', p_meeting, 'items', items);
END
$$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.connect_meeting_voice_transcripts TO sham_definer;

-- Data reset plan: connect_meeting_voice_transcripts is KEEP like its connect_meetings
-- sibling (2120 pattern); without a row the coverage guard refuses any reset.
DO $$
DECLARE def text; anchor text := $q$'messages', 'message_threads', 'message_participants',$q$; n int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('connect_meeting_voice_transcripts' IN def) = 0 THEN
    n := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF n <> 1 THEN RAISE EXCEPTION 'data_reset_plan: messages anchor found % times, expected exactly 1', n; END IF;
    def := replace(def, anchor, $q$'messages', 'message_threads', 'message_participants', 'connect_meeting_voice_transcripts',$q$);
    EXECUTE def;
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.connect_meeting_voice_transcripts TO sham_reset_owner;
  END IF;
END $$;


DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['meeting_voice_transcript_record(uuid,text,text,text,text,integer)',
    'meeting_voice_transcript_list(uuid,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
  END LOOP;
END $$;
