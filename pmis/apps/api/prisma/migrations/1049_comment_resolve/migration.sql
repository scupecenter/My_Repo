-- 1049_comment_resolve: resolving a comment thread (N-062). A thread was already closable (0346: comments.resolved_at / resolved_by, comment_set_resolved). This adds:
--   1. A notification: when someone other than the author of a thread's first comment resolves or reopens it, the author is told (kind mention, not governed by the
--      notification policy), only when that person can read the record. It reuses the 0833 setting comments.threads.notify_parent_author (Settings > Notifications > Comment threads).
--   2. ui.features section comment_resolve {collapse, open_only}: collapse = a resolved thread is shown collapsed to one line (default true); open_only = a list opens on the open threads only (default false).
-- comment_set_resolved keeps its signature and its bar (comment_visible: the bar to resolve is the bar to read and comment). No table, no column, no permission change.
-- ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and idempotently, so every section added by other migrations stays.
-- Mirror: apps/api/prisma/migrations/1049_comment_resolve/migration.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"field_pwa": {';
  seed_add text := '"comment_resolve": {"collapse": true, "open_only": false}, ';
  list_marker text := '''field_pwa'', ';
  list_add text := '''field_pwa'', ''comment_resolve'', ';
  block_marker text := '  s := p_sections -> ''field_pwa'';';
  block_add text := $blk$  s := p_sections -> 'comment_resolve';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/comment_resolve', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('collapse', 'open_only') THEN errs := errs || public.reg_err_item('/sections/comment_resolve/' || kk, 'unknown_key', 'Unknown key.');
        ELSIF jsonb_typeof(s -> kk) <> 'boolean' THEN errs := errs || public.reg_err_item('/sections/comment_resolve/' || kk, 'invalid', 'true or false.'); END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"comment_resolve"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/comment_resolve' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;

-- The thread author is told when another person resolves or reopens the thread (the same notification as a reply, 0833).
CREATE OR REPLACE FUNCTION public.comment_set_resolved(p_comment uuid, p_resolved boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid; c public.comments%ROWTYPE; was timestamptz; rid uuid; mod text; cfg jsonb := public.comment_threads_value(); ttl text;
BEGIN
  actor := public.comment_visible(p_comment);
  SELECT * INTO c FROM public.comments WHERE id = p_comment;
  was := c.resolved_at;
  UPDATE public.comments
     SET resolved_at = CASE WHEN p_resolved THEN now() ELSE NULL END,
         resolved_by = CASE WHEN p_resolved THEN actor ELSE NULL END
   WHERE id = p_comment;
  IF (was IS NOT NULL) = p_resolved OR c.author_id = actor OR NOT (cfg ->> 'notify_parent_author')::boolean THEN RETURN; END IF;
  ttl := CASE WHEN p_resolved THEN 'Your comment thread was resolved' ELSE 'Your comment thread was reopened' END;
  IF c.task_id IS NOT NULL THEN
    IF public.x_user_can_read(c.author_id, 'sites', c.region_id) THEN
      PERFORM public.wf_notify(c.author_id, 'mention', ttl, public.wf_label(c.task_id) || ': ' || left(c.body, 200), c.task_id);
    END IF;
  ELSIF c.entity_type = 'register_record' THEN
    SELECT r.id, public.reg_module(r.register_key) INTO rid, mod FROM public.register_records r WHERE r.entity_id = c.entity_id ORDER BY r.is_current DESC, r.version_no DESC LIMIT 1;
    IF rid IS NOT NULL AND mod IS NOT NULL AND public.x_user_can_read(c.author_id, mod, c.region_id) THEN
      PERFORM public.reg_notify(c.author_id, 'mention', ttl, public.reg_label(rid) || ': ' || left(c.body, 200), rid);
    END IF;
  END IF;
END $$;

DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION public.comment_set_resolved(uuid, boolean) OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.comment_set_resolved(uuid, boolean) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.comment_set_resolved(uuid, boolean) TO pmis_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.comment_set_resolved(uuid, boolean) TO pmis_app;
  END IF;
END $$;

-- audit line for the migration itself (the same table the audited writes use)
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('comment_resolve_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section comment_resolve added to ui.features'),
        'Resolving a comment thread notifies its author and the display is configurable in Settings (migration 1049, contract 0.15.1049).');
