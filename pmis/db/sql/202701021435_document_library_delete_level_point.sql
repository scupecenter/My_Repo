-- 7230: Document Library final delete safeguards/settings and workflow level/point placement.
-- Mirror: db/sql/202701021435_document_library_delete_level_point.sql (kept byte-identical).
SELECT set_config('app.region_ids', '*', true);

ALTER TABLE document_type_placements
  ADD COLUMN IF NOT EXISTS workflow_level integer CHECK (workflow_level IS NULL OR workflow_level BETWEEN 1 AND 3),
  ADD COLUMN IF NOT EXISTS workflow_point text CHECK (workflow_point IS NULL OR workflow_point IN ('entry','submit','review','approve','close'));
ALTER TABLE document_slots
  ADD COLUMN IF NOT EXISTS workflow_level integer CHECK (workflow_level IS NULL OR workflow_level BETWEEN 1 AND 3),
  ADD COLUMN IF NOT EXISTS workflow_point text CHECK (workflow_point IS NULL OR workflow_point IN ('entry','submit','review','approve','close'));
DROP INDEX IF EXISTS document_slots_task_type_label;
CREATE UNIQUE INDEX document_slots_task_type_label ON document_slots
  (task_id, doc_type_id, coalesce(candidate_label,''), coalesce(workflow_level,0), coalesce(workflow_point,'')) WHERE task_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS document_slots_task_level_idx ON document_slots (task_id, workflow_level, workflow_point);

CREATE OR REPLACE FUNCTION document_library_delete_seed() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('enabled', true, 'require_inactive_first', true, 'require_step_up', true,
    'require_typed_code', true, 'deactivate_when_used', true)
$$;
CREATE OR REPLACE FUNCTION document_library_delete_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'document library delete settings: no signed-in actor' USING ERRCODE='insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key='document_library.delete';
  RETURN public.document_library_delete_seed() || coalesce(s.value->'config','{}'::jsonb)
    || jsonb_build_object('version', coalesce((s.value->>'version')::integer,0))
    || CASE WHEN s.key IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('updated_at',s.updated_at) END;
END $$;
CREATE OR REPLACE FUNCTION admin_set_document_library_delete_settings(p_body jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; iv integer; k text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings(key,value,description,updated_at)
  VALUES('document_library.delete', jsonb_build_object('config',public.document_library_delete_seed(),'version',0),
    'Document Library final-delete safeguards (migration 7230).',now()) ON CONFLICT(key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key='document_library.delete' FOR UPDATE;
  cur := public.document_library_delete_settings_json();
  IF p_version IS NOT NULL AND p_version <> (cur->>'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_body IS NULL OR jsonb_typeof(p_body)<>'object' THEN PERFORM public.wf_err('validation_failed',jsonb_build_object('detail','An object is required.')); END IF;
  FOREACH k IN ARRAY ARRAY['enabled','require_inactive_first','require_step_up','require_typed_code','deactivate_when_used'] LOOP
    IF jsonb_typeof(p_body->k) IS DISTINCT FROM 'boolean' THEN
      PERFORM public.wf_err('validation_failed',jsonb_build_object('detail',k||' must be boolean.'));
    END IF;
  END LOOP;
  SELECT coalesce((value->>'version')::integer,0) INTO iv FROM public.settings WHERE key='document_library.delete';
  UPDATE public.settings SET value=jsonb_build_object('config',
    jsonb_build_object('enabled',p_body->'enabled','require_inactive_first',p_body->'require_inactive_first',
      'require_step_up',p_body->'require_step_up','require_typed_code',p_body->'require_typed_code',
      'deactivate_when_used',p_body->'deactivate_when_used'),'version',iv+1),
    updated_by=public.app_actor(), updated_at=clock_timestamp() WHERE key='document_library.delete';
  res := public.document_library_delete_settings_json();
  PERFORM public.log_audit_write('document_library_delete_settings_update','setting','document_library.delete',
    cur-'version'-'updated_at', res-'version'-'updated_at', btrim(p_reason));
  RETURN res;
END $$;
CREATE TRIGGER b_settings_doclib_delete_insert BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key='document_library.delete') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_doclib_delete_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key='document_library.delete' OR NEW.key='document_library.delete') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_doclib_delete_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key='document_library.delete') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION document_library_delete_impact(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d public.document_types%ROWTYPE; files_n int; blanks_n int;
BEGIN
  PERFORM public.calc_require_admin('document_types', true);
  SELECT * INTO d FROM public.document_types WHERE id=p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found',jsonb_build_object('detail','The document type does not exist.')); END IF;
  SELECT count(*) INTO files_n FROM public.document_files f JOIN public.document_slots s ON s.id=f.slot_id WHERE s.doc_type_id=p_id;
  SELECT count(*) INTO blanks_n FROM public.document_blank_forms WHERE doc_type_id=p_id;
  RETURN jsonb_build_object('id',d.id,'code',d.code,'is_active',d.is_active,'version',d.version,
    'placements',(SELECT count(*) FROM public.document_type_placements WHERE doc_type_id=p_id),
    'drafts',(SELECT count(*) FROM public.document_type_drafts WHERE doc_type_id=p_id),
    'published_versions',(SELECT count(*) FROM public.document_type_versions WHERE doc_type_id=p_id),
    'slots',(SELECT count(*) FROM public.document_slots WHERE doc_type_id=p_id),
    'files',files_n,'blank_forms',blanks_n,
    'can_final_delete',files_n=0 AND blanks_n=0,
    'settings',public.document_library_delete_settings_json());
END $$;

CREATE OR REPLACE FUNCTION admin_delete_document_type(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d public.document_types%ROWTYPE; cfg jsonb; impact jsonb;
BEGIN
  PERFORM public.calc_require_admin('document_types', true);
  PERFORM public.calc_require_reason(p_reason);
  cfg := public.document_library_delete_settings_json();
  IF NOT coalesce((cfg->>'enabled')::boolean,false) THEN
    PERFORM public.wf_err('invalid_transition',jsonb_build_object('detail','Final delete is disabled in settings.'));
  END IF;
  SELECT * INTO d FROM public.document_types WHERE id=p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found',jsonb_build_object('detail','The document type does not exist.')); END IF;
  IF coalesce((cfg->>'require_inactive_first')::boolean,true) AND d.is_active THEN
    PERFORM public.wf_err('invalid_transition',jsonb_build_object('detail','Deactivate the document before final delete.'));
  END IF;
  impact := public.document_library_delete_impact(p_id);
  IF NOT (impact->>'can_final_delete')::boolean THEN
    IF coalesce((cfg->>'deactivate_when_used')::boolean,true) THEN
      UPDATE public.document_types SET is_active=false, updated_at=now() WHERE id=p_id;
      PERFORM public.wfe_audit('document_type_deactivate','document_type',d.code,
        jsonb_build_object('is_active',d.is_active,'impact',impact),jsonb_build_object('is_active',false),p_reason);
      RETURN jsonb_build_object('mode','deactivated','impact',impact);
    END IF;
    PERFORM public.wf_err('invalid_transition',jsonb_build_object('detail','The document has files or a blank form and cannot be finally deleted.','impact',impact));
  END IF;
  PERFORM public.wfe_audit('document_type_delete','document_type',d.code,
    jsonb_build_object('name_en',d.name_en,'name_ar',d.name_ar,'is_active',d.is_active,'spec',public.doc_live_spec(p_id),'impact',impact),NULL,p_reason);
  DELETE FROM public.document_slots WHERE doc_type_id=p_id;
  DELETE FROM public.document_type_placements WHERE doc_type_id=p_id;
  DELETE FROM public.document_type_versions WHERE doc_type_id=p_id;
  DELETE FROM public.document_type_drafts WHERE doc_type_id=p_id;
  DELETE FROM public.document_site_overrides WHERE doc_type_id=p_id;
  DELETE FROM public.document_types WHERE id=p_id;
  RETURN jsonb_build_object('mode','deleted','impact',impact);
END $$;

-- Live spec carries level/point (and register record type); identical placements deduped.
CREATE OR REPLACE FUNCTION doc_live_spec(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE d public.document_types%ROWTYPE; pl jsonb;
BEGIN
  SELECT * INTO d FROM public.document_types WHERE id=p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT coalesce(jsonb_agg(x.p ORDER BY x.k),'[]'::jsonb) INTO pl FROM (
    SELECT DISTINCT k,p FROM (
      SELECT p.kind::text||':'||coalesce(td.code,st.code,p.register_key,'')||':'||coalesce(p.record_type,'')||':'||coalesce(p.workflow_level::text,'')||':'||coalesce(p.workflow_point,'') AS k,
        jsonb_build_object('target',p.kind::text,'ref',coalesce(td.code,st.code,p.register_key),
          'record_type',p.record_type,'level',p.workflow_level,'point',p.workflow_point) AS p
      FROM public.document_type_placements p
      LEFT JOIN public.task_definitions td ON td.id=p.task_def_id
      LEFT JOIN public.snag_types st ON st.id=p.snag_type_id
      WHERE p.doc_type_id=p_id) d) x;
  RETURN jsonb_build_object('kind',CASE WHEN d.form_kind IS NOT NULL THEN 'generated_form' ELSE d.kind::text END,
    'form_kind',d.form_kind,'name_en',d.name_en,'name_ar',d.name_ar,'placements',pl,'mandatory',d.is_mandatory,
    'condition_rule',d.condition_rule,'formats',to_jsonb(coalesce(d.formats,ARRAY[]::text[])),
    'max_size_mb',d.max_size_mb,'min_files',d.min_files,'max_files',d.max_files,'photo_rules',d.photo_rules,
    'expiry_tracked',d.has_expiry,'blank_form_file_id',d.blank_form_file_id,'is_active',d.is_active);
END $$;

-- Validate level/point in addition to the existing spec rules by wrapping the prior definition is not possible;
-- enforce placement shape here and rely on API zod for the remaining fields, while DB checks below are authoritative.
CREATE OR REPLACE FUNCTION doc_validate_placement_levels(p_spec jsonb) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE pl jsonb; idx int:=0; lvl int; pt text; maxlvl int;
BEGIN
  IF jsonb_typeof(p_spec->'placements') IS DISTINCT FROM 'array' THEN RETURN; END IF;
  FOR pl IN SELECT jsonb_array_elements(p_spec->'placements') LOOP
    lvl := (pl->>'level')::integer; pt := pl->>'point';
    IF lvl IS NOT NULL AND lvl NOT BETWEEN 1 AND 3 THEN
      PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',jsonb_build_array(
        jsonb_build_object('path','/placements/'||idx||'/level','code','out_of_range','message','Level is 1, 2 or 3.'))));
    END IF;
    IF pt IS NOT NULL AND pt NOT IN ('entry','submit','review','approve','close') THEN
      PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',jsonb_build_array(
        jsonb_build_object('path','/placements/'||idx||'/point','code','invalid','message','Unknown workflow point.'))));
    END IF;
    IF (lvl IS NOT NULL OR pt IS NOT NULL) AND pl->>'target' <> 'task' THEN
      PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',jsonb_build_array(
        jsonb_build_object('path','/placements/'||idx,'code','invalid','message','Level and point apply only to task placements.'))));
    END IF;
    IF pl->>'target'='task' AND lvl IS NOT NULL THEN
      SELECT coalesce(td.approval_levels,3) INTO maxlvl FROM public.task_definitions td
        WHERE td.id=public.doc_task_def_of_code(pl->>'ref');
      IF maxlvl IS NOT NULL AND lvl>maxlvl THEN
        PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',jsonb_build_array(
          jsonb_build_object('path','/placements/'||idx||'/level','code','out_of_range','message','Level exceeds the task approval levels.'))));
      END IF;
    END IF;
    idx:=idx+1;
  END LOOP;
END $$;

-- Apply spec: preserve prior behaviour, write level/point/record_type.
CREATE OR REPLACE FUNCTION doc_apply_spec(p_id uuid, p_spec jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE pl jsonb; tdid uuid; sid uuid;
BEGIN
  PERFORM public.arc19_caller_check('doc_apply_spec');
  PERFORM public.doc_validate_placement_levels(p_spec);
  UPDATE public.document_types SET
    kind=(CASE WHEN p_spec->>'kind'='generated_form' THEN 'scanned_document' ELSE p_spec->>'kind' END)::public."DocKind",
    form_kind=CASE WHEN p_spec->>'kind'='generated_form' THEN p_spec->>'form_kind' ELSE NULL END,
    name_en=p_spec->>'name_en', name_ar=p_spec->>'name_ar',
    is_mandatory=coalesce((p_spec->>'mandatory')::boolean,true),
    condition_rule=CASE WHEN jsonb_typeof(p_spec->'condition_rule')='object' THEN p_spec->'condition_rule' ELSE NULL END,
    formats=ARRAY(SELECT jsonb_array_elements_text(p_spec->'formats')),
    max_size_mb=coalesce((p_spec->>'max_size_mb')::int,20), min_files=coalesce((p_spec->>'min_files')::int,1),
    max_files=(p_spec->>'max_files')::int,
    photo_rules=CASE WHEN jsonb_typeof(p_spec->'photo_rules')='object' THEN p_spec->'photo_rules' ELSE NULL END,
    has_expiry=coalesce((p_spec->>'expiry_tracked')::boolean,false),
    blank_form_file_id=(p_spec->>'blank_form_file_id')::uuid,
    is_active=coalesce((p_spec->>'is_active')::boolean,true), updated_at=now()
  WHERE id=p_id;
  DELETE FROM public.document_type_placements WHERE doc_type_id=p_id;
  FOR pl IN SELECT jsonb_array_elements(p_spec->'placements') LOOP
    IF pl->>'target'='task' THEN
      tdid:=public.doc_task_def_of_code(pl->>'ref');
      IF tdid IS NOT NULL THEN
        INSERT INTO public.document_type_placements(doc_type_id,kind,task_def_id,workflow_level,workflow_point)
        VALUES(p_id,'task',tdid,(pl->>'level')::integer,pl->>'point');
      END IF;
    ELSIF pl->>'target'='qc' THEN
      SELECT id INTO sid FROM public.snag_types WHERE code=pl->>'ref';
      IF sid IS NOT NULL THEN INSERT INTO public.document_type_placements(doc_type_id,kind,snag_type_id) VALUES(p_id,'qc',sid); END IF;
    ELSE
      INSERT INTO public.document_type_placements(doc_type_id,kind,register_key,record_type)
      VALUES(p_id,'register',pl->>'ref',pl->>'record_type');
    END IF;
  END LOOP;
END $$;

-- Slots are built per distinct level/point placement.
CREATE OR REPLACE FUNCTION doc_sync_task_slots_core(p_task uuid, p_true uuid[] DEFAULT ARRAY[]::uuid[], p_false uuid[] DEFAULT ARRAY[]::uuid[]) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t public.task_instances%ROWTYPE; tcode text; d record; made int:=0; ex record; nfiles int; snap_at timestamptz;
BEGIN
  PERFORM public.arc19_caller_check('doc_sync_task_slots_core');
  SELECT * INTO t FROM public.task_instances WHERE id=p_task;
  IF NOT FOUND OR t.state NOT IN ('open','entry') THEN RETURN 0; END IF;
  SELECT taken_at INTO snap_at FROM public.document_task_snapshots WHERE task_id=p_task;
  SELECT code INTO tcode FROM public.task_definitions WHERE id=t.task_def_id;
  FOR d IN
    SELECT DISTINCT dt.id, dt.condition_rule, v.id AS vid, v.is_mandatory, pl.workflow_level, pl.workflow_point
    FROM public.document_types dt
    JOIN public.document_type_versions v ON v.doc_type_id=dt.id AND v.version_no=dt.published_version
    JOIN public.document_type_placements pl ON pl.doc_type_id=dt.id AND pl.kind='task'
    JOIN public.task_definitions pd ON pd.id=pl.task_def_id AND pd.code=tcode
    WHERE dt.lib_managed AND dt.is_active AND dt.published_version>0
      AND (snap_at IS NULL OR EXISTS (SELECT 1 FROM public.document_type_versions pv WHERE pv.doc_type_id=dt.id AND (pv.published_at<=snap_at OR pv.apply_to='open_too')))
  LOOP
    IF d.condition_rule IS NULL OR d.id=ANY(p_true) THEN
      IF NOT EXISTS (SELECT 1 FROM public.document_slots s WHERE s.task_id=p_task AND s.doc_type_id=d.id
          AND coalesce(s.workflow_level,0)=coalesce(d.workflow_level,0) AND coalesce(s.workflow_point,'')=coalesce(d.workflow_point,'')) THEN
        INSERT INTO public.document_slots(task_id,site_id,region_id,doc_type_id,status,doc_type_version_id,workflow_level,workflow_point)
        VALUES(p_task,t.site_id,t.region_id,d.id,'missing',d.vid,d.workflow_level,d.workflow_point);
        made:=made+1;
      ELSIF d.condition_rule IS NOT NULL THEN
        FOR ex IN SELECT s.id FROM public.document_slots s WHERE s.task_id=p_task AND s.doc_type_id=d.id AND s.status::text='not_required'
            AND coalesce(s.workflow_level,0)=coalesce(d.workflow_level,0) AND coalesce(s.workflow_point,'')=coalesce(d.workflow_point,'') LOOP
          SELECT count(*) INTO nfiles FROM public.document_files f WHERE f.slot_id=ex.id AND f.is_current;
          UPDATE public.document_slots SET status=(CASE WHEN nfiles>0 THEN 'uploaded' ELSE 'missing' END)::public."DocStatus",updated_at=now() WHERE id=ex.id;
        END LOOP;
      END IF;
    ELSIF NOT EXISTS (SELECT 1 FROM public.document_slots s WHERE s.task_id=p_task AND s.doc_type_id=d.id
        AND coalesce(s.workflow_level,0)=coalesce(d.workflow_level,0) AND coalesce(s.workflow_point,'')=coalesce(d.workflow_point,'')) THEN
      INSERT INTO public.document_slots(task_id,site_id,region_id,doc_type_id,status,doc_type_version_id,workflow_level,workflow_point)
      VALUES(p_task,t.site_id,t.region_id,d.id,'not_required'::public."DocStatus",d.vid,d.workflow_level,d.workflow_point);
      made:=made+1;
    ELSIF d.id=ANY(p_false) THEN
      UPDATE public.document_slots s SET status='not_required'::public."DocStatus",updated_at=now()
      WHERE s.task_id=p_task AND s.doc_type_id=d.id AND s.status IN ('missing','rejected') AND NOT s.conditional_declared
        AND coalesce(s.workflow_level,0)=coalesce(d.workflow_level,0) AND coalesce(s.workflow_point,'')=coalesce(d.workflow_point,'')
        AND NOT EXISTS (SELECT 1 FROM public.document_files f WHERE f.slot_id=s.id AND f.is_current);
    END IF;
  END LOOP;
  INSERT INTO public.document_task_snapshots(task_id) VALUES(p_task) ON CONFLICT DO NOTHING;
  RETURN made;
END $$;

CREATE OR REPLACE FUNCTION wf_missing_slots_at_level(p_task uuid, p_level integer, p_point text DEFAULT NULL) RETURNS text[]
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r text[]; reg int;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT region_id INTO reg FROM public.task_instances WHERE id=p_task;
  IF reg IS NULL OR NOT public.app_region_check(reg) THEN RETURN ARRAY[]::text[]; END IF;
  PERFORM public.doc_sync_task_slots_core(p_task);
  SELECT coalesce(array_agg(DISTINCT x.code ORDER BY x.code),ARRAY[]::text[]) INTO r FROM (
    SELECT dt.code FROM public.document_slots s
      JOIN public.document_types dt ON dt.id=s.doc_type_id
      LEFT JOIN public.document_type_versions v ON v.id=s.doc_type_version_id
    WHERE s.task_id=p_task AND s.status::text IN ('missing','rejected') AND coalesce(v.is_mandatory,dt.is_mandatory)
      AND (s.workflow_level IS NULL OR s.workflow_level<=greatest(coalesce(p_level,1),1))
      AND (p_point IS NULL OR s.workflow_point IS NULL OR s.workflow_point=p_point
           OR (p_point='submit' AND s.workflow_point='entry'))
    UNION
    SELECT dt.code FROM public.task_instances t
      JOIN public.document_type_placements pl ON pl.task_def_id=t.task_def_id AND pl.kind='task'
      JOIN public.document_types dt ON dt.id=pl.doc_type_id AND dt.is_active AND dt.is_mandatory AND NOT dt.lib_managed
    WHERE t.id=p_task
      AND (pl.workflow_level IS NULL OR pl.workflow_level<=greatest(coalesce(p_level,1),1))
      AND (p_point IS NULL OR pl.workflow_point IS NULL OR pl.workflow_point=p_point
           OR (p_point='submit' AND pl.workflow_point='entry'))
      AND NOT EXISTS (SELECT 1 FROM public.document_slots s WHERE s.task_id=t.id AND s.doc_type_id=dt.id AND s.status IN ('uploaded','in_review','approved'))
      AND (dt.condition_rule IS NULL OR EXISTS (SELECT 1 FROM public.document_slots s WHERE s.task_id=t.id AND s.doc_type_id=dt.id))
  ) x;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION wf_missing_slots(p_task uuid) RETURNS text[]
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE lvl int; pt text;
BEGIN
  SELECT greatest(coalesce(current_level,1),1) INTO lvl FROM public.task_instances WHERE id=p_task;
  pt := CASE coalesce(lvl,1) WHEN 1 THEN 'submit' WHEN 2 THEN 'review' ELSE 'approve' END;
  RETURN public.wf_missing_slots_at_level(p_task, coalesce(lvl,1), pt);
END $$;

DO $$
DECLARE f text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_app') THEN
    FOREACH f IN ARRAY ARRAY['document_library_delete_settings_json()',
      'admin_set_document_library_delete_settings(jsonb,text,integer)',
      'document_library_delete_impact(uuid)','admin_delete_document_type(uuid,text)',
      'wf_missing_slots_at_level(uuid,integer,text)'] LOOP
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app',f);
    END LOOP;
    REVOKE ALL ON FUNCTION public.doc_validate_placement_levels(jsonb) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.document_library_delete_seed() FROM PUBLIC;
  END IF;
END $$;
