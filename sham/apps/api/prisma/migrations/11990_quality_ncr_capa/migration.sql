-- 11990_quality_ncr_capa: quality failure, NCR and CAPA effectiveness in the existing Quality register
-- (contract 0.15.11990, PLC-022/078/132). Mirror: db/sql/11990_quality_ncr_capa.sql (kept identical).
-- Additive only: fields on the existing quality register (record types qc/itp/snag/ncr already exist);
-- no new register, table, permission or grant. The chain is enforced by the register doors
-- (reinspect / ncr / capa-close) reading ui.features.quality_capa with its code seed.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('quality', 'Root cause', 'السبب الجذري', 90),
    ('quality', 'Corrective action', 'الإجراء التصحيحي والوقائي', 100),
    ('quality', 'Closure', 'الإغلاق والتحقق', 110)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
   AND NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
SELECT v.* FROM (VALUES
  ('quality', 'failure_event_key', 'Failure Event Key', 'مفتاح حدث الفشل', 'text', false, false, false, NULL::jsonb, false, 'Root cause', 905),
  ('quality', 'ncr_status', 'NCR Status', 'حالة عدم المطابقة', 'text', false, false, false, NULL::jsonb, true, 'Root cause', 910),
  ('quality', 'raised_date', 'Raised Date', 'تاريخ الرفع', 'date', false, true, false, NULL::jsonb, true, 'Root cause', 915),
  ('quality', 'root_cause', 'Root Cause', 'السبب الجذري', 'text', false, false, false, NULL::jsonb, false, 'Root cause', 920),
  ('quality', 'corrective_action', 'Corrective Action', 'الإجراء التصحيحي', 'text', false, false, false, NULL::jsonb, false, 'Corrective action', 1005),
  ('quality', 'preventive_action', 'Preventive Action', 'الإجراء الوقائي', 'text', false, false, false, NULL::jsonb, false, 'Corrective action', 1010),
  ('quality', 'action_owner', 'Action Owner', 'مسؤول الإجراء', 'user', false, false, false, NULL::jsonb, true, 'Corrective action', 1015),
  ('quality', 'due_date', 'Due Date (SLA)', 'تاريخ الاستحقاق', 'date', false, false, false, NULL::jsonb, true, 'Corrective action', 1020),
  ('quality', 'evidence_refs', 'Closure Evidence', 'أدلة الإغلاق', 'text', false, false, false, NULL::jsonb, false, 'Closure', 1105),
  ('quality', 'effectiveness_check', 'Effectiveness Check', 'فحص الفعالية', 'text', false, false, false, NULL::jsonb, false, 'Closure', 1110),
  ('quality', 'effectiveness_due_date', 'Effectiveness Due Date', 'تاريخ استحقاق فحص الفعالية', 'date', false, false, false, NULL::jsonb, true, 'Closure', 1115),
  ('quality', 'verification', 'Verification', 'التحقق', 'text', false, false, false, NULL::jsonb, false, 'Closure', 1120),
  ('quality', 'closed_date', 'Closed Date', 'تاريخ الإغلاق', 'date', false, true, false, NULL::jsonb, true, 'Closure', 1125)
) AS v(register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
ON CONFLICT (register_key, code) DO NOTHING;
