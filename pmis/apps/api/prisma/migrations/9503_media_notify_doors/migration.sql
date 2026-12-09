-- 9503_media_notify_doors (tighten only): the door rule on media_notify_tick (0472 body in 3032), a definer function the application role can execute.
--   media_notify_tick: a signed-in person or the signed job (via = job with a job_name); a bare session is refused with insufficient_privilege.
--   The real caller signs: JobsService runs it inside the notification_policy job transaction (JobRunsService.run applies the job context).
--   media_notify_new_photo and media_notify_export_ready are trigger functions (not callable as functions, pmis_app already has no EXECUTE): their bodies stay unchanged
--   (a trigger fires in the writer's session, which may be an import or a maintenance session with no actor); EXECUTE is made explicit in app_grants.sql.
-- Same signatures, owners and result. Mirror: db/sql/9503_media_notify_doors.sql (byte-identical to prisma/migrations/9503_media_notify_doors/migration.sql).

CREATE OR REPLACE FUNCTION media_notify_tick() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; hrs integer; rep integer; n integer := 0; p record;
BEGIN
  -- door rule (9503, tighten only): a signed-in person or the signed job (via = job with a job_name); a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'media_notify_tick: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  cfg := public.media_gallery_cfg();
  IF coalesce((cfg ->> 'enabled')::boolean, false) IS NOT TRUE OR coalesce((cfg ->> 'notify_min_photos')::boolean, false) IS NOT TRUE THEN RETURN 0; END IF;
  hrs := coalesce((cfg ->> 'min_photos_after_hours')::integer, 24); rep := coalesce((cfg ->> 'min_photos_repeat_days')::integer, 7);
  FOR p IN (
    WITH late AS (
      SELECT s.id AS slot_id, s.site_id, s.region_id, s.task_id, s.register_entity_id, t.ball_in_court_user_id
      FROM public.document_slots s
      JOIN public.document_types dt ON dt.id = s.doc_type_id
      LEFT JOIN public.task_instances t ON t.id = s.task_id
      WHERE dt.kind::text = 'photo' AND dt.form_kind IS NULL AND dt.is_mandatory
        AND NOT (dt.code IN (SELECT jsonb_array_elements_text(cfg -> 'exclude_doc_codes')))
        AND s.status IN ('missing', 'uploaded', 'rejected')
        AND s.created_at < now() - make_interval(hours => hrs)
        AND (t.id IS NULL OR (NOT t.is_na AND t.state::text <> 'locked'))
        AND (SELECT count(*) FROM public.document_files f WHERE f.slot_id = s.id AND f.is_current AND f.withdrawn_at IS NULL AND f.mime_type LIKE 'image/%') < dt.min_files
    ), who AS (
      SELECT l.site_id, l.region_id, l.slot_id, l.ball_in_court_user_id AS uid FROM late l
      UNION
      SELECT l.site_id, l.region_id, l.slot_id, (SELECT r.created_by FROM public.register_records r WHERE r.entity_id = l.register_entity_id ORDER BY r.is_current DESC, r.version_no DESC LIMIT 1)
      FROM late l WHERE l.register_entity_id IS NOT NULL
      UNION
      SELECT l.site_id, l.region_id, l.slot_id, e.user_id FROM late l CROSS JOIN LATERAL public.notif_escalation_targets(l.region_id) e
    ), per AS (
      SELECT w.uid, w.site_id, w.region_id, count(DISTINCT w.slot_id)::int AS slots
      FROM who w JOIN public.users u ON u.id = w.uid AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
      WHERE w.uid IS NOT NULL AND public.wf_user_in_scope(w.uid, w.region_id)
      GROUP BY w.uid, w.site_id, w.region_id
    )
    SELECT pr.uid, pr.slots, si.site_code FROM per pr JOIN public.sites si ON si.id = pr.site_id
  ) LOOP
    IF public.notify_one(p.uid, 'system', 'Photos below the minimum at ' || p.site_code,
                         p.slots || ' photo slot(s) of this site have fewer photos than their minimum.', '/library/media?q=' || p.site_code,
                         NULL, NULL, NULL, 'title_window', make_interval(days => rep)) IS NOT NULL THEN
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END $$;
