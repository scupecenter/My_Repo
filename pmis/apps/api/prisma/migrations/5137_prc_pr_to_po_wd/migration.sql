-- 5137_prc_pr_to_po_wd (AUD-RG-PRC-PR-TO-PO-WD): PR to PO in working days on an approved order row (stories-registers RG-PRC).
-- Derived and read only: the API computes it on read with cal_workdays_between (the default calendar, Settings > Calendars) from the typed PR Date and PO / WO Date of an
-- approved order; nothing is stored, nothing can be typed, no permission or default changes. A negative value means the PO / WO date is before the PR date.
-- Mirror: db/sql/5137_prc_pr_to_po_wd.sql (identical to this file). Additive and idempotent.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('procurement', 'pr_to_po_wd', 'PR to PO (working days)', 'من طلب الشراء إلى أمر الشراء (أيام عمل)', 'number', false, false, true, NULL, true, 'Order', 85, NULL)
ON CONFLICT (register_key, code) DO NOTHING;
