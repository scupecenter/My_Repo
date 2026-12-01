-- 1606_su_comments: comments on weekly status updates (WH-29 item B; contract 0.15.1606).
-- Mirror: db/sql/1606_su_comments.sql (kept identical to prisma/migrations/1606_su_comments/migration.sql).
--
--   1. The write door su_add_comment(p_update, p_body, p_mentions): the update must be visible to the caller (the Sites
--      regions, as every read of status updates, X7); the comment lands in the shared comments table
--      (entity_type 'status_update', entity_id = the update, the update's region). A team-scoped update (no region)
--      takes no comments yet, exactly like a global register record. Mentions follow the same rule as register
--      comments: only people who can read the update (Sites view in its region) are mentioned and notified; anyone
--      else is dropped silently. Audited as status_update_comment.
--   2. The read needs no new door: the API reads the shared comments table (as register comments already do) behind
--      the same visibility check.
-- Reuses the comments table: no new table, column, RLS or role.
--
-- ┌─ GRANT BLOCK ────────────────────────────────────────────────────────────────────────────────────────────────
-- The EXECUTE grant to pmis_app on su_add_comment below is NOT one of the settings-door functions: it is held from
-- merge until the owner answers the per-grant question (asked by Main, recommendation yes). If the answer is no,
-- this block and the comment box of the status-updates page come out and comments stay read-only server-side.
-- └──────────────────────────────────────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION su_add_comment(p_update uuid, p_body text, p_mentions uuid[]) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); u public.status_updates%ROWTYPE; regs int[]; cid uuid; m uuid; done uuid[] := ARRAY[]::uuid[];
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO u FROM public.status_updates WHERE id = p_update;
  regs := public.wf_actor_regions('sites', 'view');
  IF NOT FOUND OR (regs IS NOT NULL AND (cardinality(regs) = 0 OR NOT (u.region_id IS NULL OR u.region_id = ANY (regs)))) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The status update does not exist or is not visible to you.'));
  END IF;
  IF u.region_id IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Comments on a team update (no region) are not supported yet.'));
  END IF;
  IF coalesce(btrim(p_body), '') = '' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The comment is empty.')); END IF;
  INSERT INTO public.comments (region_id, entity_type, entity_id, author_id, body) VALUES (u.region_id, 'status_update', u.id, actor, p_body) RETURNING id INTO cid;
  FOREACH m IN ARRAY coalesce(p_mentions, ARRAY[]::uuid[]) LOOP
    -- only people who can read the update (Sites view in its region) are mentioned and notified; anyone else is dropped silently
    IF m <> actor AND NOT (m = ANY (done)) AND public.x_user_can_read(m, 'sites', u.region_id) THEN
      INSERT INTO public.comment_mentions (comment_id, user_id) VALUES (cid, m) ON CONFLICT DO NOTHING;
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
        VALUES (m, 'in_app', 'mention', 'You were mentioned', 'Status update ' || to_char(u.week_start, 'YYYY-MM-DD') || ': ' || left(p_body, 200), '/status-updates?update=' || u.id::text);
      done := done || m;
    END IF;
  END LOOP;
  PERFORM public.log_audit_write('status_update_comment', 'status_update', p_update::text, NULL, jsonb_build_object('comment_id', cid, 'body', p_body, 'mentions', to_jsonb(done)), NULL);
  RETURN cid;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('su_comments_applied', 'workflow', NULL,
        jsonb_build_object('door', 'su_add_comment'),
        'Comments on weekly status updates (migration 1606, contract 0.15.1606).');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['su_add_comment(uuid,text,uuid[])'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  -- ┌─ GRANT BLOCK (held from merge until the owner's per-grant answer; see the header) ─────────────────────────
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION su_add_comment(uuid,text,uuid[]) TO pmis_app';
  END IF;
  -- └─ GRANT BLOCK ─────────────────────────────────────────────────────────────────────────────────────────────
END $$;
