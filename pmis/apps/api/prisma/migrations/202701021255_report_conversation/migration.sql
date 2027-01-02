-- 11721: Conversational Customized Reports (contract 0.15.11721, AI-03).
-- Mirror: db/sql/202701021255_report_conversation.sql (kept byte-identical).
-- Structured conversation state over the 11720 custom-report engine: every
-- turn stores the definition, changes, clarifications and preview citation
-- ids. No parallel query engine and no model-computed figures. Report
-- definition edits and source-data proposals remain separate permissions.
-- Door tables: RLS on, functions only. Data reset: KEEP.
SELECT set_config('app.region_ids', '*', true);
CREATE TABLE IF NOT EXISTS report_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  definition_id uuid REFERENCES report_custom_definitions (id) ON UPDATE CASCADE,
  definition jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object' AND pg_column_size(definition) <= 64000),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','clarifying','ready','saved')),
  turn_count integer NOT NULL DEFAULT 0 CHECK (turn_count >= 0),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(), removed_at timestamptz(6));
CREATE INDEX IF NOT EXISTS report_conversations_by_owner ON report_conversations (owner_id, updated_at DESC) WHERE removed_at IS NULL;
CREATE TABLE IF NOT EXISTS report_conversation_turns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES report_conversations (id) ON UPDATE CASCADE,
  turn integer NOT NULL CHECK (turn >= 1),
  message text NOT NULL CHECK (char_length(btrim(message)) BETWEEN 1 AND 2000),
  definition jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object'),
  changes jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(changes) = 'array'),
  clarifications jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(clarifications) = 'array'),
  assumptions jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(assumptions) = 'array'),
  preview jsonb CHECK (preview IS NULL OR jsonb_typeof(preview) = 'object'),
  created_by uuid REFERENCES users (id) ON UPDATE CASCADE,
  created_at timestamptz(6) NOT NULL DEFAULT now(), UNIQUE (conversation_id, turn));
COMMENT ON TABLE report_conversations IS 'Conversational customized-report state (11721): structured definition, not chat text only. Door table.';
COMMENT ON TABLE report_conversation_turns IS 'One conversational report turn (11721): message, definition, changes, clarifications, preview citations. Door table.';
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['report_conversations','report_conversation_turns'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = t || '_door') THEN
      EXECUTE format('CREATE POLICY %I ON %I FOR ALL TO sham_definer USING (true) WITH CHECK (true)', t || '_door', t);
    END IF;
  END LOOP;
END $$;
CREATE OR REPLACE FUNCTION report_conversation_json(c public.report_conversations) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', c.id, 'definition_id', c.definition_id, 'definition', c.definition,
    'status', c.status, 'turn_count', c.turn_count, 'created_at', c.created_at, 'updated_at', c.updated_at,
    'turns', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'turn', t.turn, 'message', t.message,
      'definition', t.definition, 'changes', t.changes, 'clarifications', t.clarifications,
      'assumptions', t.assumptions, 'preview', t.preview, 'created_at', t.created_at) ORDER BY t.turn)
      FROM public.report_conversation_turns t WHERE t.conversation_id = c.id), '[]'::jsonb)) $$;
CREATE OR REPLACE FUNCTION report_conversation_create(p_definition jsonb, p_definition_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); rec public.report_conversations%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_definition IS NULL OR jsonb_typeof(p_definition) <> 'object' THEN
    PERFORM public.wfe_err1('/definition', 'invalid', 'A structured report definition is required.'); END IF;
  INSERT INTO public.report_conversations (owner_id, definition_id, definition)
  VALUES (a, p_definition_id, p_definition) RETURNING * INTO rec;
  PERFORM public.log_audit_write('report_conversation_create', 'report_conversation', rec.id::text, NULL,
    jsonb_build_object('definition_id', p_definition_id, 'report_key', p_definition ->> 'report_key'), NULL);
  RETURN public.report_conversation_json(rec);
END $$;
CREATE OR REPLACE FUNCTION report_conversation_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); rec public.report_conversations%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO rec FROM public.report_conversations WHERE id = p_id AND owner_id = a AND removed_at IS NULL;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN public.report_conversation_json(rec);
END $$;
CREATE OR REPLACE FUNCTION report_conversation_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(public.report_conversation_json(c) ORDER BY c.updated_at DESC)
    FROM public.report_conversations c WHERE c.owner_id = a AND c.removed_at IS NULL), '[]'::jsonb));
END $$;
CREATE OR REPLACE FUNCTION report_conversation_turn(p_id uuid, p_item jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); rec public.report_conversations%ROWTYPE; next_turn integer;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO rec FROM public.report_conversations WHERE id = p_id AND owner_id = a AND removed_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  next_turn := rec.turn_count + 1;
  INSERT INTO public.report_conversation_turns
    (conversation_id, turn, message, definition, changes, clarifications, assumptions, preview, created_by)
  VALUES (p_id, next_turn, p_item ->> 'message', coalesce(p_item -> 'definition', rec.definition),
    coalesce(p_item -> 'changes', '[]'::jsonb), coalesce(p_item -> 'clarifications', '[]'::jsonb),
    coalesce(p_item -> 'assumptions', '[]'::jsonb),
    CASE WHEN jsonb_typeof(p_item -> 'preview') = 'object' THEN p_item -> 'preview' END, a);
  UPDATE public.report_conversations SET definition = coalesce(p_item -> 'definition', definition),
    definition_id = coalesce(nullif(p_item ->> 'definition_id', '')::uuid, definition_id),
    status = coalesce(p_item ->> 'status', status), turn_count = next_turn, updated_at = now()
  WHERE id = p_id RETURNING * INTO rec;
  PERFORM public.log_audit_write('report_conversation_turn', 'report_conversation', p_id::text, NULL,
    jsonb_build_object('turn', next_turn, 'changes', coalesce(p_item -> 'changes', '[]'::jsonb),
      'clarifications', coalesce(p_item -> 'clarifications', '[]'::jsonb)), NULL);
  RETURN public.report_conversation_json(rec);
END $$;
CREATE OR REPLACE FUNCTION report_conversation_remove(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.report_conversations SET removed_at = now()
  WHERE id = p_id AND owner_id = a AND removed_at IS NULL;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.log_audit_write('report_conversation_remove', 'report_conversation', p_id::text, NULL, NULL, NULL);
END $$;
-- ARC-03: data-reset classification as cat_reset_table rows (data_reset_plan reads the catalogue; converted from the stored-text patch in 202701021255_report_conversation).
SELECT public.cat_reset_table_upsert('report_conversations', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021255_report_conversation)');
SELECT public.cat_reset_table_upsert('report_conversation_turns', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021255_report_conversation)');
DO $$ DECLARE t text; f text; BEGIN
  FOREACH t IN ARRAY ARRAY['report_conversations','report_conversation_turns'] LOOP
    EXECUTE format('ALTER TABLE public.%I OWNER TO sham_definer', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.%I TO sham_definer', t);
    EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO sham_reset_owner', t);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'report_conversation_json(public.report_conversations)','report_conversation_create(jsonb,uuid)',
    'report_conversation_get(uuid)','report_conversation_list()','report_conversation_turn(uuid,jsonb)',
    'report_conversation_remove(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION report_conversation_create(jsonb,uuid), report_conversation_get(uuid),
      report_conversation_list(), report_conversation_turn(uuid,jsonb), report_conversation_remove(uuid) TO sham_app;
  END IF;
END $$;

-- ARC-08: row-level security on the new table(s) in the same migration (202701021255_report_conversation); signed-in read policy follows 99999992, writes stay through the definer doors.
ALTER TABLE public.report_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_conversations FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.report_conversations FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
ALTER TABLE public.report_conversation_turns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_conversation_turns FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.report_conversation_turns FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
