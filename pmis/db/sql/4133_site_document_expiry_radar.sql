-- 4133_site_document_expiry_radar: links and relations gap 18, the expiry of site documents (document slots) is a source of the expiry radar.
-- Mirror: db/sql/4133_site_document_expiry_radar.sql (kept byte-identical).
--
-- Additive and OFF by default. No table, no column, no permission key.
--   * The document types were rechecked first: document_types.has_expiry ("expiry_tracked") is the per-type switch, and the slot date is document_slots.valid_to (the grid already shows
--     "expired" from it). Company documents (contractor side) keep their own alert (744) and are not touched.
--   * The setting expiry.radar gets the source `site_documents` (field valid_to) as a disabled entry. It reads approved slots of types with has_expiry, on active sites, one in-app notice per
--     slot, date and lead step (same title form, same dedupe, same per-source options: enabled, lead_days, repeat_days, overdue_days).
--   * Recipients: the person who uploaded the current file, when they are still active and in scope of the slot's region and the sites module; otherwise the System Admins. A new function
--     site_document_expiry_recipients() holds that rule. No right is created.
--   * expiry_radar_json() lists the source as a candidate and names it; admin_set_expiry_radar() accepts it (patched in place, idempotent).

SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION site_document_expiry_recipients(p_region integer, p_uploader uuid) RETURNS SETOF uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_uploader IS NOT NULL AND public.reg_user_in_scope(p_uploader, p_region, 'sites') THEN
    RETURN NEXT p_uploader;
    RETURN;
  END IF;
  RETURN QUERY SELECT x.id FROM public.users x
   WHERE x.status = 'active' AND x.deleted_at IS NULL AND NOT x.is_break_glass AND public.app_user_is_system_admin(x.id);
END $$;

DO $$
DECLARE
  def text;
  notify_marker text := $q$    FOR rec IN
      SELECT r.id, r.register_key, r.region_id$q$;
  notify_add text := $q$    -- 4133 (gap 18): site documents. The entry `site_documents` reads document_slots.valid_to of approved slots whose type tracks expiry (document_types.has_expiry), active sites only.
    IF reg.register_key = 'site_documents' THEN
      IF reg.v ->> 'field' IS DISTINCT FROM 'valid_to' THEN CONTINUE; END IF;
      FOR wrec IN
        SELECT s.id, s.region_id, si.site_code, dt.name_en, s.valid_to AS dt,
               (SELECT f.uploaded_by FROM public.document_files f WHERE f.slot_id = s.id AND f.is_current AND f.withdrawn_at IS NULL ORDER BY f.uploaded_at DESC LIMIT 1) AS uploader,
               (SELECT f.id FROM public.document_files f WHERE f.slot_id = s.id AND f.is_current AND f.withdrawn_at IS NULL ORDER BY f.uploaded_at DESC LIMIT 1) AS file_id
          FROM public.document_slots s
          JOIN public.document_types dt ON dt.id = s.doc_type_id AND dt.has_expiry
          JOIN public.sites si ON si.id = s.site_id AND si.is_active AND si.overall_status <> 'cancelled'
         WHERE s.status = 'approved' AND s.valid_to BETWEEN d - v_over AND d + leads[array_length(leads, 1)]
      LOOP
        days_left := wrec.dt - d;
        IF days_left >= 0 THEN
          tier := NULL;
          FOREACH lead IN ARRAY leads LOOP IF lead >= days_left THEN tier := lead; EXIT; END IF; END LOOP;
          IF tier IS NULL THEN CONTINUE; END IF;
          v_title := 'Expiry in ' || tier::text || ' days or less: ' || wrec.site_code || ' / ' || wrec.name_en || ' (' || to_char(wrec.dt, 'YYYY-MM-DD') || ')';
          IF v_rep > 0 AND days_left <= leads[1] THEN v_title := v_title || ' [reminder ' || (days_left / v_rep)::text || ']'; END IF;
        ELSE
          v_title := 'Expired: ' || wrec.site_code || ' / ' || wrec.name_en || ' (' || to_char(wrec.dt, 'YYYY-MM-DD') || ')';
        END IF;
        FOR u IN SELECT x AS user_id FROM public.site_document_expiry_recipients(wrec.region_id, wrec.uploader) x LOOP
          INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
          SELECT u.user_id, 'in_app', 'expiry_radar', v_title,
                 CASE WHEN days_left >= 0 THEN days_left::text || ' day(s) left (valid_to ' ELSE (-days_left)::text || ' day(s) ago (valid_to ' END || to_char(wrec.dt, 'YYYY-MM-DD') || '). Open the site documents to upload the renewed document.'
                 || CASE public.site_document_disposal_block_reason(wrec.id, wrec.file_id)
                      WHEN 'legal_hold' THEN ' Disposal is blocked by a legal hold: nothing is deleted.'
                      WHEN 'signed' THEN ' This is a signed copy: it is never disposed.'
                      ELSE '' END,
                 '/sites/' || (SELECT s2.site_id::text FROM public.document_slots s2 WHERE s2.id = wrec.id) || '?tab=documents'
          WHERE NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = u.user_id AND nt.kind = 'expiry_radar' AND nt.title = v_title);
          GET DIAGNOSTICS rows_n = ROW_COUNT;
          n := n + rows_n;
        END LOOP;
      END LOOP;
      CONTINUE;
    END IF;
$q$;
  name_en_old text := $q$CASE WHEN split_part(e.key, '#', 1) = 'warehouse' THEN 'Warehouse items' END$q$;
  name_en_new text := $q$CASE WHEN split_part(e.key, '#', 1) = 'warehouse' THEN 'Warehouse items' WHEN split_part(e.key, '#', 1) = 'site_documents' THEN 'Site documents' END$q$;
  name_ar_old text := $q$CASE WHEN split_part(e.key, '#', 1) = 'warehouse' THEN 'مواد المستودع' END$q$;
  name_ar_new text := $q$CASE WHEN split_part(e.key, '#', 1) = 'warehouse' THEN 'مواد المستودع' WHEN split_part(e.key, '#', 1) = 'site_documents' THEN 'مستندات المواقع' END$q$;
  lab_en_old text := $q$CASE WHEN split_part(e.key, '#', 1) = 'warehouse' AND e.value ->> 'field' = 'expiry_date' THEN 'Expiry date' END$q$;
  lab_en_new text := $q$CASE WHEN split_part(e.key, '#', 1) = 'warehouse' AND e.value ->> 'field' = 'expiry_date' THEN 'Expiry date' WHEN split_part(e.key, '#', 1) = 'site_documents' AND e.value ->> 'field' = 'valid_to' THEN 'Valid to' END$q$;
  lab_ar_old text := $q$CASE WHEN split_part(e.key, '#', 1) = 'warehouse' AND e.value ->> 'field' = 'expiry_date' THEN 'تاريخ الانتهاء' END$q$;
  lab_ar_new text := $q$CASE WHEN split_part(e.key, '#', 1) = 'warehouse' AND e.value ->> 'field' = 'expiry_date' THEN 'تاريخ الانتهاء' WHEN split_part(e.key, '#', 1) = 'site_documents' AND e.value ->> 'field' = 'valid_to' THEN 'صالح حتى' END$q$;
  cand_marker text := $q$  RETURN jsonb_build_object(
    'enabled', coalesce(CASE WHEN jsonb_typeof(s.value -> 'enabled')$q$;
  cand_add text := $q$  -- 4133 (gap 18): the site documents source reads document_slots.valid_to; it has no register field row
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(cands) c WHERE c ->> 'register_key' = 'site_documents') THEN
    cands := cands || jsonb_build_array(jsonb_build_object('register_key', 'site_documents', 'name_en', 'Site documents', 'name_ar', 'مستندات المواقع',
      'fields', jsonb_build_array(jsonb_build_object('code', 'valid_to', 'label_en', 'Valid to', 'label_ar', 'صالح حتى'))));
  END IF;
$q$;
  v_old1 text := $q$AND NOT (rk = 'warehouse' AND fld IS NOT DISTINCT FROM 'expiry_date'))$q$;
  v_new1 text := $q$AND NOT (rk = 'warehouse' AND fld IS NOT DISTINCT FROM 'expiry_date') AND NOT (rk = 'site_documents' AND fld IS NOT DISTINCT FROM 'valid_to'))$q$;
  v_old2 text := $q$AND NOT (rk = 'warehouse' AND fld = 'expiry_date'))$q$;
  v_new2 text := $q$AND NOT (rk = 'warehouse' AND fld = 'expiry_date') AND NOT (rk = 'site_documents' AND fld = 'valid_to'))$q$;
BEGIN
  def := pg_get_functiondef('public.expiry_radar_notify(date)'::regprocedure);
  IF position('''site_documents''' IN def) = 0 THEN
    IF position(notify_marker IN def) = 0 THEN RAISE EXCEPTION 'expiry_radar_notify() has no register branch to patch'; END IF;
    EXECUTE replace(def, notify_marker, notify_add || notify_marker);
  END IF;

  def := pg_get_functiondef('public.expiry_radar_json()'::regprocedure);
  IF position('''site_documents''' IN def) = 0 THEN
    IF position(name_en_old IN def) = 0 OR position(name_ar_old IN def) = 0 OR position(lab_en_old IN def) = 0 OR position(lab_ar_old IN def) = 0 OR position(cand_marker IN def) = 0 THEN
      RAISE EXCEPTION 'expiry_radar_json() text differs from the expected one';
    END IF;
    def := replace(def, name_en_old, name_en_new);
    def := replace(def, name_ar_old, name_ar_new);
    def := replace(def, lab_en_old, lab_en_new);
    def := replace(def, lab_ar_old, lab_ar_new);
    def := replace(def, cand_marker, cand_add || cand_marker);
    EXECUTE def;
  END IF;

  def := pg_get_functiondef('public.admin_set_expiry_radar(jsonb,text,integer)'::regprocedure);
  IF position('''site_documents''' IN def) = 0 THEN
    IF position(v_old1 IN def) = 0 OR position(v_old2 IN def) = 0 THEN RAISE EXCEPTION 'admin_set_expiry_radar() text differs from the expected one'; END IF;
    EXECUTE replace(replace(def, v_old1, v_new1), v_old2, v_new2);
  END IF;

  -- the entry, disabled, only when the radar setting exists and has no entry yet
  UPDATE public.settings
     SET value = jsonb_set(value, ARRAY['registers', 'site_documents'], jsonb_build_object('field', 'valid_to', 'lead_days', jsonb_build_array(30, 14, 7), 'enabled', false, 'recipients', 'matrix', 'repeat_days', 0, 'overdue_days', 0), true)
   WHERE key = 'expiry.radar' AND jsonb_typeof(value -> 'registers') = 'object' AND NOT (value -> 'registers' ? 'site_documents');

  ALTER FUNCTION site_document_expiry_recipients(integer, uuid) OWNER TO pmis_definer;
  ALTER FUNCTION expiry_radar_notify(date) OWNER TO pmis_definer;
  ALTER FUNCTION expiry_radar_json() OWNER TO pmis_definer;
  ALTER FUNCTION admin_set_expiry_radar(jsonb, text, integer) OWNER TO pmis_definer;
END $$;

DO $$
BEGIN
  REVOKE ALL ON FUNCTION site_document_expiry_recipients(integer, uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION site_document_expiry_recipients(integer, uuid) TO pmis_definer;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Trust item 13 (expiry half, reconciled with #1630 retention): expiry never deletes. An expired approved slot
-- becomes a disposal CANDIDATE (slot_id feeds the #1630 approval door); a legal hold overrides and a signed copy
-- is never disposed - both are shown as block_reason on the candidate and in the radar notice body.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION site_document_disposal_block_reason(p_slot uuid, p_file uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_site uuid;
BEGIN
  IF p_slot IS NULL THEN RETURN NULL; END IF;
  SELECT site_id INTO v_site FROM public.document_slots WHERE id = p_slot;
  IF (p_file IS NOT NULL AND public.doc_legal_hold_on_file(p_file, p_slot) IS NOT NULL)
     OR (v_site IS NOT NULL AND public.doc_legal_hold_on_site(v_site) IS NOT NULL) THEN
    RETURN 'legal_hold';
  END IF;
  IF p_file IS NOT NULL AND coalesce(public.doc_file_marked(p_file, 'signed'), false) THEN RETURN 'signed'; END IF;
  RETURN NULL;
END $$;

-- Expired candidates for the disposal-approval list (read only; execution stays with the retention door in #1630).
CREATE OR REPLACE FUNCTION site_document_expiry_candidates(p_as_of date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d date := coalesce(p_as_of, public.cal_today());
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'site document expiry: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('as_of', d, 'items', coalesce((
    SELECT jsonb_agg(item ORDER BY item ->> 'valid_to', item ->> 'site_code')
      FROM (
        SELECT jsonb_build_object(
                 'slot_id', s.id, 'file_id', f.id, 'site_id', s.site_id, 'site_code', si.site_code,
                 'region_id', s.region_id, 'doc_type_id', dt.id, 'doc_code', dt.code, 'doc_name_en', dt.name_en,
                 'valid_to', s.valid_to, 'days_overdue', (d - s.valid_to),
                 'block_reason', public.site_document_disposal_block_reason(s.id, f.id),
                 'disposal_eligible', public.site_document_disposal_block_reason(s.id, f.id) IS NULL) AS item
          FROM public.document_slots s
          JOIN public.document_types dt ON dt.id = s.doc_type_id AND dt.has_expiry
          JOIN public.sites si ON si.id = s.site_id AND si.is_active AND si.overall_status <> 'cancelled'
          LEFT JOIN LATERAL (SELECT x.id FROM public.document_files x
                              WHERE x.slot_id = s.id AND x.is_current AND x.withdrawn_at IS NULL
                              ORDER BY x.uploaded_at DESC, x.id DESC LIMIT 1) f ON true
         WHERE s.status = 'approved' AND s.valid_to IS NOT NULL AND s.valid_to < d
           AND public.app_region_read(s.is_global, s.region_id)
         ORDER BY s.valid_to, si.site_code
         LIMIT 200) rows), '[]'::jsonb));
END $$;

-- Trigger: a slot that becomes approved-and-expired (or its valid_to moves into the past) notifies the central
-- unit once (same title/dedupe as the radar, so the radar never repeats it), only while the source is enabled.
CREATE OR REPLACE FUNCTION site_document_expiry_trigger() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE enabled boolean; v_site_code text; v_name text; v_uploader uuid; v_file uuid; v_title text; u uuid;
BEGIN
  IF NEW.status::text <> 'approved' OR NEW.valid_to IS NULL OR NEW.valid_to >= public.cal_today() THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.document_types dt WHERE dt.id = NEW.doc_type_id AND dt.has_expiry) THEN RETURN NEW; END IF;
  SELECT coalesce((value #>> '{registers,site_documents,enabled}')::boolean, false) INTO enabled
    FROM public.settings WHERE key = 'expiry.radar';
  IF enabled IS NOT TRUE THEN RETURN NEW; END IF;
  SELECT si.site_code, dt.name_en INTO v_site_code, v_name
    FROM public.sites si, public.document_types dt WHERE si.id = NEW.site_id AND dt.id = NEW.doc_type_id;
  SELECT f.id, f.uploaded_by INTO v_file, v_uploader FROM public.document_files f
   WHERE f.slot_id = NEW.id AND f.is_current AND f.withdrawn_at IS NULL ORDER BY f.uploaded_at DESC, f.id DESC LIMIT 1;
  v_title := 'Expired: ' || v_site_code || ' / ' || v_name || ' (' || to_char(NEW.valid_to, 'YYYY-MM-DD') || ')';
  FOR u IN SELECT x FROM public.site_document_expiry_recipients(NEW.region_id, v_uploader) x LOOP
    PERFORM public.notify_one(u, 'expiry_radar', v_title,
      'This site document has expired. Open the site documents to upload the renewed document.'
      || CASE public.site_document_disposal_block_reason(NEW.id, v_file)
           WHEN 'legal_hold' THEN ' Disposal is blocked by a legal hold: nothing is deleted.'
           WHEN 'signed' THEN ' This is a signed copy: it is never disposed.'
           ELSE '' END,
      '/sites/' || NEW.site_id::text || '?tab=documents', NULL, NEW.region_id, NULL, 'title', NULL);
  END LOOP;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS site_document_expiry_notify ON public.document_slots;
CREATE TRIGGER site_document_expiry_notify AFTER INSERT OR UPDATE OF valid_to, status ON public.document_slots
  FOR EACH ROW EXECUTE FUNCTION site_document_expiry_trigger();

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['site_document_disposal_block_reason(uuid,uuid)',
                           'site_document_expiry_candidates(date)', 'site_document_expiry_trigger()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION site_document_expiry_candidates(date),
      site_document_disposal_block_reason(uuid, uuid) TO pmis_app;
  END IF;
END $$;
