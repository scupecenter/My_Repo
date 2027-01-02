-- 202701021339_wh_field_note_links: a warehouse site document (a delivery note or a return note) can name the task and the snag it belongs to (WH-10).
-- Mirror: db/sql/202701021339_wh_field_note_links.sql (kept identical to prisma/migrations/202701021339_wh_field_note_links/migration.sql).
--
--   The link is two optional fields of the Warehouse register, the same pattern as 0181's procurement_order_id: typed once on the document, and read by
--   GET /entities/{kind}/{id}/related (0.15.904) so the document shows on the task's and the snag's related view. No new table and no stored link beyond
--   the record's own data. The document's own rules do not change: the workflow link (register_records.task_id, 0019 Q43) stays rule-set only, so a
--   manually linked task is never completed by the document's approval; no permission is widened and nothing is deleted.
--   The service layer checks that a named task or snag exists and belongs to the document's site (like the order rule `order_other_site` of 0320).
--   Additive: two register fields.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order) VALUES
  ('warehouse', 'task_id', 'Task', 'المهمة',  'text', false, false, false, NULL, false, 'Links', 80),
  ('warehouse', 'snag_id', 'Snag', 'الملاحظة', 'text', false, false, false, NULL, false, 'Links', 82)
ON CONFLICT (register_key, code) DO NOTHING;
