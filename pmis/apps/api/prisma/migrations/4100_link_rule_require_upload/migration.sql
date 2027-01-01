-- 4100 (REG-NEW-TRIG-CHAIN require_upload): an opt-in setting of a link rule that opens a draft, default OFF (no behaviour change).
-- params.require_upload = the code of a document type; the draft the rule opens then carries that document as a mandatory slot, so the draft cannot be
-- submitted until the file is uploaded (the existing submit gate doc_record_submit_gate). The document type must be a published, mandatory library type placed on
-- the register that the rule opens. No new table or column, no role, policy, permission key or access widening. Rollback: clear the setting or switch the rule off.
-- link_rule_save, link_rule_open_drafts and link_rule_state_event are patched in place from their live text (idempotent).

CREATE OR REPLACE FUNCTION link_rule_require_upload(p_trigger uuid, p_draft uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE dcode text; r public.register_records%ROWTYPE; d record;
BEGIN
  SELECT nullif(x.params ->> 'require_upload', '') INTO dcode FROM public.link_triggers x WHERE x.id = p_trigger;
  IF dcode IS NULL THEN RETURN; END IF;
  SELECT * INTO r FROM public.register_records WHERE id = p_draft;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT dt.id, dt.condition_rule, v.id AS vid INTO d FROM public.document_types dt
    JOIN public.document_type_versions v ON v.doc_type_id = dt.id AND v.version_no = dt.published_version
   WHERE dt.code = dcode AND dt.lib_managed AND dt.is_active AND dt.published_version > 0 AND coalesce(v.is_mandatory, dt.is_mandatory)
     AND EXISTS (SELECT 1 FROM public.document_type_placements pl WHERE pl.doc_type_id = dt.id AND pl.kind = 'register' AND pl.register_key = r.register_key
                   AND (pl.record_type IS NULL OR pl.record_type = r.record_type));
  IF NOT FOUND THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.document_slots s WHERE s.register_entity_id = r.entity_id AND s.doc_type_id = d.id AND coalesce(s.candidate_label, '') = '') THEN RETURN; END IF;
  INSERT INTO public.document_slots (register_entity_id, register_key, site_id, region_id, is_global, doc_type_id, candidate_label, status, doc_type_version_id, conditional_declared)
  VALUES (r.entity_id, r.register_key, r.site_id, r.region_id, r.is_global, d.id, NULL, 'missing', d.vid, d.condition_rule IS NOT NULL);
  INSERT INTO public.document_record_snapshots (entity_id) VALUES (r.entity_id) ON CONFLICT DO NOTHING;
END $$;

DO $$
DECLARE def text; fn text;
BEGIN
  -- the save: allow the key, check it, keep it
  def := pg_get_functiondef('public.link_rule_save(uuid, text, text, jsonb, boolean, text)'::regprocedure);
  IF position('require_upload' IN def) = 0 THEN
    IF position('''to_state'', ''notice_only''))' IN def) = 0 THEN RAISE EXCEPTION 'link_rule_save: the key list was not found'; END IF;
    def := replace(def, '''to_state'', ''notice_only''))', '''to_state'', ''notice_only'', ''require_upload''))');
    IF position('true sends a notice and opens no draft.'');' || chr(10) || '    END IF;' IN def) = 0 THEN RAISE EXCEPTION 'link_rule_save: the notice_only check was not found'; END IF;
    def := replace(def, 'true sends a notice and opens no draft.'');' || chr(10) || '    END IF;',
      'true sends a notice and opens no draft.'');' || chr(10) || '    END IF;' || chr(10) ||
      '    IF prm ? ''require_upload'' AND (jsonb_typeof(prm -> ''require_upload'') <> ''string'' OR NOT EXISTS (SELECT 1 FROM public.document_types dt JOIN public.document_type_versions v ON v.doc_type_id = dt.id AND v.version_no = dt.published_version' ||
      ' WHERE dt.code = prm ->> ''require_upload'' AND dt.lib_managed AND dt.is_active AND dt.published_version > 0 AND coalesce(v.is_mandatory, dt.is_mandatory)' ||
      ' AND EXISTS (SELECT 1 FROM public.document_type_placements pl WHERE pl.doc_type_id = dt.id AND pl.kind = ''register'' AND pl.register_key = k.register_key AND (pl.record_type IS NULL OR pl.record_type = rt)))) THEN' || chr(10) ||
      '      errs := errs || jsonb_build_object(''path'', ''/params/require_upload'', ''code'', ''invalid'', ''message'', ''The code of a published, mandatory document type placed on the register that opens the draft.'');' || chr(10) || '    END IF;');
    IF position('''notice_only'', CASE WHEN (prm ->> ''notice_only'') = ''true'' THEN true END,' IN def) = 0 THEN RAISE EXCEPTION 'link_rule_save: the stored params were not found'; END IF;
    def := replace(def, '''notice_only'', CASE WHEN (prm ->> ''notice_only'') = ''true'' THEN true END,', '''notice_only'', CASE WHEN (prm ->> ''notice_only'') = ''true'' THEN true END, ''require_upload'', nullif(prm ->> ''require_upload'', ''''),');
    EXECUTE def;
  END IF;
  -- the two hosts: after the draft is opened
  FOREACH fn IN ARRAY ARRAY['public.link_rule_open_drafts(uuid)', 'public.link_rule_state_event(uuid, text)'] LOOP
    def := pg_get_functiondef(fn::regprocedure);
    IF position('link_rule_require_upload' IN def) = 0 THEN
      IF position('public.link_rule_draft_data(t.id, n.id));' IN def) = 0 THEN RAISE EXCEPTION '%: the draft call was not found', fn; END IF;
      def := replace(def, 'public.link_rule_draft_data(t.id, n.id));', 'public.link_rule_draft_data(t.id, n.id));' || chr(10) || '          PERFORM public.link_rule_require_upload(t.id, draft);');
      EXECUTE def;
    END IF;
  END LOOP;
END $$;

DO $$
BEGIN
  ALTER FUNCTION link_rule_require_upload(uuid, uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION link_rule_require_upload(uuid, uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION link_rule_require_upload(uuid, uuid) TO pmis_definer;
END $$;
