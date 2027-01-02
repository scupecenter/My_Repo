-- 202701021640_link_rule_notice_only (links review gap 13, remaining part): a link rule can only TELL the entry holders, instead of opening a draft.
-- Additive. No table, column, trigger, setting or permission key. Builds on 3905 (open a draft on approval) and 3906 (event: the linked record moves to a state).
-- A rule with params.notice_only = true does not call fa_new_draft. When its event happens it sends one notice (the notify pipeline, in app) to the entry
-- holders of the register that holds the link, with a link to the source record, and writes the same journal row as a draft rule (once per rule and record,
-- the daily cap, the chain guards, and any failure is isolated and audited, never blocking the approval or the move). It creates nothing: no draft, no
-- record, no field change. A notice rule needs no map and no record type (refused if given) and is not part of the loop check (it creates no record).
-- link_rule_save, link_rule_open_drafts and link_rule_state_event are patched in place from their live text, idempotently; the migration fails loudly if a
-- marker is missing.
CREATE OR REPLACE FUNCTION public.link_rule_notice(p_trigger uuid, p_record uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.link_triggers%ROWTYPE; n public.register_records%ROWTYPE; rcp uuid[]; code text; msg_en text; msg_ar text;
BEGIN
  SELECT * INTO t FROM public.link_triggers x WHERE x.id = p_trigger AND x.action_kind = 'open_draft';
  SELECT * INTO n FROM public.register_records x WHERE x.id = p_record;
  IF t.id IS NULL OR n.id IS NULL THEN RETURN 0; END IF;
  SELECT coalesce(array_agg(DISTINCT h.user_id), ARRAY[]::uuid[]) INTO rcp FROM public.reg_entry_holders(t.register_key, n.region_id) h;
  IF coalesce(array_length(rcp, 1), 0) = 0 THEN RETURN 0; END IF;
  code := coalesce(nullif(n.data ->> 'code', ''), nullif(n.data ->> 'title', ''), n.register_key);
  msg_en := CASE WHEN t.event_kind = 'approved' THEN 'was approved' ELSE 'moved to ' || coalesce(t.params ->> 'to_state', 'a new state') END;
  msg_ar := CASE WHEN t.event_kind = 'approved' THEN 'تم اعتماده' ELSE 'انتقل إلى الحالة ' || coalesce(t.params ->> 'to_state', 'جديدة') END;
  RETURN public.notify('link_rule_notice', 'register_record', n.id, rcp,
    'A linked record ' || msg_en || ': ' || code,
    'A record linked to ' || t.register_key || ' ' || msg_en || ' (' || n.register_key || ' ' || code || '). / سجل مرتبط ' || msg_ar || ' (' || n.register_key || ' ' || code || ').',
    '/registers/' || n.register_key || '?record=' || n.entity_id::text);
END $$;

DO $$
DECLARE def text; fn text; nb text;
  mark CONSTANT text := E'        draft := public.fa_new_draft(';
  notice CONSTANT text := E'        IF coalesce((t.params ->> ''notice_only'')::boolean, false) THEN\n          PERFORM public.link_rule_notice(t.id, n.id);\n          INSERT INTO public.link_trigger_proposals (trigger_id, source_record, target_entity, target_record, target_register, target_field, before_value, after_value, status, new_record, closed_at)\n          VALUES (t.id, n.id, n.entity_id, n.id, t.register_key, t.field_code, NULL, n.entity_id::text, ''applied'', NULL, now());\n          made := made + 1;\n          CONTINUE;\n        END IF;\n';
BEGIN
  FOREACH fn IN ARRAY ARRAY['public.link_rule_open_drafts(uuid)', 'public.link_rule_state_event(uuid,text)'] LOOP
    def := pg_get_functiondef(fn::regprocedure);
    IF position('link_rule_notice' IN def) = 0 THEN
      IF position(mark IN def) = 0 THEN RAISE EXCEPTION '%: the draft call was not found', fn; END IF;
      EXECUTE replace(def, mark, notice || mark);
    END IF;
  END LOOP;

  def := pg_get_functiondef('public.link_rule_save(uuid,text,text,jsonb,boolean,text)'::regprocedure);
  IF position('notice_only' IN def) = 0 THEN
    FOREACH nb IN ARRAY ARRAY[
      E'''event_kind'', ''to_state'')) ELSE',
      E'Only event_kind, to_state, record_type, map and daily_cap.',
      E'    IF prm ? ''daily_cap'' THEN',
      E'    IF public.link_rule_loops(k.target_register, k.register_key, p_id) THEN',
      E'''daily_cap'', coalesce((prm ->> ''daily_cap'')::integer, 50)));'] LOOP
      IF position(nb IN def) = 0 THEN RAISE EXCEPTION 'link_rule_save: marker not found: %', nb; END IF;
    END LOOP;
    def := replace(def, E'''event_kind'', ''to_state'')) ELSE', E'''event_kind'', ''to_state'', ''notice_only'')) ELSE');
    def := replace(def, E'Only event_kind, to_state, record_type, map and daily_cap.', E'Only event_kind, to_state, notice_only, record_type, map and daily_cap.');
    def := replace(def, E'    IF prm ? ''daily_cap'' THEN',
      E'    IF prm ? ''notice_only'' THEN\n      IF jsonb_typeof(prm -> ''notice_only'') <> ''boolean'' THEN\n        errs := errs || jsonb_build_object(''path'', ''/params/notice_only'', ''code'', ''invalid'', ''message'', ''true or false.'');\n      ELSIF (prm -> ''notice_only'') = ''true''::jsonb AND (rt IS NOT NULL OR (prm ? ''map'' AND jsonb_typeof(prm -> ''map'') = ''array'' AND jsonb_array_length(prm -> ''map'') > 0)) THEN\n        errs := errs || jsonb_build_object(''path'', ''/params/notice_only'', ''code'', ''invalid'', ''message'', ''A notice rule opens no draft: no record type and no map.'');\n      END IF;\n    END IF;\n    IF prm ? ''daily_cap'' THEN');
    def := replace(def, E'    IF public.link_rule_loops(k.target_register, k.register_key, p_id) THEN',
      E'    IF (prm -> ''notice_only'') IS DISTINCT FROM ''true''::jsonb AND public.link_rule_loops(k.target_register, k.register_key, p_id) THEN');
    def := replace(def, E'''daily_cap'', coalesce((prm ->> ''daily_cap'')::integer, 50)));',
      E'''daily_cap'', coalesce((prm ->> ''daily_cap'')::integer, 50), ''notice_only'', CASE WHEN (prm -> ''notice_only'') = ''true''::jsonb THEN true END));');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE def text; nb CONSTANT text := E'\'daily_cap\', coalesce((t.params ->> \'daily_cap\')::integer, 50),\n    \'drafts_today\'';
BEGIN
  def := pg_get_functiondef('public.link_rule_preview(uuid)'::regprocedure);
  IF position('notice_only' IN def) = 0 THEN
    IF position(nb IN def) = 0 THEN RAISE EXCEPTION 'link_rule_preview: marker not found'; END IF;
    EXECUTE replace(def, nb, E'\'notice_only\', coalesce((t.params ->> \'notice_only\')::boolean, false),\n    \'daily_cap\', coalesce((t.params ->> \'daily_cap\')::integer, 50),\n    \'drafts_today\'');
  END IF;
END $$;

DO $$
BEGIN
  ALTER FUNCTION public.link_rule_notice(uuid, uuid) OWNER TO sham_definer;
  REVOKE ALL ON FUNCTION public.link_rule_notice(uuid, uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.link_rule_notice(uuid, uuid) TO sham_definer;
END $$;
