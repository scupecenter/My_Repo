-- 4247_site_document_expiry_radar: links and relations gap 18, the expiry of site documents (document slots) is a source of the expiry radar.
-- Mirror: db/sql/4247_site_document_expiry_radar.sql (kept byte-identical).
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
  notify_add text := $q$    -- 4247 (gap 18): site documents. The entry `site_documents` reads document_slots.valid_to of approved slots whose type tracks expiry (document_types.has_expiry), active sites only.
    IF reg.register_key = 'site_documents' THEN
      IF reg.v ->> 'field' IS DISTINCT FROM 'valid_to' THEN CONTINUE; END IF;
      FOR wrec IN
        SELECT s.id, s.region_id, si.site_code, dt.name_en, s.valid_to AS dt,
               (SELECT f.uploaded_by FROM public.document_files f WHERE f.slot_id = s.id AND f.is_current AND f.withdrawn_at IS NULL ORDER BY f.uploaded_at DESC LIMIT 1) AS uploader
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
                 CASE WHEN days_left >= 0 THEN days_left::text || ' day(s) left (valid_to ' ELSE (-days_left)::text || ' day(s) ago (valid_to ' END || to_char(wrec.dt, 'YYYY-MM-DD') || '). Open the site documents to upload the renewed document.',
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
  cand_add text := $q$  -- 4247 (gap 18): the site documents source reads document_slots.valid_to; it has no register field row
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
