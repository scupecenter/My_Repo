-- 7611_wh_summary_need_days (AUD-RG-WH-SUMMARY-SHORTFALL): the Need and Shortfall rows of the Warehouse stock summary read the planned sites of the next N days.
-- Mirror: db/sql/7611_wh_summary_need_days.sql (kept identical to prisma/migrations/7611_wh_summary_need_days/migration.sql).
-- One setting, editable in Settings, default 90 days (the same default as GET /warehouse/demand). No table, no role grant, no reset-plan change.
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('warehouse.summary_need_days', '90', 'Days ahead of planned site work that the Need and Shortfall columns of the Warehouse stock summary count (1 to 365).', now())
ON CONFLICT (key) DO NOTHING;
