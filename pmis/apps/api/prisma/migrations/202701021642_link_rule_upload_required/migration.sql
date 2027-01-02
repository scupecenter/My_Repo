-- 4083_link_rule_upload_required (links review gap 13, the upload-required action). Additive. Stacked on 4082 (notice only), 3906 and 3905.
-- A draft rule with params.upload_required = true opens its draft as usual and then tells the entry holders which documents the new draft needs
-- (its mandatory Document Library slots that are still missing). The documents are NOT a new mechanism: the draft's slots come from the Document Library
-- placements of its register (Q131, 046/055) and the existing submit gate (mandatory_slots_missing) already refuses to move the draft out of Data Entry
-- until they are uploaded. A rule that requires an upload is refused at save when the Library places no document on the draft's register.
-- It needs a draft, so it is refused together with notice_only. The notice never blocks the draft: a failure of the notice is swallowed.
-- link_rule_save, link_rule_open_drafts, link_rule_state_event and link_rule_preview are patched in place from their live text, idempotently; the
-- migration fails loudly if a marker is missing.
CREATE OR REPLACE FUNCTION public.link_rule_upload_notice(p_trigger uuid, p_draft uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.link_triggers%ROWTYPE; d public.register_records%ROWTYPE; rcp uuid[]; miss text[]; lst text;
BEGIN
  SELECT * INTO t FROM public.link_triggers x WHERE x.id = p_trigger AND x.action_kind = 'open_draft';
  SELECT * INTO d FROM public.register_records x WHERE x.id = p_draft;
  IF t.id IS NULL OR d.id IS NULL THEN RETURN 0; END IF;
  PERFORM public.doc_sync_record_slots_core(d.entity_id);
  miss := public.doc_record_missing_core(d.entity_id);
  IF coalesce(cardinality(miss), 0) = 0 THEN RETURN 0; END IF;
  SELECT coalesce(array_agg(DISTINCT h.user_id), ARRAY[]::uuid[]) INTO rcp FROM public.reg_entry_holders(t.register_key, d.region_id) h;
  IF coalesce(array_length(rcp, 1), 0) = 0 THEN RETURN 0; END IF;
  lst := array_to_string(miss, ', ');
  RETURN public.notify('link_rule_upload', 'register_record', d.id, rcp,
    'Documents to upload for a new draft in ' || d.register_key,
    'A draft was opened by a link rule and cannot be submitted until these documents are uploaded: ' || lst || '. / فُتحت مسودة بقاعدة ربط ولا يمكن إرسالها قبل رفع المستندات: ' || lst || '.',
    '/registers/' || d.register_key || '?record=' || d.entity_id::text);
END $$;

DO $$
DECLARE def text; fn text; nb text;
  mark CONSTANT text := E'n.entity_id::text, \'applied\', draft, now());\n';
  add CONSTANT text := E'        IF coalesce((t.params ->> \'upload_required\')::boolean, false) THEN\n          BEGIN\n            PERFORM public.link_rule_upload_notice(t.id, draft);\n          EXCEPTION WHEN OTHERS THEN RAISE WARNING \'link_rule_upload_notice failed: %\', SQLERRM;\n          END;\n        END IF;\n';
BEGIN
  FOREACH fn IN ARRAY ARRAY['public.link_rule_open_drafts(uuid)', 'public.link_rule_state_event(uuid,text)'] LOOP
    def := pg_get_functiondef(fn::regprocedure);
    IF position('link_rule_upload_notice' IN def) = 0 THEN
      IF position(mark IN def) = 0 THEN RAISE EXCEPTION '%: the journal insert was not found', fn; END IF;
      EXECUTE replace(def, mark, mark || add);
    END IF;
  END LOOP;

  def := pg_get_functiondef('public.link_rule_save(uuid,text,text,jsonb,boolean,text)'::regprocedure);
  IF position('upload_required' IN def) = 0 THEN
    FOREACH nb IN ARRAY ARRAY[
      E'''to_state'', ''notice_only'')) ELSE',
      E'Only event_kind, to_state, notice_only, record_type, map and daily_cap.',
      E'    IF prm ? ''daily_cap'' THEN',
      E'''notice_only'', CASE WHEN (prm -> ''notice_only'') = ''true''::jsonb THEN true END));'] LOOP
      IF position(nb IN def) = 0 THEN RAISE EXCEPTION 'link_rule_save: marker not found: %', nb; END IF;
    END LOOP;
    def := replace(def, E'''to_state'', ''notice_only'')) ELSE', E'''to_state'', ''notice_only'', ''upload_required'')) ELSE');
    def := replace(def, E'Only event_kind, to_state, notice_only, record_type, map and daily_cap.', E'Only event_kind, to_state, notice_only, upload_required, record_type, map and daily_cap.');
    def := replace(def, E'    IF prm ? ''daily_cap'' THEN',
      E'    IF prm ? ''upload_required'' THEN\n      IF jsonb_typeof(prm -> ''upload_required'') <> ''boolean'' THEN\n        errs := errs || jsonb_build_object(''path'', ''/params/upload_required'', ''code'', ''invalid'', ''message'', ''true or false.'');\n      ELSIF (prm -> ''upload_required'') = ''true''::jsonb AND (prm -> ''notice_only'') = ''true''::jsonb THEN\n        errs := errs || jsonb_build_object(''path'', ''/params/upload_required'', ''code'', ''invalid'', ''message'', ''Upload required needs a draft: not together with notice only.'');\n      ELSIF (prm -> ''upload_required'') = ''true''::jsonb AND NOT EXISTS (SELECT 1 FROM public.document_type_placements pl JOIN public.document_types dt ON dt.id = pl.doc_type_id\n                 WHERE pl.kind = ''register'' AND pl.register_key = k.register_key AND dt.is_active AND dt.lib_managed AND dt.is_mandatory) THEN\n        errs := errs || jsonb_build_object(''path'', ''/params/upload_required'', ''code'', ''invalid'', ''message'', ''The Document Library places no mandatory document on this register: add one there first.'');\n      END IF;\n    END IF;\n    IF prm ? ''daily_cap'' THEN');
    def := replace(def, E'''notice_only'', CASE WHEN (prm -> ''notice_only'') = ''true''::jsonb THEN true END));',
      E'''notice_only'', CASE WHEN (prm -> ''notice_only'') = ''true''::jsonb THEN true END, ''upload_required'', CASE WHEN (prm -> ''upload_required'') = ''true''::jsonb THEN true END));');
    EXECUTE def;
  END IF;

  def := pg_get_functiondef('public.link_rule_preview(uuid)'::regprocedure);
  IF position('upload_required' IN def) = 0 THEN
    nb := E'\'notice_only\', coalesce((t.params ->> \'notice_only\')::boolean, false),';
    IF position(nb IN def) = 0 THEN RAISE EXCEPTION 'link_rule_preview: marker not found'; END IF;
    EXECUTE replace(def, nb, nb || E'\n    \'upload_required\', coalesce((t.params ->> \'upload_required\')::boolean, false),');
  END IF;
END $$;

DO $$
BEGIN
  ALTER FUNCTION public.link_rule_upload_notice(uuid, uuid) OWNER TO sham_definer;
  REVOKE ALL ON FUNCTION public.link_rule_upload_notice(uuid, uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.link_rule_upload_notice(uuid, uuid) TO sham_definer;
END $$;
