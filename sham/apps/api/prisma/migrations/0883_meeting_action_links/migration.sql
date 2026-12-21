-- 0883_meeting_action_links: a meeting action item can name the issue or the risk it belongs to, next to its task (F3, B-062).
-- Mirror: db/sql/883_meeting_action_links.sql (kept identical to prisma/migrations/0883_meeting_action_links/migration.sql).
--
--   The action items of a meeting are the child list `action_items_list` of the Meetings register (0057). They already had a task link (column type
--   `task`). This adds two column types of the same kind, `issue` and `risk` (an id, checked at save: it must exist and be inside the caller's
--   regions; a risk can also be global), and the two columns `issue_id` and `risk_id` on the action items. Old rows keep their data (no link).
--   meeting_action_followup() lists, read only, the open actions whose linked task, issue or risk is already closed (the owner decides: nothing
--   is closed for the person); the migration prints their count as a NOTICE.
--   Additive: no new table (the reset plan is unchanged), no grant, permission or default change, nothing deleted. reg_clean_cell is patched in
--   place and the patch is safe to run twice.

DO $do$
DECLARE def text; patched text;
BEGIN
  def := pg_get_functiondef('public.reg_clean_cell(jsonb,jsonb)'::regprocedure);
  IF def LIKE '%WHEN ''issue'' THEN%' THEN RETURN; END IF;
  patched := regexp_replace(def,
    $re$ELSE\s+RETURN jsonb_build_object\('e', jsonb_build_array\('invalid', 'Unknown column type\.'\)\);$re$,
    $new$WHEN 'issue' THEN
      IF jsonb_typeof(v) <> 'string' OR t !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         OR NOT EXISTS (SELECT 1 FROM public.issues i WHERE i.id = t::uuid AND public.app_region_check(i.region_id)) THEN
        RETURN jsonb_build_object('e', jsonb_build_array('unknown_issue', 'Unknown issue, or an issue outside your regions.'));
      END IF;
      RETURN jsonb_build_object('v', lower(t));
    WHEN 'risk' THEN
      IF jsonb_typeof(v) <> 'string' OR t !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         OR NOT EXISTS (SELECT 1 FROM public.risks r WHERE r.id = t::uuid AND (r.is_global OR public.app_region_check(r.region_id))) THEN
        RETURN jsonb_build_object('e', jsonb_build_array('unknown_risk', 'Unknown risk, or a risk outside your regions.'));
      END IF;
      RETURN jsonb_build_object('v', lower(t));
    ELSE
      RETURN jsonb_build_object('e', jsonb_build_array('invalid', 'Unknown column type.'));$new$);
  IF patched = def THEN RAISE EXCEPTION 'reg_clean_cell: anchor not found'; END IF;
  EXECUTE patched;
END $do$;

UPDATE public.register_fields f
SET options = jsonb_set(f.options, '{columns}', (f.options -> 'columns') ||
      jsonb_build_array(
        jsonb_build_object('code', 'issue_id', 'label_en', 'Issue', 'label_ar', 'المشكلة', 'type', 'issue'),
        jsonb_build_object('code', 'risk_id',  'label_en', 'Risk',  'label_ar', 'الخطر',   'type', 'risk')))
WHERE f.register_key = 'meetings' AND f.code = 'action_items_list' AND jsonb_typeof(f.options -> 'columns') = 'array'
  AND NOT (f.options -> 'columns') @> '[{"code": "issue_id"}]'::jsonb;

CREATE OR REPLACE FUNCTION meeting_action_followup()
RETURNS TABLE (entity_id uuid, description text, link_kind text, link_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH cur AS (
    SELECT DISTINCT ON (r.entity_id) r.entity_id, r.data FROM public.register_records r
    WHERE r.register_key = 'meetings' AND r.state = 'approved' ORDER BY r.entity_id, r.version DESC
  ), a AS (
    SELECT c.entity_id, x ->> 'description' AS description, x FROM cur c, jsonb_array_elements(coalesce(c.data -> 'action_items_list', '[]'::jsonb)) x
    WHERE x ->> 'closed_date' IS NULL
  )
  SELECT a.entity_id, a.description, 'issue', (a.x ->> 'issue_id')::uuid FROM a JOIN public.issues i ON i.id::text = a.x ->> 'issue_id' WHERE i.status::text = 'closed'
  UNION ALL
  SELECT a.entity_id, a.description, 'risk', (a.x ->> 'risk_id')::uuid FROM a JOIN public.risks r ON r.id::text = a.x ->> 'risk_id' WHERE r.status::text = 'closed'
  UNION ALL
  SELECT a.entity_id, a.description, 'task', (a.x ->> 'task_id')::uuid FROM a JOIN public.task_instances t ON t.id::text = a.x ->> 'task_id' WHERE t.state::text = 'approved'
$$;
ALTER FUNCTION meeting_action_followup() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION meeting_action_followup() FROM PUBLIC;

DO $do$ BEGIN
  RAISE NOTICE 'meeting_action_followup: % open action(s) whose linked task, issue or risk is already closed', (SELECT count(*) FROM public.meeting_action_followup());
END $do$;
