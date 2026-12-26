import type { RegisterDefinition, RegisterField, RegisterKey, RegisterRecord, RegisterRecordStep, UserRef } from '@/api/types';

/** A date twenty days ahead of today, so the relative-date cell (item 15) shows in the seed whatever the day is. */
const REL_PLUS_20 = (() => { const d = new Date(); d.setDate(d.getDate() + 20); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();

/**
 * Mock register catalogue and seed rows (synthetic). Field codes, values, sections and required flags are the ones the API serves from
 * `register_fields` (migration 0019, `GET /registers`): the real server and this mock answer the same shapes.
 */
type FT = RegisterField['type'];
const opt = (values: string[]) => values.map((value) => ({ value, label_en: value }));
const F = (code: string, label_en: string, label_ar: string, type: FT, section: string, o: { required?: boolean; in_list?: boolean; read_only?: boolean; options?: string[]; prefill_from_last?: boolean } = {}): RegisterField => ({
  code, label_en, label_ar, type, section, required: !!o.required, read_only: !!o.read_only, in_list: !!o.in_list, is_custom: false, ...(o.options ? { options: opt(o.options) } : {}), ...(o.prefill_from_last ? { prefill_from_last: true } : {}),
});
const PERMIT_TYPES = ['City Council Permit', 'Civil Aviation Authority Permit', 'Security Clearance', 'Other Permit', 'Access - Survey', 'Access - CW', 'Access - TE', 'Access - Dismantle', 'Access - QC / Maintenance', 'PTW - CW', 'PTW - TE', 'PTW - Dismantle'];

const procurement: RegisterDefinition = {
  register_key: 'procurement', name_en: 'Procurement (PR / PO / WO)', name_ar: 'المشتريات (PR / PO / WO)', module_key: 'procurement', site_scoped: true, multiple_per_site: true, record_types: ['pr', 'po', 'wo'], approval_levels: 2,
  fields: [
    // Migration 0173: the flat 16-value scope list (owner design 2026-11-26); labels come from the ProcScope list.
    F('scope', 'Scope', 'النطاق', 'list', 'Site and scope', { required: true, in_list: true, options: ['CW', 'Tower Erection', 'Site Adaption', 'Grounding', 'CW Dismantle', 'TE Dismantle', 'TE Installation', 'STA', 'ST', 'GRID_POWER', 'OPTICAL_FIBER', 'Survey', 'Acquisition Visit', 'Inspection', 'Maintenance', 'Emergency'] }),
    F('delivery', 'Delivery', 'طريقة التنفيذ', 'list', 'Site and scope', { in_list: true, options: ['Outsourced', 'In-House', 'TE Vendor'] }),
    F('pr_no', 'PR No.', 'رقم طلب الشراء', 'text', 'Request', { in_list: true }), F('pr_date', 'PR Date', 'تاريخ طلب الشراء', 'date', 'Request', { in_list: true }),
    // migration 0042: the Optical fiber approval date of a scope-OPTICAL-FIBER request (the Optical fiber purchase request lives here, entered by the Optical fiber Team)
    F('optical_fiber_approval_date', 'Optical fiber Approval Date', 'تاريخ موافقة الألياف الضوئية', 'date', 'Request', { in_list: true }),
    F('po_wo_no', 'PO / WO No.', 'رقم أمر الشراء / العمل', 'text', 'Order', { in_list: true }), F('po_wo_date', 'PO / WO Date', 'تاريخ أمر الشراء / العمل', 'date', 'Order', { in_list: true }),
    F('team_id', 'Team', 'الفريق', 'text', 'Assignment'),
    F('order_status', 'Order Status', 'حالة الطلب', 'list', 'Status and remark', { required: true, in_list: true }),
    { ...F('receipt_pct', 'Received', 'نسبة الاستلام', 'number', 'Status and remark', { in_list: true }), type: 'percentage' as FT, is_custom: true },
    F('remark', 'Remark', 'ملاحظات', 'text', 'Status and remark'),
  ],
};
const grid_power: RegisterDefinition = {
  register_key: 'grid_power', name_en: 'Grid power', name_ar: 'كهرباء الشبكة الكهربائية', module_key: 'grid_power', site_scoped: true, multiple_per_site: false, approval_levels: 2,
  fields: [
    F('pr_no', 'Grid power PR No.', 'رقم طلب الشراء (الشبكة الكهربائية)', 'text', 'Request', { required: true, in_list: true }), F('request_date', 'Grid power Request Date', 'تاريخ طلب الشبكة الكهربائية', 'date', 'Request', { required: true, in_list: true }),
    F('contractor', 'Grid power Contractor', 'مقاول الشبكة الكهربائية', 'text', 'Request'),
    F('survey_date', 'Survey Date', 'تاريخ المسح', 'date', 'Survey and layout'), F('layout_received', 'Layout Received', 'استلام المخطط', 'date', 'Survey and layout'), F('layout_approved', 'Layout Approved', 'اعتماد المخطط', 'date', 'Survey and layout'),
    F('notice_date', 'Grid power Notice Date', 'تاريخ إشعار الشبكة الكهربائية', 'date', 'Notice and works'), F('mos_date', 'MOS Date', 'تاريخ MOS', 'date', 'Notice and works'),
    F('installation_finish', 'Installation Finish Date', 'تاريخ انتهاء التركيب', 'date', 'Notice and works', { in_list: true }),
    F('aat_acceptance_date', 'AAT Acceptance Date', 'تاريخ قبول AAT', 'date', 'Acceptance'), F('docs_approval_date', 'Grid power Docs Approval Date', 'تاريخ اعتماد مستندات الشبكة الكهربائية', 'date', 'Acceptance'),
    F('meter_no', 'Meter No.', 'رقم العداد', 'text', 'Meter and power-on'), F('power_on_date', 'Power-On Date (Meter Charging)', 'تاريخ التشغيل (شحن العداد)', 'date', 'Meter and power-on', { in_list: true }),
    F('billing_conversion_date', 'Billing Conversion Date', 'تاريخ تحويل الفوترة', 'date', 'Meter and power-on'),
    F('remark', 'Remark', 'ملاحظات', 'text', 'Remark', { prefill_from_last: true }),
  ],
};
// migration 0042: execution only, linked to the approved scope-OPTICAL-FIBER Procurement record (pr_no, optical_fiber_approval_date, procurement_record_id are filled by the server)
const optical_fiber: RegisterDefinition = {
  register_key: 'optical_fiber', name_en: 'Optical fiber', name_ar: 'الألياف الضوئية', module_key: 'optical_fiber', site_scoped: true, multiple_per_site: false, approval_levels: 2,
  fields: [
    F('pr_no', 'Optical fiber PR No.', 'رقم طلب شراء الألياف الضوئية', 'text', 'Purchase request', { in_list: true, read_only: true }),
    F('optical_fiber_approval_date', 'Optical fiber Approval Date', 'تاريخ موافقة الألياف الضوئية', 'date', 'Purchase request', { read_only: true }),
    F('procurement_record_id', 'Procurement record', 'سجل المشتريات', 'text', 'Purchase request', { read_only: true }),
    F('pr_exception', 'Emergency Exception (no approved PR)', 'استثناء طارئ (بدون طلب شراء معتمد)', 'yes_no', 'Purchase request'),
    F('pr_exception_reason', 'Emergency Exception Reason', 'سبب الاستثناء الطارئ', 'text', 'Purchase request'),
    F('fiber_uplink', 'Fiber Uplink (Exchange / Post)', 'وصلة الألياف (مقسم / عمود)', 'text', 'Status and team'),
    F('fiber_status', 'Fiber Status', 'حالة الألياف', 'list', 'Status and team', { in_list: true }), F('internal_fiber_team', 'Internal Fiber Team', 'فريق الألياف الداخلي', 'text', 'Status and team'),
    F('link_received_date', 'Link Received (handover from Optical fiber)', 'استلام الوصلة (تسليم من الألياف الضوئية)', 'date', 'Installation and test', { in_list: true }),
    F('installation_date', 'Installation Date', 'تاريخ التركيب', 'date', 'Installation and test', { in_list: true }), F('tx_link_tested_date', 'TX Link Tested Date', 'تاريخ فحص وصلة TX', 'date', 'Installation and test', { in_list: true }),
    F('in_service_date', 'In Service (operation)', 'دخول الخدمة (التشغيل)', 'date', 'In service', { in_list: true }),
    F('remark', 'Remark', 'ملاحظات', 'text', 'Remark'),
  ],
};
const permits: RegisterDefinition = {
  register_key: 'permits_hse', name_en: 'Permits & HSE', name_ar: 'التصاريح والسلامة', module_key: 'permits_hse', site_scoped: true, multiple_per_site: true, approval_levels: 2,
  fields: [
    F('permit_type', 'Permit type', 'نوع التصريح', 'list', 'Permit', { required: true, in_list: true, options: PERMIT_TYPES }),
    // migration 0054 (Q220, D220b): the stream of a purpose-based permit type, chosen by the person entering it
    { ...F('permit_stream', 'Stream (by purpose)', 'المسار (حسب الغرض)', 'list', 'Permit', { in_list: true }), options: [
      { value: 'CW', label_en: 'Civil Works (CW)', label_ar: 'الأعمال المدنية (CW)' }, { value: 'TE', label_en: 'Installation (TE)', label_ar: 'التركيب (TE)' },
      { value: 'ACQ', label_en: 'Acquisition / RF & Design', label_ar: 'الاستحواذ / التصميم' }, { value: 'OM', label_en: 'O&M', label_ar: 'التشغيل والصيانة' }] },
    F('applied_date', 'Applied / Requested', 'تاريخ التقديم', 'date', 'Permit'),
    { ...F('status', 'Status', 'الحالة', 'list', 'Permit', { required: true, in_list: true }), options: [
      { value: 'Applied', label_en: 'Applied', label_ar: 'مقدَّم', colour: '#d97706' }, { value: 'Approved', label_en: 'Approved', label_ar: 'معتمد', colour: '#15803d' },
      { value: 'Rejected', label_en: 'Rejected', label_ar: 'مرفوض', colour: '#b91c1c' }, { value: 'N/A', label_en: 'N/A', label_ar: 'لا ينطبق', colour: '#6b7280' }] },
    F('has_expiry', 'Has expiry date', 'له تاريخ انتهاء', 'yes_no', 'Validity', { in_list: true }), F('valid_from', 'Valid From', 'ساري من', 'date', 'Validity', { in_list: true }), F('valid_to', 'Valid To', 'ساري حتى', 'date', 'Validity', { in_list: true }),
    F('na_reason', 'N/A Reason', 'سبب عدم الانطباق', 'text', 'N/A'), F('na_approved_by', 'N/A Approved By', 'معتمد عدم الانطباق', 'text', 'N/A', { read_only: true }),
    F('jsa_tra', 'JSA / TRA', 'JSA / TRA', 'list', 'PTW checks'), F('toolbox_talk', 'Toolbox Talk', 'Toolbox Talk', 'list', 'PTW checks'), F('work_at_height', 'Work at Height', 'العمل على المرتفعات', 'list', 'PTW checks'),
    F('lifting_plan', 'Lifting Plan', 'خطة الرفع', 'list', 'PTW checks'), F('loto', 'LOTO', 'LOTO', 'list', 'PTW checks'), F('rescue_plan', 'Rescue Plan', 'خطة الإنقاذ', 'list', 'PTW checks'),
    F('stop_work', 'Stop Work', 'إيقاف العمل', 'yes_no', 'Stop work', { in_list: true }), F('stop_lifted_date', 'Stop Lifted Date', 'تاريخ رفع الإيقاف', 'date', 'Stop work'),
    F('remark', 'Remark', 'ملاحظات', 'text', 'Remark'),
  ],
};
// Dismantle (migration 0021): two parts per site, record types cw and te; fields and sections as seeded in register_fields.
const dismantle: RegisterDefinition = {
  register_key: 'dismantle', name_en: 'Dismantle', name_ar: 'الفك', module_key: 'dismantle', site_scoped: true, multiple_per_site: true, record_types: ['cw', 'te'], approval_levels: 2,
  fields: [
    F('rfd_date', 'RFD Date', 'تاريخ طلب الفك (RFD)', 'date', 'RFD', { required: true, in_list: true }),
    F('rfd_document_ref', 'RFD Document Reference', 'مرجع مستند طلب الفك', 'text', 'RFD'),
    F('dismantle_reason', 'Dismantle Reason', 'سبب الفك', 'list', 'Reason', { in_list: true, options: ['Swap', 'Relocation', 'Cancellation', 'Other'] }),
    // migration 0063 (Q114): the execution mode; outsourced work takes its contractor (FO / FT) from the chosen Procurement order
    F('execution_mode', 'Execution Mode', 'طريقة التنفيذ', 'list', 'Execution', { in_list: true, options: ['Outsourced', 'In-House'] }),
    F('procurement_order_id', 'Procurement Order', 'أمر المشتريات', 'text', 'Execution'),
    F('internal_team', 'Internal Team (In-House)', 'الفريق الداخلي المنفذ', 'text', 'Execution'),
    F('supervising_engineer', 'Supervising Engineer', 'مهندس الإشراف', 'user', 'Supervision and work'),
    F('work_start_date', 'Work Start Date', 'تاريخ بدء العمل', 'date', 'Supervision and work', { in_list: true }),
    F('work_end_date', 'Work End Date', 'تاريخ انتهاء العمل', 'date', 'Supervision and work', { in_list: true }),
    F('closing_rn_ref', 'Closing RN Reference', 'مرجع إيصال الإرجاع (RN)', 'text', 'Close'),
    F('closed', 'Part Closed', 'الجزء مغلق', 'yes_no', 'Close', { in_list: true }),
  ],
};
// The registers enabled by migration 0025 (contract 0.4.8): a few synthetic fields each; the form is built from them like any other register.
// rf_design and acquisition are served by the API but missing from the contract's RegisterKey enum (reported to tech-lead), hence the cast.
const more = (register_key: string, name_en: string, name_ar: string, module_key: string, site_scoped: boolean, record_types?: string[]): RegisterDefinition => ({
  register_key: register_key as RegisterDefinition['register_key'], name_en, name_ar, module_key, site_scoped, multiple_per_site: true, approval_levels: 2, ...(record_types ? { record_types } : {}),
  fields: [F('title', 'Title', 'العنوان', 'text', 'Details', { required: true, in_list: true }), F('remark', 'Remark', 'ملاحظات', 'text', 'Details')],
});
// Contract 0.12.5 (Q12, Q111, migration 0057): Meetings with the structured fields; the old free-text fields are read-only until converted.
// B14 (F12): the Quality fields the re-inspection copies and links (a subset of the real catalogue, none required here)
const quality: RegisterDefinition = (() => {
  const base = more('quality', 'Quality', 'الجودة', 'quality', true, ['qc', 'snag', 'itp', 'ncr']);
  return {
    ...base,
    fields: [
      ...base.fields,
      F('record_code', 'Record ID', 'رقم السجل', 'text', 'Record'), F('stage', 'Stage', 'المرحلة', 'text', 'Record'), F('activity', 'Activity', 'النشاط', 'text', 'Record'),
      F('point_type', 'Point Type', 'نوع النقطة', 'text', 'Record'), F('description', 'Description', 'الوصف', 'text', 'Description and severity'),
      F('severity', 'Severity', 'الخطورة', 'text', 'Description and severity'), F('result', 'Result', 'النتيجة', 'text', 'Result and closure'),
      F('linked_record', 'Linked Record ID', 'السجل المرتبط', 'text', 'Root cause'),
      F('failure_event_key', 'Failure Event Key', 'مفتاح حدث الفشل', 'text', 'Root cause'), F('ncr_status', 'NCR Status', 'حالة عدم المطابقة', 'text', 'Root cause', { in_list: true }),
      F('root_cause', 'Root Cause', 'السبب الجذري', 'text', 'Root cause'), F('corrective_action', 'Corrective Action', 'الإجراء التصحيحي', 'text', 'Corrective action'),
      F('preventive_action', 'Preventive Action', 'الإجراء الوقائي', 'text', 'Corrective action'), F('action_owner', 'Action Owner', 'مسؤول الإجراء', 'user', 'Corrective action', { in_list: true }),
      F('due_date', 'Due Date (SLA)', 'تاريخ الاستحقاق', 'date', 'Corrective action', { in_list: true }), F('evidence_refs', 'Closure Evidence', 'أدلة الإغلاق', 'text', 'Closure'),
      F('effectiveness_check', 'Effectiveness Check', 'فحص الفعالية', 'text', 'Closure'), F('effectiveness_due_date', 'Effectiveness Due Date', 'تاريخ استحقاق فحص الفعالية', 'date', 'Closure', { in_list: true }),
    ],
  };
})();
const ACTION_STATUS = { code: 'ActionStatus', status: 'pending' as const, critical: false, allow_other: false };
export const meetings: RegisterDefinition = {
  register_key: 'meetings', name_en: 'Meetings', name_ar: 'الاجتماعات', module_key: 'meetings', site_scoped: false, multiple_per_site: true, approval_levels: 2,
  fields: [
    F('meeting_date', 'Date', 'التاريخ', 'date', 'Meeting', { required: true, in_list: true }), F('title', 'Title', 'العنوان', 'text', 'Meeting', { required: true, in_list: true }),
    { ...F('meeting_type', 'Type', 'النوع', 'list', 'Meeting', { in_list: true }), list: { code: 'MeetingType', status: 'pending', critical: false, allow_other: true }, options: [] },
    F('organiser', 'Organiser', 'المنظم', 'user', 'Meeting', { in_list: true }),
    F('attendee_users', 'Attendees', 'الحضور', 'multi_user', 'Attendees and sites'), F('external_attendees', 'External attendees', 'الحضور من خارج النظام', 'text', 'Attendees and sites'),
    F('linked_site_ids', 'Linked sites', 'المواقع المرتبطة', 'multi_site', 'Attendees and sites'),
    F('minutes_file', 'Minutes file', 'ملف المحضر', 'file', 'Minutes'),
    { ...F('action_items_list', 'Action items', 'إجراءات المتابعة', 'child_list', 'Action items'), columns: [
      { code: 'description', label_en: 'Action', label_ar: 'الإجراء', type: 'text', required: true },
      { code: 'owner', label_en: 'Owner', label_ar: 'المسؤول', type: 'user', required: true },
      { code: 'due_date', label_en: 'Due date', label_ar: 'تاريخ الاستحقاق', type: 'date', required: true },
      { code: 'status', label_en: 'Status', label_ar: 'الحالة', type: 'list', required: true, list: ACTION_STATUS,
        options: [{ value: 'Open', label_en: 'Open', label_ar: 'مفتوح' }, { value: 'In Progress', label_en: 'In Progress', label_ar: 'قيد التنفيذ' }, { value: 'Done', label_en: 'Done', label_ar: 'منجز', groups: ['closed'] }, { value: 'Cancelled', label_en: 'Cancelled', label_ar: 'ملغى', groups: ['closed'] }] },
      { code: 'closed_date', label_en: 'Closed date', label_ar: 'تاريخ الإغلاق', type: 'date', required: false },
      { code: 'task_id', label_en: 'Task', label_ar: 'المهمة', type: 'task', required: false },
      { code: 'issue_id', label_en: 'Issue', label_ar: 'المشكلة', type: 'issue', required: false },
      { code: 'risk_id', label_en: 'Risk', label_ar: 'الخطر', type: 'risk', required: false },
    ] },
    F('attendees', 'Attendees (old text)', 'الحضور (نص قديم)', 'text', 'Old text (to convert)', { read_only: true }),
    F('linked_sites', 'Linked sites (old text)', 'المواقع (نص قديم)', 'text', 'Old text (to convert)', { read_only: true }),
    F('minutes_ref', 'Minutes (reference) (old text)', 'مرجع المحضر (نص قديم)', 'text', 'Old text (to convert)', { read_only: true }),
    F('action_items', 'Action items (old text)', 'الإجراءات (نص قديم)', 'text', 'Old text (to convert)', { read_only: true }),
    F('legacy_converted_at', 'Old text converted on', 'تاريخ تحويل النص القديم', 'date', 'Old text (to convert)', { read_only: true }),
  ],
};
// Plan 2026-11-07 (Q495-Q512): the Car Dispatcher (vehicles and bookings, not site-scoped) and the Financial Advances (advance, expense, settlement).
export const carDispatcher: RegisterDefinition = {
  register_key: 'car_dispatcher' as RegisterDefinition['register_key'], name_en: 'Car Dispatcher', name_ar: 'حجز وتوزيع السيارات', module_key: 'car_dispatcher', site_scoped: false, multiple_per_site: true, record_types: ['vehicle', 'booking'], approval_levels: 2,
  fields: [
    F('plate_no', 'Plate number', 'رقم اللوحة', 'text', 'Vehicle', { in_list: true }), F('vehicle_type', 'Vehicle type', 'نوع السيارة', 'text', 'Vehicle', { in_list: true }),
    F('model', 'Model', 'الطراز', 'text', 'Vehicle'), F('home_region', 'Home region', 'منطقة السيارة', 'text', 'Vehicle'),
    F('driver_name', 'Driver', 'السائق', 'text', 'Vehicle'), F('permit_expiry', 'Permit expiry', 'انتهاء التصريح', 'date', 'Vehicle'),
    F('insurance_expiry', 'Insurance expiry', 'انتهاء التأمين', 'date', 'Vehicle'),
    F('vehicle_status', 'Vehicle status', 'حالة السيارة', 'list', 'Vehicle', { in_list: true, options: ['available', 'under_maintenance', 'out_of_service'] }),
    F('from_date', 'From', 'من تاريخ', 'date', 'Booking', { in_list: true }), F('to_date', 'To', 'إلى تاريخ', 'date', 'Booking', { in_list: true }),
    F('required_type', 'Required type', 'النوع المطلوب', 'text', 'Booking'),
    F('booking_state', 'Booking state', 'حالة الحجز', 'list', 'Booking', { in_list: true, options: ['requested', 'waiting_vehicle', 'reserved', 'on_trip', 'returned', 'cancelled'] }),
    F('waiting_reason', 'Waiting reason', 'سبب الانتظار', 'text', 'Booking'),
  ],
};
// Contractors (0025, 0061): companies, teams and contracts, not site-scoped; each record type has fields of its own (the server refuses the others).
export const contractors: RegisterDefinition = {
  register_key: 'contractors', name_en: 'Contractors', name_ar: 'المقاولون', module_key: 'contractors', site_scoped: false, multiple_per_site: true, record_types: ['company', 'team', 'contract'], approval_levels: 2,
  fields: [
    F('contractor_name', 'Contractor', 'المقاول', 'text', 'Company', { in_list: true }), F('company_type', 'Company Type', 'نوع الشركة', 'text', 'Company', { in_list: true }),
    F('contract_ref', 'Contract Ref', 'مرجع العقد', 'text', 'Contract'), F('contract_start', 'Contract Start', 'بداية العقد', 'date', 'Contract'),
    F('contract_end', 'Contract End', 'نهاية العقد', 'date', 'Contract', { in_list: true }), F('contract_scopes', 'Contract Scopes', 'نطاقات العقد', 'text', 'Contract'),
    F('company_status', 'Status', 'الحالة', 'text', 'Contract', { in_list: true }), F('team_name', 'Team', 'الفريق', 'text', 'Teams', { in_list: true }),
    F('contractor', 'Contractor (of the team)', 'مقاول الفريق', 'text', 'Teams', { in_list: true }), F('specialization', 'Specialization', 'التخصص', 'text', 'Teams', { in_list: true }),
  ],
};
const financialAdvances: RegisterDefinition = {
  register_key: 'financial_advances' as RegisterDefinition['register_key'], name_en: 'Financial Advances', name_ar: 'العهد المالية', module_key: 'financial_advances', site_scoped: true, multiple_per_site: true, record_types: ['advance', 'expense', 'settlement'], approval_levels: 2,
  fields: [
    F('advance_scope', 'Scope', 'نوع العهدة', 'list', 'Advance', { in_list: true, options: ['individual', 'group'] }),
    F('requested_amount', 'Requested (LYD)', 'المطلوب (د.ل)', 'number', 'Advance', { in_list: true }), F('approved_amount', 'Approved (LYD)', 'المعتمد (د.ل)', 'number', 'Advance'),
    F('disbursed_amount', 'Disbursed (LYD)', 'المصروف (د.ل)', 'number', 'Advance'), F('disbursed_date', 'Disbursed on', 'تاريخ الصرف', 'date', 'Advance'),
    F('payment_ref', 'Payment reference', 'مرجع الدفع', 'text', 'Advance'),
    F('advance_state', 'Advance state', 'حالة العهدة', 'list', 'Advance', { in_list: true, options: ['requested', 'approved_for_disbursement', 'disbursed', 'settlement_in_progress', 'settled', 'closed', 'cancelled'] }),
    F('expense_date', 'Expense date', 'تاريخ المصروف', 'date', 'Expense'), F('amount', 'Amount (LYD)', 'المبلغ (د.ل)', 'number', 'Expense'),
    F('description', 'Description', 'الوصف', 'text', 'Expense'),
    F('returned_amount', 'Returned (LYD)', 'المرتجع (د.ل)', 'number', 'Settlement'), F('settlement_note', 'Settlement note', 'ملاحظة التسوية', 'text', 'Settlement'),
  ],
};
// Owner approval 2026-11-26 (C3, migration 0184): Lessons Learned, one register for the lessons of the project.
const lessonsLearned: RegisterDefinition = {
  register_key: 'lessons_learned', name_en: 'Lessons Learned', name_ar: 'الدروس المستفادة', module_key: 'lessons_learned', site_scoped: true, multiple_per_site: true, approval_levels: 2,
  fields: [
    F('lesson_date', 'Lesson Date', 'تاريخ الدرس', 'date', 'Lesson', { required: true, in_list: true }),
    F('title', 'Title', 'العنوان', 'text', 'Lesson', { required: true, in_list: true }),
    F('category', 'Category', 'الفئة', 'list', 'Lesson', { required: true, in_list: true, options: ['Safety', 'Quality', 'Schedule', 'Cost', 'Procurement', 'Design', 'Security', 'Other'] }),
    F('source', 'Source', 'المصدر', 'text', 'Lesson', { in_list: true }),
    F('description', 'What Happened', 'ما حدث', 'text', 'Lesson'),
    F('lesson', 'The Lesson', 'الدرس', 'text', 'Lesson', { required: true }),
    F('recommendation', 'Recommendation', 'التوصية', 'text', 'Follow-up'),
    F('applied_to', 'Applied To', 'طُبّق على', 'text', 'Follow-up', { in_list: true }),
    F('closed_date', 'Closed Date', 'تاريخ الإغلاق', 'date', 'Follow-up', { in_list: true }),
    F('remark', 'Remark', 'ملاحظات', 'text', 'Remark'),
  ],
};
// C4 (migration 0597): Tools & Equipment, with the custodian and the next calibration or inspection due date.
const toolsEquipment: RegisterDefinition = {
  register_key: 'tools_equipment', name_en: 'Tools & Equipment', name_ar: 'الأدوات والمعدات', module_key: 'tools_equipment', site_scoped: true, multiple_per_site: true, approval_levels: 2,
  fields: [
    F('equipment_no', 'Equipment No.', 'رقم المعدة', 'text', 'Equipment', { required: true, in_list: true }),
    F('name', 'Name', 'الاسم', 'text', 'Equipment', { required: true, in_list: true }),
    F('category', 'Category', 'الفئة', 'list', 'Equipment', { required: true, in_list: true, options: ['TestInstrument', 'HandTool', 'PowerTool', 'Generator', 'Lifting', 'Safety', 'Climbing', 'Other'] }),
    F('manufacturer', 'Manufacturer', 'الشركة المصنعة', 'text', 'Equipment'),
    F('model', 'Model', 'الطراز', 'text', 'Equipment'),
    F('serial_no', 'Serial No.', 'الرقم التسلسلي', 'text', 'Equipment', { in_list: true }),
    F('equipment_status', 'Status', 'الحالة', 'list', 'Equipment', { in_list: true, options: ['InUse', 'InStore', 'UnderRepair', 'Lost', 'Retired'] }),
    F('custodian', 'Custodian', 'المسؤول عن العهدة', 'user', 'Custody', { in_list: true }),
    F('custody_date', 'Custody Since', 'تاريخ التسليم', 'date', 'Custody'),
    F('due_kind', 'Due For', 'الاستحقاق لـ', 'list', 'Calibration and inspection', { in_list: true, options: ['Calibration', 'Inspection', 'Service'] }),
    F('last_checked_date', 'Last Calibrated or Inspected', 'تاريخ آخر معايرة أو فحص', 'date', 'Calibration and inspection'),
    F('next_due_date', 'Next Due Date', 'تاريخ الاستحقاق القادم', 'date', 'Calibration and inspection', { in_list: true }),
    F('certificate_no', 'Certificate No.', 'رقم الشهادة', 'text', 'Calibration and inspection'),
    F('gen_kva', 'Rated Power (kVA)', 'القدرة المقدرة (kVA)', 'number', 'Generator'),
    F('gen_fuel', 'Fuel Type', 'نوع الوقود', 'list', 'Generator', { options: ['Diesel', 'Petrol', 'Gas', 'Hybrid'] }),
    F('gen_run_hours', 'Run Hours', 'ساعات التشغيل', 'number', 'Generator', { in_list: true }),
    F('gen_fuel_pct', 'Fuel Level (%)', 'مستوى الوقود (%)', 'number', 'Generator'),
    F('gen_service_interval', 'Service Interval (hours)', 'فترة الصيانة (ساعات)', 'number', 'Generator'),
    F('gen_last_service_hours', 'Run Hours at Last Service', 'ساعات التشغيل عند آخر صيانة', 'number', 'Generator'),
    F('gen_next_service_date', 'Next Service Date', 'تاريخ الصيانة القادم', 'date', 'Generator'),
    F('remark', 'Remark', 'ملاحظات', 'text', 'Remark'),
  ],
};
// N-094 (migration 3830): SMS gateway connectors.
const smsConnectors: RegisterDefinition = {
  register_key: 'sms_connectors', name_en: 'SMS Connectors', name_ar: 'موصلات الرسائل النصية', module_key: 'sms_connectors', site_scoped: false, multiple_per_site: true, approval_levels: 2,
  fields: [
    F('provider', 'Provider', 'المزود', 'list', 'Gateway', { required: true, in_list: true, options: ['twilio', 'infobip', 'generic_http'] }),
    F('display_name', 'Display Name', 'الاسم الظاهر', 'text', 'Gateway', { required: true, in_list: true }),
    F('endpoint_url', 'Endpoint URL', 'رابط الخدمة', 'text', 'Gateway', { required: true }),
    F('sender_id', 'Sender ID', 'هوية المرسل', 'text', 'Gateway'),
    F('auth_env', 'Token env var', 'متغير بيئة الرمز', 'text', 'Secret reference'),
    F('enabled', 'Enabled', 'مفعّل', 'yes_no', 'Gateway', { in_list: true }),
    F('remark', 'Remark', 'ملاحظات', 'text', 'Remark'),
  ],
};
// N-094 (migration 3830): Google/Outlook calendar connectors.
const calendarConnectors: RegisterDefinition = {
  register_key: 'calendar_connectors', name_en: 'Calendar Connectors', name_ar: 'موصلات التقويم', module_key: 'calendar_connectors', site_scoped: false, multiple_per_site: true, approval_levels: 2,
  fields: [
    F('provider', 'Provider', 'المزود', 'list', 'Calendar', { required: true, in_list: true, options: ['google', 'outlook'] }),
    F('account_email', 'Account Email', 'بريد الحساب', 'text', 'Calendar', { required: true }),
    F('calendar_id', 'Calendar ID', 'معرف التقويم', 'text', 'Calendar', { required: true, in_list: true }),
    F('direction', 'Direction', 'الاتجاه', 'list', 'Calendar', { required: true, options: ['export', 'import', 'two_way'] }),
    F('content', 'Content', 'المحتوى', 'list', 'Calendar', { options: ['planned_work', 'leave', 'milestones'] }),
    F('auth_env', 'Token env var', 'متغير بيئة الرمز', 'text', 'Secret reference'),
    F('enabled', 'Enabled', 'مفعّل', 'yes_no', 'Calendar', { in_list: true }),
    F('remark', 'Remark', 'ملاحظات', 'text', 'Remark'),
  ],
};
// G-1 (migration 1130): Contract Quantities (BOQ).
const contractBoq: RegisterDefinition = {
  register_key: 'contract_boq', name_en: 'Contract Quantities (BOQ)', name_ar: 'كميات العقد (BOQ)', module_key: 'contract_boq', site_scoped: false, multiple_per_site: true, approval_levels: 2,
  fields: [
    F('boq_no', 'BOQ Line No.', 'رقم بند الكميات', 'text', 'Line', { required: true, in_list: true }),
    F('item_desc', 'Item', 'البند', 'text', 'Line', { required: true, in_list: true }),
    F('package', 'Package', 'الحزمة', 'list', 'Line', { required: true, in_list: true, options: ['Civil', 'Installation', 'Power', 'Fiber', 'Supply', 'Other'] }),
    F('site_type', 'Site Type', 'نوع الموقع', 'list', 'Line', { in_list: true, options: ['NewTower', 'ExistingTower', 'Rooftop', 'Indoor', 'Any'] }),
    F('contractor_record_id', 'Contractor', 'المقاول', 'text', 'Contract', { in_list: true }),
    F('contract_ref', 'Contract Ref.', 'مرجع العقد', 'text', 'Contract'),
    F('unit', 'Unit', 'الوحدة', 'list', 'Quantity', { required: true, in_list: true, options: ['pcs', 'set', 'm', 'm2', 'm3', 'kg', 'lot'] }),
    F('contract_qty', 'Contract Quantity', 'الكمية التعاقدية', 'number', 'Quantity', { required: true, in_list: true }),
    F('unit_price', 'Unit Price', 'سعر الوحدة', 'number', 'Quantity'),
    F('warehouse_item_id', 'Warehouse Item', 'صنف المخزن', 'text', 'Links'),
    F('procurement_record_id', 'Procurement Record', 'سجل المشتريات', 'text', 'Links'),
    F('remark', 'Remark', 'ملاحظات', 'text', 'Remark'),
  ],
};

// FT2-06 (migration 8260): Bids & Tenders.
const tenders: RegisterDefinition = {
  register_key: 'tenders', name_en: 'Bids & Tenders', name_ar: 'العطاءات والمناقصات', module_key: 'tenders', site_scoped: false, multiple_per_site: true, approval_levels: 2,
  fields: [
    F('tender_no', 'Tender No.', 'رقم العطاء', 'text', 'Tender', { required: true, in_list: true }),
    F('title', 'Title', 'العنوان', 'text', 'Tender', { required: true, in_list: true }),
    F('tender_type', 'Tender Type', 'نوع العطاء', 'list', 'Tender', { required: true, in_list: true, options: ['Open', 'Limited', 'Direct', 'Framework'] }),
    F('package', 'Package', 'الحزمة', 'list', 'Tender', { in_list: true }),
    F('status', 'Status', 'الحالة', 'list', 'Tender', { required: true, in_list: true, options: ['Draft', 'Issued', 'Evaluating', 'Awarded', 'Cancelled'] }),
    F('issue_date', 'Issue Date', 'تاريخ الإصدار', 'date', 'Dates', { in_list: true }),
    F('closing_date', 'Closing Date', 'تاريخ الإغلاق', 'date', 'Dates', { required: true, in_list: true }),
    F('evaluation_date', 'Evaluation Date', 'تاريخ التقييم', 'date', 'Dates'),
    F('estimated_value', 'Estimated Value', 'القيمة التقديرية', 'number', 'Bids'),
    F('invited_count', 'Bidders Invited', 'عدد المدعوين', 'number', 'Bids'),
    F('bids_received', 'Bids Received', 'العطاءات المستلمة', 'number', 'Bids', { in_list: true }),
    F('lowest_bid', 'Lowest Bid', 'أقل عطاء', 'number', 'Bids'),
    F('awarded_contractor_record_id', 'Awarded Contractor', 'المقاول المرسى عليه', 'text', 'Award', { in_list: true }),
    F('award_value', 'Award Value', 'قيمة الترسية', 'number', 'Award'),
    F('award_date', 'Award Date', 'تاريخ الترسية', 'date', 'Award'),
    F('procurement_record_id', 'Procurement Record', 'سجل المشتريات', 'text', 'Award'),
    F('remark', 'Remark', 'ملاحظات', 'text', 'Remark'),
  ],
};

// GR-4 (migration 1137): Warranty / DLP Tracker.
const warrantyDlp: RegisterDefinition = {
  register_key: 'warranty_dlp', name_en: 'Warranty / DLP Tracker', name_ar: 'متابعة الضمان وفترة العيوب', module_key: 'warranty_dlp', site_scoped: true, multiple_per_site: true, approval_levels: 2,
  fields: [
    F('warranty_kind', 'Kind', 'النوع', 'list', 'Period', { required: true, in_list: true, options: ['SiteDlp', 'Equipment'] }),
    F('serial_no', 'As-Built Serial', 'الرقم التسلسلي', 'text', 'Period', { in_list: true }),
    F('start_basis', 'Start Basis', 'أساس البداية', 'list', 'Period', { required: true, in_list: true, options: ['PAC', 'Install', 'OnAir'] }),
    F('start_date', 'Start (PAC)', 'تاريخ البداية', 'date', 'Period', { required: true, in_list: true }),
    F('months', 'Months', 'الأشهر', 'number', 'Period', { required: true, in_list: true }),
    F('end_date', 'End Date', 'تاريخ الانتهاء', 'date', 'Period', { in_list: true }),
    F('fac_date', 'FAC Date', 'تاريخ FAC', 'date', 'Period'),
    F('claim_status', 'Claim Status', 'حالة المطالبة', 'list', 'Claim', { in_list: true, options: ['None', 'Raised', 'Accepted', 'Rejected', 'Resolved'] }),
    F('claim_ref', 'Claim Reference', 'مرجع المطالبة', 'text', 'Claim'),
    F('claim_date', 'Claim Date', 'تاريخ المطالبة', 'date', 'Claim'),
    F('contractor_record_id', 'Contractor / Supplier', 'المقاول / المورد', 'text', 'Links', { in_list: true }),
    F('as_built_record_id', 'As-Built Record', 'سجل كما نُفّذ', 'text', 'Links'),
    F('snag_record_id', 'Snag / Quality Record', 'سجل العيب / الجودة', 'text', 'Links'),
    F('evidence_ref', 'Evidence Reference', 'مرجع الدليل', 'text', 'Evidence'),
  ],
};

// AH-71c (migration 4190): HSE Indicators register.
const hseIndicators: RegisterDefinition = {
  register_key: 'hse_indicators', name_en: 'HSE Indicators', name_ar: 'مؤشرات الصحة والسلامة والبيئة', module_key: 'hse_indicators', site_scoped: true, multiple_per_site: true, approval_levels: 2,
  fields: [
    F('period_start', 'Period Start', 'بداية الفترة', 'date', 'Period', { required: true, in_list: true }),
    F('period_end', 'Period End', 'نهاية الفترة', 'date', 'Period', { required: true, in_list: true }),
    F('man_hours', 'Man-Hours', 'ساعات العمل', 'number', 'Indicators', { in_list: true }),
    F('lti_count', 'Lost-Time Injuries', 'إصابات فقدان الوقت', 'number', 'Indicators', { in_list: true }),
    F('tri_count', 'Recordable Injuries', 'الإصابات المسجلة', 'number', 'Indicators'),
    F('near_miss_count', 'Near Misses', 'حوادث وشيكة', 'number', 'Indicators'),
    F('observation_count', 'Observations', 'ملاحظات', 'number', 'Indicators'),
    F('ptw_count', 'Permits to Work', 'تصاريح العمل', 'number', 'Indicators'),
    F('ncr_record_id', 'NCR Record', 'سجل عدم المطابقة', 'text', 'Links'),
    F('remark', 'Remark', 'ملاحظات', 'text', 'Remark'),
  ],
};

// G-2 (migration 1131): Acceptance Tests & Commissioning.
const acceptanceTests: RegisterDefinition = {
  register_key: 'acceptance_tests', name_en: 'Acceptance Tests & Commissioning', name_ar: 'اختبارات القبول والتشغيل', module_key: 'acceptance_tests', site_scoped: true, multiple_per_site: true, approval_levels: 2,
  fields: [
    F('test_no', 'Test No.', 'رقم الاختبار', 'text', 'Test', { required: true, in_list: true }),
    F('test_type', 'Test Type', 'نوع الاختبار', 'list', 'Test', { required: true, in_list: true, options: ['RF', 'VSWR', 'Throughput', 'MwLink', 'PowerDc', 'Earthing', 'Other'] }),
    F('test_date', 'Test Date', 'تاريخ الاختبار', 'date', 'Test', { required: true, in_list: true }),
    F('sector', 'Sector / Equipment', 'القطاع / المعدة', 'text', 'Test', { in_list: true }),
    F('equipment_serial', 'Equipment Serial', 'الرقم التسلسلي', 'text', 'Test'),
    F('measured_value', 'Measured Value', 'القيمة المقاسة', 'number', 'Result', { in_list: true }),
    F('limit_min', 'Limit Min', 'الحد الأدنى', 'number', 'Result'),
    F('limit_max', 'Limit Max', 'الحد الأعلى', 'number', 'Result'),
    F('result', 'Result', 'النتيجة', 'list', 'Result', { required: true, in_list: true, options: ['Pass', 'Fail', 'Retest'] }),
    F('retest_of_id', 'Retest Of', 'إعادة اختبار لـ', 'text', 'Result'),
    F('contractor_record_id', 'Contractor', 'المقاول', 'text', 'Links', { in_list: true }),
    F('as_built_record_id', 'As-Built Record', 'سجل كما نُفّذ', 'text', 'Links'),
    F('snag_record_id', 'Snag / Quality Record', 'سجل العيب / الجودة', 'text', 'Links'),
    F('evidence_ref', 'Evidence Reference', 'مرجع الدليل', 'text', 'Evidence'),
    F('remark', 'Remark', 'ملاحظات', 'text', 'Remark'),
  ],
};
// GR-1 (migration 1770): Site Daily Report.
const siteDailyReports: RegisterDefinition = {
  register_key: 'site_daily_reports', name_en: 'Site Daily Report', name_ar: 'التقرير اليومي للموقع', module_key: 'site_daily_reports', site_scoped: true, multiple_per_site: true, approval_levels: 2,
  fields: [
    F('report_date', 'Report Date', 'تاريخ التقرير', 'date', 'Report', { required: true, in_list: true }),
    F('prepared_by', 'Prepared By', 'أعدّه', 'user', 'Report', { in_list: true }),
    F('crew_count', 'Crew On Site', 'عدد الطاقم', 'number', 'Report', { in_list: true }),
    F('work_done', 'Work Done', 'العمل المنجز', 'text', 'Work', { required: true }),
    F('actual_progress', 'Actual Progress (%)', 'التقدم الفعلي (%)', 'number', 'Work', { in_list: true }),
    F('task_code', 'Task Code', 'رمز المهمة', 'text', 'Work', { in_list: true }),
    F('weather', 'Weather', 'الطقس', 'list', 'Conditions', { in_list: true, options: ['Clear', 'Windy', 'Rain', 'Dust', 'Hot'] }),
    F('delay_reason', 'Delay Reason', 'سبب التأخير', 'list', 'Conditions', { in_list: true, options: ['None', 'Weather', 'Material', 'Access', 'Manpower', 'Permit', 'Power', 'Other'] }),
    F('delay_note', 'Delay Note', 'ملاحظة التأخير', 'text', 'Conditions'),
    F('materials_received', 'Materials Received', 'المواد المستلمة', 'text', 'Materials'),
    F('issue_record_id', 'Issue', 'المشكلة', 'text', 'Links'),
    F('contractor_record_id', 'Contractor', 'المقاول', 'text', 'Links', { in_list: true }),
    F('remark', 'Remark', 'ملاحظات', 'text', 'Remark'),
  ],
};
// Owner approval 2026-11-26 (migration 0183): Incidents & Security, one register for safety incidents, near-misses and security events.
const incidents: RegisterDefinition = {
  register_key: 'incidents', name_en: 'Incidents & Security', name_ar: 'الحوادث والأمن', module_key: 'incidents', site_scoped: true, multiple_per_site: true, approval_levels: 2,
  fields: [
    F('incident_date', 'Incident Date', 'تاريخ الحادث', 'date', 'Incident', { required: true, in_list: true }),
    F('incident_type', 'Type', 'النوع', 'list', 'Incident', { required: true, in_list: true, options: ['Safety Incident', 'Near-Miss', 'Theft', 'Vandalism', 'Damaged Equipment'] }),
    F('severity', 'Severity', 'الخطورة', 'list', 'Incident', { required: true, in_list: true, options: ['Minor', 'Moderate', 'Major', 'Critical'] }),
    F('cause', 'Cause / Reason', 'السبب', 'list', 'Incident', { in_list: true, options: ['Bad Weather', 'Human Error', 'Equipment Failure', 'Unsafe Conditions', 'Other'] }),
    F('description', 'Description', 'الوصف', 'text', 'Incident', { in_list: true }),
    F('injured_count', 'Injured (people)', 'الجرحى (العدد)', 'number', 'People and damage', { in_list: true }),
    F('items_affected', 'Items / Equipment Affected', 'المواد / المعدات المتضررة', 'text', 'People and damage', { in_list: true }),
    F('root_cause', 'Root Cause', 'السبب الجذري', 'text', 'Resolution'),
    F('corrective_action', 'Corrective Action', 'الإجراء التصحيحي', 'text', 'Resolution'),
    F('closed_date', 'Closed Date', 'تاريخ الإغلاق', 'date', 'Resolution', { in_list: true }),
    F('remark', 'Remark', 'ملاحظات', 'text', 'Remark'),
  ],
};
// Migration 0326 (Q71): Deliverables, the manual log behind the Project Status items; linked to a task and a gate of the site.
const deliverables: RegisterDefinition = {
  register_key: 'deliverables', name_en: 'Deliverables', name_ar: 'المخرجات', module_key: 'deliverables', site_scoped: true, multiple_per_site: true, approval_levels: 2,
  fields: [
    F('deliverable_no', 'Deliverable No.', 'رقم المخرج', 'text', 'Deliverable', { required: true, in_list: true }),
    F('deliverable_kind', 'Kind', 'النوع', 'list', 'Deliverable', { required: true, in_list: true, options: ['HLD', 'DOC', 'NMS-S', 'BILL', 'PILOT', 'NMS-I', 'NMS-A', 'TRN'] }),
    F('title', 'Title', 'العنوان', 'text', 'Deliverable', { required: true, in_list: true }),
    F('task_code', 'Task', 'المهمة', 'text', 'Links', { in_list: true }),
    F('gate_code', 'Gate', 'البوابة', 'text', 'Links', { in_list: true }),
    F('due_date', 'Due Date', 'تاريخ الاستحقاق', 'date', 'Acceptance', { in_list: true }),
    F('submitted_date', 'Submitted Date', 'تاريخ التقديم', 'date', 'Acceptance', { in_list: true }),
    F('accepted_date', 'Accepted Date', 'تاريخ القبول', 'date', 'Acceptance', { in_list: true }),
    F('acceptance_ref', 'Acceptance Ref.', 'مرجع القبول', 'text', 'Acceptance', { required: true, in_list: true }),
    F('deliverable_state', 'Deliverable state', 'حالة المخرج', 'list', 'Acceptance', { in_list: true, options: ['Planned', 'Submitted', 'Accepted', 'Rejected', 'Cancelled'] }),
    F('remark', 'Remark', 'ملاحظات', 'text', 'Remark'),
  ],
};
// Owner approval 2026-11-27 (migration 0185): Invoices, the supplier and contractor invoices from receipt to payment.
const invoices: RegisterDefinition = {
  register_key: 'invoices', name_en: 'Invoices', name_ar: 'الفواتير', module_key: 'invoices', site_scoped: true, multiple_per_site: true, approval_levels: 2,
  fields: [
    F('invoice_no', 'Invoice No.', 'رقم الفاتورة', 'text', 'Invoice', { required: true, in_list: true }),
    F('invoice_kind', 'Kind', 'النوع', 'list', 'Invoice', { in_list: true, options: ['Supplier', 'Contractor', 'Service', 'Other'] }),
    F('supplier', 'Supplier / Contractor', 'المورّد / المقاول', 'text', 'Invoice', { in_list: true }),
    F('procurement_record_id', 'Order (Procurement record)', 'الطلب (سجل المشتريات)', 'text', 'Invoice'),
    F('invoice_date', 'Invoice Date', 'تاريخ الفاتورة', 'date', 'Invoice', { required: true, in_list: true }),
    F('received_date', 'Received Date', 'تاريخ الاستلام', 'date', 'Invoice', { in_list: true }),
    F('due_date', 'Due Date', 'تاريخ الاستحقاق', 'date', 'Invoice', { in_list: true }),
    F('amount', 'Amount (LYD)', 'المبلغ (دينار)', 'number', 'Amount', { required: true, in_list: true }),
    F('invoice_state', 'Invoice state', 'حالة الفاتورة', 'list', 'Amount', { in_list: true, options: ['Received', 'UnderReview', 'Approved', 'Paid', 'Disputed', 'Cancelled'] }),
    F('paid_date', 'Paid Date', 'تاريخ الدفع', 'date', 'Payment', { in_list: true }),
    F('payment_ref', 'Payment reference', 'مرجع الدفع', 'text', 'Payment'),
    F('remark', 'Remark', 'ملاحظات', 'text', 'Remark'),
  ],
};
// ISDP-02/03 (migration 8102): Field Work Orders with subcontractor chain and ESAR acceptance.
const correctiveWorkOrders: RegisterDefinition = {
  register_key: 'corrective_work_orders', name_en: 'Field Work Orders', name_ar: 'أوامر العمل الميدانية', module_key: 'corrective_work_orders', site_scoped: true, multiple_per_site: true, approval_levels: 2,
  fields: [
    F('wo_no', 'Work Order No.', 'رقم أمر العمل', 'text', 'Report', { required: true, in_list: true }),
    F('title', 'Title', 'العنوان', 'text', 'Report', { required: true, in_list: true }),
    F('description', 'Description', 'الوصف', 'text', 'Report'),
    F('work_type', 'Work Type', 'نوع العمل', 'list', 'Report', { in_list: true, options: ['Corrective', 'Preventive', 'Installation', 'Inspection', 'Emergency'] }),
    F('source', 'Source', 'المصدر', 'list', 'Report', { required: true, in_list: true, options: ['Breakdown', 'Inspection', 'Defect', 'Alarm', 'Planned', 'Other'] }),
    F('priority', 'Priority', 'الأولوية', 'list', 'Triage', { required: true, in_list: true, options: ['Critical', 'High', 'Medium', 'Low'] }),
    F('status', 'Status', 'الحالة', 'list', 'Triage', { required: true, in_list: true, options: ['Reported', 'Triaged', 'Assigned', 'InProgress', 'WaitingParts', 'Resolved', 'Verified', 'Closed', 'Reopened', 'Cancelled'] }),
    F('reported_date', 'Reported Date', 'تاريخ البلاغ', 'date', 'Report', { required: true, in_list: true }),
    F('triage_date', 'Triage Date', 'تاريخ الفرز', 'date', 'Triage'),
    F('sla_due_date', 'SLA Due Date', 'تاريخ استحقاق SLA', 'date', 'Triage', { in_list: true }),
    F('planned_start', 'Planned Start', 'البدء المخطط', 'date', 'Schedule'),
    F('planned_end', 'Planned End', 'الانتهاء المخطط', 'date', 'Schedule', { in_list: true }),
    F('actual_start', 'Actual Start', 'البدء الفعلي', 'date', 'Schedule'),
    F('actual_end', 'Actual End', 'الانتهاء الفعلي', 'date', 'Schedule', { in_list: true }),
    F('assignee_ref', 'Assignee Ref.', 'مرجع المُسند إليه', 'text', 'Assignment', { in_list: true }),
    F('executor_type', 'Executor Type', 'نوع المنفذ', 'list', 'Assignment', { in_list: true, options: ['Internal', 'MainContractor', 'Subcontractor'] }),
    F('executor_ref', 'Executor Ref.', 'مرجع المنفذ', 'text', 'Assignment', { in_list: true }),
    F('verifier_ref', 'Independent Verifier Ref.', 'مرجع المحقق المستقل', 'text', 'Verification', { in_list: true }),
    F('verification_result', 'Verification Result', 'نتيجة التحقق', 'list', 'Verification', { in_list: true, options: ['Pending', 'Passed', 'Failed'] }),
    F('verification_date', 'Verification Date', 'تاريخ التحقق', 'date', 'Verification'),
    F('task_code', 'Task Code', 'رمز المهمة', 'text', 'Links', { in_list: true }),
    F('asset_ref', 'Asset Ref.', 'مرجع الأصل', 'text', 'Links', { in_list: true }),
    F('defect_record_id', 'Defect / Quality Record', 'سجل العيب / الجودة', 'text', 'Links', { in_list: true }),
    F('contractor_record_id', 'Main Contractor', 'المقاول الرئيسي', 'text', 'Subcontract', { in_list: true }),
    F('subcontractor_record_id', 'Subcontractor', 'مقاول الباطن', 'text', 'Subcontract', { in_list: true }),
    F('subcontract_tier', 'Subcontract Tier', 'مستوى التعاقد من الباطن', 'number', 'Subcontract', { in_list: true }),
    F('subcontract_approval_ref', 'Subcontract Approval Ref.', 'مرجع اعتماد مقاول الباطن', 'text', 'Subcontract'),
    F('flow_down_terms', 'Flow-Down Terms', 'شروط الإحالة للمقاول الباطن', 'text', 'Subcontract'),
    F('subcontractor_qualification_ref', 'Subcontractor Qualification Ref.', 'مرجع تأهيل مقاول الباطن', 'text', 'Subcontract', { in_list: true }),
    F('subcontractor_qualification_expiry', 'Qualification Expiry', 'انتهاء التأهيل', 'date', 'Subcontract', { in_list: true }),
    F('subcontractor_insurance_ref', 'Subcontractor Insurance Ref.', 'مرجع تأمين مقاول الباطن', 'text', 'Subcontract', { in_list: true }),
    F('subcontractor_insurance_expiry', 'Insurance Expiry', 'انتهاء التأمين', 'date', 'Subcontract', { in_list: true }),
    F('subcontractor_performance_score', 'Performance Score (0-100)', 'درجة الأداء (0-100)', 'number', 'Subcontractor Performance', { in_list: true }),
    F('subcontractor_performance_rating', 'Performance Rating', 'تقييم الأداء', 'list', 'Subcontractor Performance', { in_list: true, options: ['Excellent', 'Good', 'Fair', 'Poor'] }),
    F('subcontractor_performance_evaluator_ref', 'Performance Evaluator Ref.', 'مرجع مقيّم الأداء', 'text', 'Subcontractor Performance', { in_list: true }),
    F('subcontractor_performance_date', 'Performance Evaluation Date', 'تاريخ تقييم الأداء', 'date', 'Subcontractor Performance', { in_list: true }),
    F('subcontractor_performance_notes', 'Performance Evaluation Notes', 'ملاحظات تقييم الأداء', 'text', 'Subcontractor Performance'),
    F('subcontractor_performance_evidence_ref', 'Performance Evidence Ref.', 'مرجع دليل تقييم الأداء', 'text', 'Subcontractor Performance'),
    F('contract_boq_record_id', 'Contract / BOQ Line', 'العقد / بند الكميات', 'text', 'Contract', { in_list: true }),
    F('contract_ref', 'Contract Ref.', 'مرجع العقد', 'text', 'Contract', { in_list: true }),
    F('procurement_record_id', 'PR / PO (Procurement)', 'طلب / أمر شراء', 'text', 'Contract', { in_list: true }),
    F('pr_no', 'PR No.', 'رقم طلب الشراء', 'text', 'Contract', { in_list: true }),
    F('po_no', 'PO No.', 'رقم أمر الشراء', 'text', 'Contract', { in_list: true }),
    F('warehouse_record_id', 'Materials / Warehouse Record', 'سجل المواد / المستودع', 'text', 'Materials'),
    F('spare_parts', 'Spare Parts', 'قطع الغيار', 'text', 'Materials'),
    F('budget_amount', 'Budget Amount', 'مبلغ الميزانية', 'number', 'Cost', { in_list: true }),
    F('parts_cost', 'Parts Cost', 'تكلفة القطع', 'number', 'Cost'),
    F('labour_cost', 'Labour Cost', 'تكلفة العمالة', 'number', 'Cost'),
    F('total_cost', 'Total Cost', 'التكلفة الإجمالية', 'number', 'Cost', { in_list: true }),
    F('claimed_amount', 'Claimed Amount', 'المبلغ المطالب به', 'number', 'Payment', { in_list: true }),
    F('paid_amount', 'Paid Amount', 'المبلغ المدفوع', 'number', 'Payment', { in_list: true }),
    F('payment_state', 'Payment State', 'حالة الدفع', 'list', 'Payment', { in_list: true, options: ['NotClaimed', 'Claimed', 'Approved', 'Paid', 'Withheld'] }),
    F('invoice_record_id', 'Invoice / Payment Record', 'سجل الفاتورة / الدفع', 'text', 'Payment'),
    F('esar_no', 'ESAR No.', 'رقم ESAR', 'text', 'ESAR', { in_list: true }),
    F('esar_result', 'ESAR Result', 'نتيجة ESAR', 'list', 'ESAR', { in_list: true, options: ['Pending', 'Accepted', 'ConditionallyAccepted', 'Rejected'] }),
    F('esar_date', 'ESAR Date', 'تاريخ ESAR', 'date', 'ESAR', { in_list: true }),
    F('esar_acceptor_ref', 'ESAR Acceptor Ref.', 'مرجع قابل ESAR', 'text', 'ESAR', { in_list: true }),
    F('acceptance_record_id', 'Acceptance Test Record', 'سجل اختبار القبول', 'text', 'ESAR'),
    F('before_evidence', 'Before Evidence', 'دليل قبل التنفيذ', 'text', 'Evidence'),
    F('closure_evidence', 'Closure Evidence', 'دليل الإغلاق', 'text', 'Evidence'),
    F('gps_lat', 'GPS Latitude', 'خط العرض', 'number', 'Evidence'),
    F('gps_lng', 'GPS Longitude', 'خط الطول', 'number', 'Evidence'),
    F('offline_captured_at', 'Offline Captured At', 'وقت الالتقاط دون اتصال', 'text', 'Evidence'),
    F('closed_date', 'Closed Date', 'تاريخ الإغلاق', 'date', 'Closure'),
    F('recurrence_of', 'Recurrence Of (work order no.)', 'تكرار لأمر العمل', 'text', 'Closure'),
    F('recurrence_count', 'Recurrence Count', 'عدد التكرار', 'number', 'Closure'),
    F('remark', 'Remark', 'ملاحظات', 'text', 'Remark'),
  ],
};

// 4136: Permit to Work, EHS certificates and PPE issues (fields as seeded in register_fields).
const permitToWork: RegisterDefinition = {
  register_key: 'permit_to_work', name_en: 'Permit to Work', name_ar: 'تصريح العمل', module_key: 'permit_to_work', site_scoped: true, multiple_per_site: true, approval_levels: 2,
  fields: [
    F('ptw_no', 'PTW No.', 'رقم التصريح', 'text', 'Permit', { required: true, in_list: true }),
    F('work_type', 'Work Type', 'نوع العمل', 'list', 'Permit', { required: true, in_list: true, options: ['TowerClimb', 'Electrical', 'WorkAtHeight', 'Lifting', 'ConfinedSpace', 'HotWork', 'Excavation', 'RoofWork', 'Other'] }),
    F('hazard_level', 'Hazard Level', 'مستوى الخطورة', 'list', 'Permit', { required: true, in_list: true, options: ['Low', 'Medium', 'High'] }),
    F('status', 'Status', 'الحالة', 'list', 'Permit', { required: true, in_list: true, options: ['Requested', 'Approved', 'Active', 'Suspended', 'Closed', 'Rejected', 'Expired'] }),
    F('work_description', 'Work Description', 'وصف العمل', 'text', 'Permit', { required: true }),
    F('permit_ref', 'Site Permit (Permits & HSE)', 'تصريح الموقع', 'text', 'Relations'), F('task_ref', 'Task', 'المهمة', 'text', 'Relations'),
    F('work_order_ref', 'Work Order', 'أمر العمل', 'text', 'Relations'), F('team_ref', 'Team', 'الفريق', 'text', 'Relations', { in_list: true }),
    F('certificate_ref', 'Certificate', 'الشهادة', 'text', 'Relations'), F('ppe_ref', 'PPE Issue', 'تسليم الوقاية', 'text', 'Relations'),
    F('requested_by', 'Requested By', 'طالب التصريح', 'user', 'People', { required: true, in_list: true }),
    F('approver', 'Approver', 'المعتمد', 'user', 'People', { required: true, in_list: true }),
    F('supervisor', 'Work Supervisor', 'مشرف العمل', 'user', 'People'), F('executor', 'Executor', 'المنفذ', 'user', 'People', { in_list: true }),
    F('crew_size', 'Crew Size', 'عدد الفريق', 'number', 'People'), F('crew_members', 'Crew Members', 'أعضاء الفريق', 'text', 'People'),
    F('valid_from', 'Valid From', 'ساري من', 'date', 'Validity', { required: true, in_list: true }),
    F('valid_to', 'Valid To', 'ساري حتى', 'date', 'Validity', { required: true, in_list: true }),
    F('started_date', 'Started Date', 'تاريخ البدء', 'date', 'Validity'), F('extension_reason', 'Extension Reason', 'سبب التمديد', 'text', 'Validity'),
    F('extension_approved_by', 'Extension Approved By', 'معتمد التمديد', 'user', 'Validity'),
    F('extension_count', 'Extension Count', 'عدد مرات التمديد', 'number', 'Validity', { in_list: true, read_only: true }),
    F('jsa_tra', 'JSA / TRA', 'JSA / TRA', 'list', 'Checks'), F('toolbox_talk', 'Toolbox Talk', 'Toolbox Talk', 'list', 'Checks'),
    F('toolbox_topic', 'Toolbox Topic', 'موضوع التوجيه', 'text', 'Checks'), F('toolbox_date', 'Toolbox Date', 'تاريخ التوجيه', 'date', 'Checks'),
    F('toolbox_presenter', 'Toolbox Presenter', 'مقدم التوجيه', 'user', 'Checks'), F('toolbox_attendees', 'Toolbox Attendees', 'عدد الحضور', 'number', 'Checks'),
    F('ppe_verified', 'PPE Verified', 'فحص مهمات الوقاية', 'list', 'Checks'), F('certificates_verified', 'Certificates Verified', 'فحص الشهادات', 'list', 'Checks'),
    F('rescue_plan', 'Rescue Plan', 'خطة الإنقاذ', 'list', 'Checks'), F('loto', 'LOTO / Isolation', 'عزل الطاقة LOTO', 'list', 'Checks'),
    F('weather_check', 'Weather Check', 'فحص الطقس', 'list', 'Checks'), F('hazards', 'Hazards', 'المخاطر', 'text', 'Checks'),
    F('controls', 'Controls', 'الضوابط', 'text', 'Checks'),
    F('stop_work', 'Stop Work', 'إيقاف العمل', 'yes_no', 'Close-out', { in_list: true }), F('work_completed', 'Work Completed', 'اكتمل العمل', 'yes_no', 'Close-out'),
    F('area_restored', 'Area Restored', 'أعيد الموقع كما كان', 'yes_no', 'Close-out'), F('incident_during_work', 'Incident During Work', 'حادث أثناء العمل', 'yes_no', 'Close-out'),
    F('closed_by', 'Closed By', 'أغلقه', 'user', 'Close-out'), F('closed_date', 'Closed Date', 'تاريخ الإغلاق', 'date', 'Close-out'),
    F('suspend_reason', 'Suspend Reason', 'سبب الإيقاف', 'text', 'Close-out'),
    F('remark', 'Remark', 'ملاحظات', 'text', 'Remark'),
  ],
};
const ehsCertificates: RegisterDefinition = {
  register_key: 'ehs_certificates', name_en: 'EHS Certificates', name_ar: 'شهادات السلامة', module_key: 'ehs_certificates', site_scoped: true, multiple_per_site: true, approval_levels: 2,
  fields: [
    F('holder_name', 'Holder Name', 'اسم الحامل', 'text', 'Certificate', { required: true, in_list: true }),
    F('holder_user', 'Holder (user)', 'الحامل', 'user', 'Certificate'),
    F('certificate_type', 'Certificate Type', 'نوع الشهادة', 'list', 'Certificate', { required: true, in_list: true, options: ['TowerClimb', 'Electrical', 'WorkAtHeight', 'FirstAid', 'FireFighting', 'Rigging', 'HSEInduction', 'MedicalFitness', 'Other'] }),
    F('certificate_no', 'Certificate No.', 'رقم الشهادة', 'text', 'Certificate', { required: true, in_list: true }),
    F('issuer', 'Issuer', 'الجهة المصدرة', 'text', 'Certificate'), F('certificate_file', 'Certificate Document', 'مستند الشهادة', 'file', 'Certificate'),
    F('issue_date', 'Issue Date', 'تاريخ الإصدار', 'date', 'Validity'),
    F('expiry_date', 'Expiry Date', 'تاريخ الانتهاء', 'date', 'Validity', { required: true, in_list: true }),
    F('team_ref', 'Team', 'الفريق', 'text', 'Relations', { in_list: true }),
    F('remark', 'Remark', 'ملاحظات', 'text', 'Remark'),
  ],
};
const ppeIssues: RegisterDefinition = {
  register_key: 'ppe_issues', name_en: 'PPE Issues', name_ar: 'تسليم مهمات الوقاية', module_key: 'ppe_issues', site_scoped: true, multiple_per_site: true, approval_levels: 2,
  fields: [
    F('ppe_type', 'PPE Type', 'نوع المهمات', 'list', 'PPE', { required: true, in_list: true, options: ['Helmet', 'Harness', 'Lanyard', 'FallArrest', 'ElectricalGloves', 'Gloves', 'SafetyShoes', 'EyeProtection', 'EarProtection', 'Respirator', 'HiVisVest', 'Other'] }),
    F('serial_no', 'Serial No.', 'الرقم التسلسلي', 'text', 'PPE', { in_list: true }),
    F('issued_to', 'Issued To', 'سلّمت إلى', 'user', 'Issue', { required: true, in_list: true }),
    F('issued_date', 'Issued Date', 'تاريخ التسليم', 'date', 'Issue', { required: true, in_list: true }),
    F('inspection_due', 'Inspection Due', 'استحقاق الفحص', 'date', 'Issue', { in_list: true }),
    F('condition', 'Condition', 'الحالة', 'list', 'Issue', { in_list: true, options: ['Good', 'Worn', 'Damaged', 'Returned', 'Lost'] }),
    F('returned_date', 'Returned Date', 'تاريخ الإرجاع', 'date', 'Issue'),
    F('team_ref', 'Team', 'الفريق', 'text', 'Relations', { in_list: true }),
    F('remark', 'Remark', 'ملاحظات', 'text', 'Remark'),
  ],
};

// 999641: Field Assignments separated from Procurement (assignment, renewal); fields as seeded in register_fields.
const fieldAssignments: RegisterDefinition = {
  register_key: 'field_assignments', name_en: 'Field Assignments', name_ar: 'التكليفات الميدانية', module_key: 'field_assignments', site_scoped: true, multiple_per_site: true, record_types: ['assignment', 'renewal'], approval_levels: 2,
  fields: [
    F('assignment_no', 'Assignment no.', 'رقم التكليف', 'text', 'Assignment', { in_list: true }),
    { ...F('assignment_type', 'Assignment type', 'نوع التكليف', 'list', 'Assignment', { in_list: true }), list: { code: 'AssignmentType', status: 'pending', critical: false, allow_other: false }, options: opt(['Survey', 'Acquisition Visit', 'Inspection', 'Maintenance', 'Emergency', 'Installation', 'Other']) },
    F('scope', 'Scope', 'النطاق', 'text', 'Assignment', { in_list: true }),
    F('task_code', 'Task', 'المهمة', 'text', 'Assignment', { in_list: true }),
    F('letter_ref', 'Assignment letter reference', 'مرجع خطاب التكليف', 'text', 'Assignment', { in_list: true }),
    { ...F('assignment_state', 'Assignment state', 'حالة التكليف', 'list', 'Assignment', { in_list: true }), list: { code: 'AssignmentState', status: 'pending', critical: true, allow_other: false }, options: opt(['open', 'renewed', 'closed', 'cancelled']) },
    { ...F('members', 'Members (engineers)', 'الأعضاء (المهندسون)', 'child_list', 'Assignment'), columns: [
      { code: 'user_id', label_en: 'Engineer', label_ar: 'المهندس', type: 'user', required: true },
      { code: 'member_role', label_en: 'Role', label_ar: 'الدور', type: 'list', required: true },
      { code: 'is_lead', label_en: 'Lead', label_ar: 'القائد', type: 'yes_no', required: false },
    ] },
    F('planned_start', 'Planned start', 'بداية العمل المخططة', 'date', 'Assignment', { in_list: true }),
    F('planned_end', 'Planned end', 'نهاية العمل المخططة', 'date', 'Assignment', { in_list: true }),
    F('expiry_date', 'Expiry date', 'تاريخ الانتهاء', 'date', 'Assignment', { in_list: true }),
    F('actual_end', 'Actual end', 'نهاية العمل الفعلية', 'date', 'Assignment', { read_only: true }),
    F('vehicle_required', 'Vehicle required', 'سيارة مطلوبة', 'yes_no', 'Assignment'),
    F('vehicle_not_required_reason', 'Reason, no vehicle', 'سبب عدم الحاجة لسيارة', 'text', 'Assignment'),
    F('advance_required', 'Advance required', 'عهدة مطلوبة', 'yes_no', 'Assignment'),
    F('advance_not_required_reason', 'Reason, no advance', 'سبب عدم الحاجة لعهدة', 'text', 'Assignment'),
    F('readiness', 'Readiness', 'الجاهزية', 'text', 'Assignment', { in_list: true, read_only: true }),
    F('ready_date', 'Ready date', 'تاريخ الجاهزية', 'date', 'Assignment', { in_list: true, read_only: true }),
    F('open_advances_after_close', 'Advances open after the work closed', 'عهد مفتوحة بعد انتهاء العمل', 'yes_no', 'Assignment', { read_only: true }),
    F('procurement_record_id', 'Procurement record (optional)', 'سجل المشتريات (اختياري)', 'text', 'Links', { in_list: true }),
    F('renewal_of', 'Renewal of assignment', 'تجديد للتكليف', 'text', 'Links', { in_list: true }),
    F('daily_plan_ref', 'Daily plan reference', 'مرجع الخطة اليومية', 'text', 'Links', { in_list: true }),
  ],
};

export const REGISTER_DEFS: RegisterDefinition[] = [
  procurement, contractors, grid_power, optical_fiber, permits,
  more('warehouse', 'Warehouse', 'المخزن', 'warehouse', false, ['te_dn', 'cw_dn', 'te_rn', 'cw_rn', 'pl', 'open', 'adj']),
  quality, more('issues', 'Issue Log', 'سجل المشاكل', 'issues', true), more('risks', 'Risk Register', 'سجل المخاطر', 'risks', false),
  more('change_control', 'Change Control', 'ضبط التغيير', 'change_control', true), more('readiness_handover', 'Readiness & Handover', 'الجاهزية والتسليم', 'readiness', true),
  more('as_built', 'As-Built', 'كما نُفّذ', 'as_built', true, ['cw_part', 'te_part']), meetings,
  more('rf_design', 'RF Design', 'تصميم RF', 'rf_design', true), more('acquisition', 'Acquisition', 'الاستحواذ', 'acquisition', true), dismantle, carDispatcher, financialAdvances, incidents, lessonsLearned, acceptanceTests, contractBoq, warrantyDlp, hseIndicators, tenders, correctiveWorkOrders, fieldAssignments, invoices, deliverables, toolsEquipment, permitToWork, ehsCertificates, ppeIssues, smsConnectors, calendarConnectors, siteDailyReports,
];
/** The template of each register (contract 0.7.0: one `TPL-*` per register, issued by the database). Only these four have a sample upload in the mock. */
// 0.15.240: intake triage on the Issue Log and the Change Control Log (RegisterDefinition.triage_enabled)
for (const d of REGISTER_DEFS) if (d.register_key === 'issues' || d.register_key === 'change_control') d.triage_enabled = true;
// 8005 (C3-19): the number columns that warn about a duplicate (migration seed; an admin switches any text column in Settings > Register columns)
for (const [reg, code] of [['procurement', 'pr_no'], ['procurement', 'po_wo_no'], ['grid_power', 'pr_no'], ['grid_power', 'meter_no'], ['car_dispatcher', 'plate_no'], ['tools_equipment', 'equipment_no'], ['tools_equipment', 'serial_no'], ['invoices', 'invoice_no']] as const) {
  const f = REGISTER_DEFS.find((d) => d.register_key === reg)?.fields.find((x) => x.code === code);
  if (f) (f as { warn_duplicates?: boolean }).warn_duplicates = true;
}
export const REGISTER_TEMPLATES: Record<string, RegisterKey> = { 'TPL-PROCUREMENT': 'procurement', 'TPL-GRID-POWER': 'grid_power', 'TPL-OPTICAL-FIBER': 'optical_fiber', 'TPL-PERMITS': 'permits_hse' };
/** Contract 0.11.5: one Site Register template per stream, and the whole Master (kind master). */
export const STREAM_TEMPLATES: Record<string, 'DESIGN_ACQ' | 'CW' | 'TE' | 'CLOSURE'> = { 'TPL-DESIGN-ACQ': 'DESIGN_ACQ', 'TPL-CIVIL': 'CW', 'TPL-INSTALL': 'TE', 'TPL-CLOSURE': 'CLOSURE' };
export const TEMPLATE_OF_REGISTER: Record<string, string> = {
  procurement: 'TPL-PROCUREMENT', contractors: 'TPL-CONTRACTORS', rf_design: 'TPL-RF', acquisition: 'TPL-ACQUISITION', grid_power: 'TPL-GRID-POWER', optical_fiber: 'TPL-OPTICAL-FIBER', permits_hse: 'TPL-PERMITS', warehouse: 'TPL-WAREHOUSE',
  quality: 'TPL-QUALITY', issues: 'TPL-ISSUES', risks: 'TPL-RISKS', change_control: 'TPL-CHANGES', readiness_handover: 'TPL-READINESS', as_built: 'TPL-AS-BUILT', meetings: 'TPL-MEETINGS', dismantle: 'TPL-DISMANTLE',
  lessons_learned: 'TPL-LESSONS-LEARNED',
  invoices: 'TPL-INVOICES',
  deliverables: 'TPL-DELIVERABLES',
  incidents: 'TPL-INCIDENTS',
  tools_equipment: 'TPL-TOOLS-EQUIPMENT',
  permit_to_work: 'TPL-PERMIT-TO-WORK',
  ehs_certificates: 'TPL-EHS-CERTIFICATES',
  ppe_issues: 'TPL-PPE-ISSUES',
  sms_connectors: 'TPL-SMS-CONNECTORS',
  calendar_connectors: 'TPL-CAL-CONNECTORS',
  contract_boq: 'TPL-CONTRACT-BOQ',
  warranty_dlp: 'TPL-WARRANTY-DLP',
  hse_indicators: 'TPL-HSE-INDICATORS',
  site_daily_reports: 'TPL-SITE-DAILY-REPORTS',
  tenders: 'TPL-TENDERS',
  corrective_work_orders: 'TPL-CORRECTIVE-WORK-ORDERS',
  field_assignments: 'TPL-FIELD-ASSIGNMENTS',
  acceptance_tests: 'TPL-ACCEPTANCE-TESTS',
};

export type MockRecord = {
  id: string; register_key: RegisterKey; record_type: string | null; site_index: number | null; state: 'entry' | 'in_review' | 'in_approval' | 'approved' | 'voided';
  current_level: number; levels_required?: number; data: Record<string, unknown>; version: number; return_count: number; last_return_note: string | null;
  created_by: string; created_at: string; updated_at: string; steps: RegisterRecordStep[]; claimed_by?: UserRef;
  /** 0103 (0.15.22): locked records are read-only except for a System Admin. */
  locked?: boolean;
  /** The logical record (every version shares it) and this version's number; a new version supersedes the one before. */
  entity_id: string; version_no: number; supersedes_id?: string | null;
  /** Q43: the task this record is the source of, set at the first submission (or by the seed for an approved one). */
  task?: { id: string; task_code: string } | null;
  /** Q221 (0054): the draft was handed over to the entry holders of its stream row. */
  transferred?: boolean;
  /** Entered through a template batch (contract 0.7.0): the import row the version came from. */
  source?: 'manual' | 'template'; batch_row_id?: string;
  /** The contractor of the record (RegisterRecord.external_party); 0063 (Q114): derived from the Procurement order for an outsourced Dismantle part. */
  external_party?: { id: string; name: string; type: 'cw_contractor' | 'te_vendor' | 'grid_power' | 'optical_fiber' | 'supplier' | 'landlord' | 'other' } | null;
  /** 0063 (Q150): the Optical fiber purchase requests (Procurement entity ids) an Optical fiber record names. */
  pr_links?: string[];
  /** 0.15.240: the intake triage of a record of a triage-enabled register (Issue Log, Change Control). */
  triage?: RegisterRecord['triage'];
};
export type MockBatchRow = {
  id: string; row_no: number; key: string; action: 'create' | 'update' | 'unchanged' | 'error'; decision: 'pending' | 'approved' | 'rejected' | 'pending_previous_approval';
  payload: Record<string, unknown>; site_index: number | null; errors: { column?: string; field?: string; code: string; message?: string }[];
  diff: Record<string, { old?: unknown; new?: unknown }>;
  /** The approved version an update is built on, the open version that holds a row, and the record created when the batch is sent. */
  base_id?: string; hold_reason?: 'open_version' | 'open_submission' | 'predecessor_open'; hold_record_id?: string; record_id?: string; note?: string | null; admin_approved?: boolean; incomplete?: boolean;
  /** A stream batch row (contract 0.11.5): one per touched task; the file row is `row_no`. */
  task_code?: string; warnings?: { column?: string; field?: string; code: string; message?: string }[]; sheet?: string; source_ref?: string;
  /** A New sites batch row (contract 0.14.0): the site it created once L2 approved it. */
  site_id?: string | null;
};
/** `status`: validated (staged), sent (in the flow; the shown status follows the rows) or discarded. */
export type MockBatch = {
  /** A stream batch has no register; `group_id` ties the batches of one TPL-MASTER file. */
  stream?: 'DESIGN_ACQ' | 'CW' | 'TE' | 'CLOSURE'; group_id?: string; part_sheet?: string;
  /** `site` = a New sites batch (contract 0.14.0): its rows become site drafts, and sites when L2 approves them. */
  entity?: 'site';
  id: string; register_key: RegisterKey | null; template_id: string; file_name: string; status: 'validated' | 'sent' | 'discarded' | 'applied' | 'undone'; version: number; created: number;
  uploaded_by: string; uploaded_at: string; note?: string | null; rows: MockBatchRow[];
  /** Q462 (contract 0.14.3): marked "historical load: accept without documents" by a System Admin under the open waiver. */
  historical?: { cutoff_date: string; reason: string; marked_at: string };
  /** Contract 0.14.4: the background run of a big New sites batch (status `processing` while it runs); each read of the batch moves it by one chunk. */
  run?: MockRun;
};
export type MockRun = {
  id: string; kind: 'submit' | 'decide'; state: 'running' | 'done' | 'failed'; rows: string[]; done: number; self: boolean;
  submitted: number; approved: number; failed: number; started_at: string; updated_at: string; finished_at: string | null;
  /** Contract 0.14.6: a register or a stream batch runs in the background too; the decision and the per-row choices of a `decide` run. */
  batchKind?: 'site' | 'register' | 'stream'; action?: 'approve' | 'review' | 'reject' | 'admin_approve' | null; note?: string | null;
  choices?: Record<string, { decision: 'approved' | 'rejected'; note?: string }>; decided?: number; rejected?: number; held?: number;
};

const pad = (n: number) => String(n).padStart(12, '0');
export const recId = (n: number) => `a0000000-0000-4000-8000-${pad(n)}`;
const task = (site: number, k: number) => `60000000-0000-4000-8000-${pad((site + 1) * 100 + k)}`;
let n = 0;
const rec = (key: RegisterKey, type: string | null, site: number, state: MockRecord['state'], data: Record<string, unknown>, extra: Partial<MockRecord> = {}): MockRecord => {
  const id = recId(++n);
  return {
    id, entity_id: id, version_no: 1, register_key: key, record_type: type, site_index: site, state, current_level: state === 'entry' ? 1 : state === 'in_review' ? 2 : 3, data, version: 1, return_count: 0, last_return_note: null,
    created_by: '1509', created_at: '2026-10-12T08:00:00Z', updated_at: '2026-10-20T08:00:00Z', steps: [], ...extra,
  };
};

export function initRegisters() {
  n = 0;
  const records: MockRecord[] = [
    rec('procurement', 'pr', 0, 'approved', { scope: 'CW', delivery: 'Outsourced', pr_no: 'PR-2026-014', pr_date: '2026-09-02', order_status: 'Open', receipt_pct: 80 }, { task: { id: task(0, 4), task_code: 'B1' } }),
    rec('procurement', 'po', 1, 'in_review', { scope: 'CW', delivery: 'Outsourced', pr_no: 'PR-2026-015', pr_date: '2026-09-05', po_wo_no: 'PO-2026-031', po_wo_date: '2026-09-12', order_status: 'Issued', receipt_pct: 45 }),
    rec('procurement', 'wo', 2, 'entry', { scope: 'Site Adaption', delivery: 'In-House', po_wo_no: 'WO-2026-007', po_wo_date: '2026-09-20', order_status: 'Open', receipt_pct: 10 }),
    rec('procurement', 'pr', 3, 'in_approval', { scope: 'Tower Erection', delivery: 'Outsourced', pr_no: 'PR-2026-019', pr_date: '2026-09-18', order_status: 'Open' }),
    rec('grid_power', null, 0, 'approved', { pr_no: 'GPR-2026-002', request_date: '2026-08-10', contractor: 'Sham Co.', remark: 'Crew Bravo stable', survey_date: '2026-08-20', notice_date: '2026-09-01', installation_finish: '2026-09-25', meter_no: 'M-77120', power_on_date: '2026-10-02' }, { task: { id: task(0, 13), task_code: 'C2' } }),
    rec('grid_power', null, 4, 'entry', { pr_no: 'GPR-2026-009', request_date: '2026-10-01', survey_date: '2026-10-01', notice_date: '2026-10-08' }),
    rec('optical_fiber', null, 1, 'in_review', { pr_no: 'HPR-2026-044', optical_fiber_approval_date: '2026-09-14', procurement_record_id: recId(14), fiber_uplink: 'Exchange Ain Zara', fiber_status: 'In Progress', internal_fiber_team: 'Optical fiber Team 1', link_received_date: '2026-09-28', installation_date: '2026-10-05' }),
    // entered before migration 0042: the old request fields stay readable (legacy), the request is not yet in Procurement
    rec('optical_fiber', null, 5, 'approved', { request_no: 'OPTICAL-FIBER-2026-031', request_date: '2026-08-14', fiber_status: 'Installed', installation_date: '2026-09-02', tx_link_tested_date: '2026-09-09' }),
    rec('permits_hse', null, 0, 'approved', { permit_type: 'Access - CW', applied_date: '2026-09-01', status: 'Approved', valid_from: '2026-09-10', has_expiry: true, valid_to: REL_PLUS_20 }),
    rec('permits_hse', null, 2, 'entry', { permit_type: 'PTW - CW', applied_date: '2026-10-10', status: 'Applied', has_expiry: true, jsa_tra: 'Done', stop_work: false }),
    rec('permits_hse', null, 3, 'approved', { permit_type: 'Civil Aviation Authority Permit', applied_date: '2026-08-01', status: 'Approved', valid_from: '2026-08-15', has_expiry: false }),
    rec('dismantle', 'cw', 0, 'approved', { rfd_date: '2026-09-15', dismantle_reason: 'Swap', work_start_date: '2026-09-20', work_end_date: '2026-09-24', closing_rn_ref: 'RN-2026-0042', closed: true }),
    rec('dismantle', 'te', 1, 'entry', { rfd_date: '2026-10-05', dismantle_reason: 'Relocation' }),
    // migration 0042: the Optical fiber purchase request of site 1, entered by the Optical fiber Team in Procurement; it closed C3 on the Optical fiber approval date
    rec('procurement', 'pr', 1, 'approved', { scope: 'OPTICAL_FIBER', delivery: 'Outsourced', pr_no: 'HPR-2026-044', pr_date: '2026-09-10', optical_fiber_approval_date: '2026-09-14', order_status: 'Open' }, { task: { id: task(1, 14), task_code: 'C3' } }),
    // contract 0.12.5 (Q111): a meeting entered with the old free text, to convert after a review (recId(15))
    rec('meetings', null, 0, 'entry', { meeting_date: '2026-10-01', title: 'Weekly progress', attendees: 'Demo User 01, Demo User 02', linked_sites: 'TR101',
      minutes_ref: 'MoM-07 on the share', action_items: '- Send the LLD\n- Book the crane' }, { site_index: null }),
    // migration 0063 (Q114): (recId(16), after the P5 meeting) the approved TE Dismantle order of site 1, which the TE Dismantle part takes its contractor (FT) from
    rec('procurement', 'wo', 1, 'approved', { scope: 'TE Dismantle', delivery: 'Outsourced', pr_no: 'PR-2026-061', pr_date: '2026-09-25', po_wo_no: 'WO-2026-061', po_wo_date: '2026-09-28', order_status: 'Open' },
      { external_party: { id: 'e0000000-0000-4000-8000-000000000061', name: 'Desert Lift Services (synthetic)', type: 'cw_contractor' } }),
    // contract 0.13.2 (Q267): (recId(17)) an approved Quality snag record; a System Admin can cancel it if it was entered by mistake
    rec('quality', 'snag', 0, 'approved', { record_code: 'QS-2026-001', stage: 'CW QC', description: 'Grout missing at the base', severity: 'MAJOR', raised_date: '2026-10-10' }),
    // 0.15.240: Issue Log intake triage (recId(18) waits for a decision, recId(19) was deferred, recId(20) was accepted and is in the normal flow)
    rec('issues', null, 0, 'entry', { category: 'Quality', description: 'Cracked fence base', raised_date: '2026-10-18' }, { triage: { state: 'pending', note: null, at: null, duplicate_of: null } }),
    rec('issues', null, 1, 'entry', { category: 'Access', description: 'The landlord blocks the gate', raised_date: '2026-10-15' }, { triage: { state: 'deferred', note: 'Wait for the site visit', by: { id: 'u-1509', display_name: 'Mona Fathi' }, at: '2026-10-16T09:00:00Z', duplicate_of: null } }),
    rec('issues', null, 2, 'in_review', { category: 'Material', description: 'Wrong antenna delivered', raised_date: '2026-10-10' }, { triage: { state: 'accepted', note: null, by: { id: 'u-1509', display_name: 'Mona Fathi' }, at: '2026-10-11T09:00:00Z', duplicate_of: null } }),
  ];
  return { records, batches: [] as MockBatch[], seq: 100 };
}
