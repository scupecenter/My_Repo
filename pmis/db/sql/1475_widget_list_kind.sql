-- 1475_widget_list_kind (R2-5 follow-up): the widget library gets the "list" kind (the latest matching records of a register, newest first).
-- The setting dashboard.custom_widgets keeps its shape; the chart list of an item widens from none|bar|donut to none|bar|donut|list.
-- admin_save_custom_widgets() is patched IN PLACE and idempotently (never rebuilt from an old base). No table, no permission change.
-- Mirror: db/sql/1475_widget_list_kind.sql (kept identical to prisma/migrations/1475_widget_list_kind/migration.sql).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  old_list text := '''none'', ''bar'', ''donut'') THEN';
  new_list text := '''none'', ''bar'', ''donut'', ''list'') THEN';
  old_msg text := 'none, bar or donut.';
  new_msg text := 'none, bar, donut or list.';
BEGIN
  def := pg_get_functiondef('public.admin_save_custom_widgets(jsonb,text,integer)'::regprocedure);
  IF position('''list'') THEN' IN def) = 0 THEN
    IF position(old_list IN def) = 0 THEN RAISE EXCEPTION 'admin_save_custom_widgets() has no chart list to patch'; END IF;
    EXECUTE replace(replace(def, old_list, new_list), old_msg, new_msg);
  END IF;
END $$;

DO $$
BEGIN
  ALTER FUNCTION admin_save_custom_widgets(jsonb, text, integer) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION admin_save_custom_widgets(jsonb, text, integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION admin_save_custom_widgets(jsonb, text, integer) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT EXECUTE ON FUNCTION admin_save_custom_widgets(jsonb, text, integer) TO pmis_app; END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('widget_list_kind_applied', 'workflow', NULL,
        jsonb_build_object('dashboard.custom_widgets', 'chart list added'),
        'The dashboard widget library gets the list kind (migration 1475, R2-5 follow-up).');
