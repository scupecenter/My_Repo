-- Risks and change control P1 fields (records review 2026-12-05, docs/plans/2026-12-05-risks-change-p1-fields.md). Additive data seeds; no table, no contract path.
-- Mirror: apps/api/prisma/migrations/4138_risks_change_p1_fields/migration.sql (byte-identical).
-- Risks: residual assessment, contingency, materialized-into reference. Change control: impact assessment, implementation, rollback, requester, document.
-- risks category/scope/response/status/trend and change_type/change_scope are already Settings lists (056) - nothing to convert.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('risks', 'residual_probability',  'Residual Probability (1-5)', 'الاحتمالية المتبقية (1-5)', 'number', false, false, false, NULL, false, 'Assessment',      77,  NULL),
  ('risks', 'residual_impact',       'Residual Impact (1-5)',      'التأثير المتبقي (1-5)',     'number', false, false, false, NULL, false, 'Assessment',      78,  NULL),
  ('risks', 'residual_score',        'Residual Risk Score',        'درجة المخاطرة المتبقية',    'number', false, false, false, NULL, false, 'Assessment',      79,  NULL),
  ('risks', 'contingency_cost',      'Contingency Cost (LYD)',     'كلفة الطوارئ (د.ل)',        'number', false, false, false, NULL, false, 'Response',        115, NULL),
  ('risks', 'contingency_time_days', 'Contingency Time (days)',    'وقت الطوارئ (أيام)',        'number', false, false, false, NULL, false, 'Response',        116, NULL),
  ('risks', 'materialized_record',   'Materialized Into',          'تحقق في سجل',               'text',   false, false, false, NULL, false, 'Tracking',        165, NULL),
  ('change_control', 'change_file',          'Change Document',        'مستند التغيير',         'file',   false, false, false, NULL, false, 'Change',          15,  NULL),
  ('change_control', 'requester',            'Requester',              'مقدم الطلب',            'user',   false, false, false, NULL, false, 'Request',         82,  NULL),
  ('change_control', 'cost_impact',          'Cost Impact (LYD)',      'التأثير على الكلفة (د.ل)', 'number', false, false, false, NULL, false, 'Values',       62,  NULL),
  ('change_control', 'schedule_impact_days', 'Schedule Impact (days)', 'التأثير على الجدول (أيام)', 'number', false, false, false, NULL, false, 'Values',   64,  NULL),
  ('change_control', 'scope_impact',         'Scope Impact',           'التأثير على النطاق',    'text',   false, false, false, NULL, false, 'Values',          66,  NULL),
  ('change_control', 'risk_impact',          'Risk Impact',            'التأثير على المخاطر',   'text',   false, false, false, NULL, false, 'Values',          68,  NULL),
  ('change_control', 'implementation_date',  'Implementation Date',    'تاريخ التنفيذ',         'date',   false, true,  false, NULL, false, 'Effective dates', 77,  NULL),
  ('change_control', 'implementer',          'Implementer',            'المنفذ',                'user',   false, false, false, NULL, false, 'Effective dates', 78,  NULL),
  ('change_control', 'verification_date',    'Verification Date',      'تاريخ التحقق',          'date',   false, true,  false, NULL, false, 'Effective dates', 79,  NULL),
  ('change_control', 'closure_date',         'Closure Date',           'تاريخ الإغلاق',         'date',   false, true,  false, NULL, false, 'Effective dates', 81,  NULL),
  ('change_control', 'rollback_plan',        'Rollback Plan',          'خطة التراجع',           'text',   false, false, false, NULL, false, 'Reason',          72,  NULL)
ON CONFLICT (register_key, code) DO NOTHING;

SELECT tpl_sync_all();
