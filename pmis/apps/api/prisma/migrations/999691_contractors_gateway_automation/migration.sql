-- Migration 999691: contractors/vendors gateway automation + settings (carrier 3).
-- Additive. Mirror: db/sql/999691_contractors_gateway_automation.sql (kept identical).
--
-- WHAT. The gateway's complete settings set, declared once in settings_registry
-- (9639) and written only through the one settings-engine door (9640,
-- admin_save_setting: System Admin, reason, step-up, audit). Every switch ships
-- OFF / manual: the gateway does not fire, freeze, revoke or route until an
-- admin activates portal.enabled in Settings. Automation itself reuses the one
-- orchestration intake/outbox (4297/4298 automation_emit_event: canonical
-- dedupe, echo collapse, ordering, retry, dead-letter) and the existing
-- Automation Tower scan (99962) for reminder/escalation evaluation — this
-- migration adds NO queue, NO cron and NO second settings store.
--
-- ROUTING ROLE. Sensitive gateway work routes to QA_ASSURANCE, which did not
-- exist as a role preset; it is seeded here (data_entry profile, no assignment,
-- nobody's rights change) and its code is locked like FIN_ADVISOR (1221)
-- because platform rules now name it. QC_GENERAL, CW_TL, TE_TL, FIN_ADVISOR
-- and PM already exist and are untouched.
--
-- Data reset: settings + registry rows keep their classification; the role is
-- configuration. Nothing is deleted.

INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('portal.enabled', 'false'::jsonb, 'Contractors/vendors gateway master switch. OFF until an admin activates it.', now()),
  ('portal.unlock_trigger', '"manual"'::jsonb, 'What unlocks a locked portal account: manual, po_issued or ipc_paid.', now()),
  ('portal.auto_freeze_on_po_close', 'false'::jsonb, 'Freeze portal access automatically when the PO closes. OFF by default.', now()),
  ('portal.auto_revoke_when_no_active_po', 'false'::jsonb, 'Revoke portal access automatically when no active PO remains. OFF by default.', now()),
  ('portal.require_gps_for_qc_photos', 'false'::jsonb, 'Require GPS coordinates on QC photos uploaded through the portal. OFF by default.', now()),
  ('portal.access_expiry_alert_days', '0'::jsonb, 'Days before portal access expiry to alert; 0 disables the alert.', now()),
  ('portal.reminder_days_before_due', '3'::jsonb, 'Days before an assignment due date to remind.', now()),
  ('portal.escalation_days_after_due', '7'::jsonb, 'Overdue days after which the reminder escalates to the PM.', now()),
  ('portal.rejection_requires_reason', 'true'::jsonb, 'A submission rejection must carry a reason and reopens a new version.', now()),
  ('portal.sensitive_requires_qa', 'true'::jsonb, 'Sensitive gateway work routes to QA_ASSURANCE instead of the specialization route.', now())
ON CONFLICT (key) DO NOTHING;

-- QA_ASSURANCE role preset (1221 pattern): seeded, unassigned, least privilege.
INSERT INTO public.roles (code, name_en, name_ar, description_en, description_ar, team, default_profile_id, default_all_regions, default_all_modules, can_hold_matrix_levels, sort)
SELECT 'QA_ASSURANCE', 'QA Assurance', 'ضمان الجودة',
       'Reviews sensitive contractors/vendors gateway work (safety, energisation, acceptance of record) routed by the gateway automation.',
       'يراجع أعمال بوابة المقاولين الحساسة (السلامة والتشغيل والقبول الرسمي) الموجّهة من أتمتة البوابة.',
       'none'::"TeamKind", (SELECT id FROM public.permission_profiles WHERE code = 'data_entry'), false, false, true, 530
WHERE EXISTS (SELECT 1 FROM public.permission_profiles WHERE code = 'data_entry')
ON CONFLICT (code) DO NOTHING;

-- The platform now names QA_ASSURANCE in its routing rules, so its code is
-- locked with the other platform-named codes (0500/1221 list, QA_ASSURANCE added).
CREATE OR REPLACE FUNCTION role_code_protected(p text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT p = ANY (ARRAY['PM','RFD_ACQ_TL','CW_TL','TE_TL','INV_SUP','PROJ_SUPPORT','MANAGEMENT','RF_ENG','MW_ENG','ACQ_TEAM','POWER_ENG',
    'GECOL_TEAM','HLC_TEAM','SITE_ENG_CW','SITE_ENG_TE','HOTO_ENG','PROC_TEAM','QC_GENERAL','FLEET_DISPATCHER','FIN_OFFICER','FIN_ADVISOR','QA_ASSURANCE'])
$$;

-- Registry declarations (9639): one row per key, complete seed default, global
-- scope, the settings-engine owner door, its screen and where-used consumers.
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    EXECUTE $reg$
SELECT set_config('app.region_ids', '*', true);
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('portal.enabled', 'contractors', 'bool', 'false'::jsonb, 'admin_save_setting', '/settings/contractors/gateway', 'Contractors/vendors gateway master switch. OFF until an admin activates it.', 'contractors gateway carrier 3 (999691)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"toggle","section":"contractors/gateway","label_en":"Gateway enabled","label_ar":"تفعيل البوابة","order":10}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"api","route":"contractors/gateway-automation","en":"Gateway automation emit + planning","ar":"أتمتة البوابة"}]'::jsonb),
  ('portal.unlock_trigger', 'contractors', 'text', '"manual"'::jsonb, 'admin_save_setting', '/settings/contractors/gateway', 'What unlocks a locked portal account: manual, po_issued or ipc_paid.', 'contractors gateway carrier 3 (999691)', now(), ARRAY['global'], '{"enum":["manual","po_issued","ipc_paid"]}'::jsonb, '{"control":"select","section":"contractors/gateway","label_en":"Unlock trigger","label_ar":"محفز فتح القفل","order":20}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"api","route":"contractors/gateway-automation","en":"Portal lock/unlock automation","ar":"قفل وفتح البوابة"}]'::jsonb),
  ('portal.auto_freeze_on_po_close', 'contractors', 'bool', 'false'::jsonb, 'admin_save_setting', '/settings/contractors/gateway', 'Freeze portal access automatically when the PO closes. OFF by default.', 'contractors gateway carrier 3 (999691)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"toggle","section":"contractors/gateway","label_en":"Auto-freeze on PO close","label_ar":"تجميد تلقائي عند إغلاق أمر الشراء","order":30}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"api","route":"contractors/gateway-automation","en":"Portal access lifecycle","ar":"دورة وصول البوابة"}]'::jsonb),
  ('portal.auto_revoke_when_no_active_po', 'contractors', 'bool', 'false'::jsonb, 'admin_save_setting', '/settings/contractors/gateway', 'Revoke portal access automatically when no active PO remains. OFF by default.', 'contractors gateway carrier 3 (999691)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"toggle","section":"contractors/gateway","label_en":"Auto-revoke with no active PO","label_ar":"إلغاء تلقائي بلا أمر شراء نشط","order":40}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"api","route":"contractors/gateway-automation","en":"Portal access lifecycle","ar":"دورة وصول البوابة"}]'::jsonb),
  ('portal.require_gps_for_qc_photos', 'contractors', 'bool', 'false'::jsonb, 'admin_save_setting', '/settings/contractors/gateway', 'Require GPS coordinates on QC photos uploaded through the portal. OFF by default.', 'contractors gateway carrier 3 (999691)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"toggle","section":"contractors/gateway","label_en":"Require GPS for QC photos","label_ar":"اشتراط GPS لصور الجودة","order":50}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"api","route":"contractors/gateway-automation","en":"QC photo acceptance guard","ar":"حارس قبول صور الجودة"}]'::jsonb),
  ('portal.access_expiry_alert_days', 'contractors', 'int', '0'::jsonb, 'admin_save_setting', '/settings/contractors/gateway', 'Days before portal access expiry to alert; 0 disables the alert.', 'contractors gateway carrier 3 (999691)', now(), ARRAY['global'], '{"min":0,"max":90}'::jsonb, '{"control":"number","section":"contractors/gateway","label_en":"Access expiry alert (days)","label_ar":"تنبيه انتهاء الوصول (أيام)","order":60}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"api","route":"contractors/gateway-automation","en":"Access expiry reminder planning","ar":"تخطيط تنبيه انتهاء الوصول"}]'::jsonb),
  ('portal.reminder_days_before_due', 'contractors', 'int', '3'::jsonb, 'admin_save_setting', '/settings/contractors/gateway', 'Days before an assignment due date to remind.', 'contractors gateway carrier 3 (999691)', now(), ARRAY['global'], '{"min":0,"max":30}'::jsonb, '{"control":"number","section":"contractors/gateway","label_en":"Reminder before due (days)","label_ar":"تذكير قبل الاستحقاق (أيام)","order":70}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"api","route":"contractors/gateway-automation","en":"Due reminder planning","ar":"تخطيط تذكير الاستحقاق"}]'::jsonb),
  ('portal.escalation_days_after_due', 'contractors', 'int', '7'::jsonb, 'admin_save_setting', '/settings/contractors/gateway', 'Overdue days after which the reminder escalates to the PM.', 'contractors gateway carrier 3 (999691)', now(), ARRAY['global'], '{"min":1,"max":90}'::jsonb, '{"control":"number","section":"contractors/gateway","label_en":"Escalation after due (days)","label_ar":"تصعيد بعد الاستحقاق (أيام)","order":80}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"api","route":"contractors/gateway-automation","en":"Overdue escalation planning","ar":"تخطيط تصعيد التأخر"}]'::jsonb),
  ('portal.rejection_requires_reason', 'contractors', 'bool', 'true'::jsonb, 'admin_save_setting', '/settings/contractors/gateway', 'A submission rejection must carry a reason and reopens a new version.', 'contractors gateway carrier 3 (999691)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"toggle","section":"contractors/gateway","label_en":"Rejection requires reason","label_ar":"الرفض يتطلب سببًا","order":90}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"api","route":"contractors/gateway-automation","en":"Rejection loop","ar":"حلقة الرفض"}]'::jsonb),
  ('portal.sensitive_requires_qa', 'contractors', 'bool', 'true'::jsonb, 'admin_save_setting', '/settings/contractors/gateway', 'Sensitive gateway work routes to QA_ASSURANCE instead of the specialization route.', 'contractors gateway carrier 3 (999691)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"toggle","section":"contractors/gateway","label_en":"Sensitive work to QA","label_ar":"الحساس إلى ضمان الجودة","order":100}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"api","route":"contractors/gateway-automation","en":"Sensitive routing","ar":"توجيه الحساس"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
    $reg$;
  END IF;
END $$;
