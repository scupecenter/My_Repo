/**
 * Sector automation blueprints (migration 99980, contract 0.15.99980): ready-made,
 * activatable automation packs. Telecom first, then general sectors. A blueprint is
 * only a template: applying it creates ordinary automation flows (4297) through the
 * existing door, so every rule keeps the one engine, its preview, its fire journal
 * and its audit. No programme layer is forced: a blueprint binds to a register the
 * admin picks from the live catalogue, or to no register at all (scheduled and
 * weekly-status rules), and projects stay optional exactly as everywhere else.
 */

type BlueprintRuleKind = 'rule' | 'loop' | 'escalation' | 'report';

interface BlueprintRuleTemplate {
  suffix: string;
  kind: BlueprintRuleKind;
  name_en: string;
  name_ar: string;
  /** register_idle / register_returned bind to the register the admin picks; the rest need none. */
  trigger: 'register_idle' | 'register_returned' | 'weekly_status_missing' | 'scheduled_report'
    | 'register_submitted' | 'register_approved' | 'register_version' | 'register_review_idle' | 'register_approval_idle';
  action: 'notify' | 'escalate' | 'create_followup';
  title_en: string;
  title_ar: string;
  body_en: string;
  body_ar: string;
  link: string;
}

export interface SectorBlueprint {
  id: string;
  sector: string;
  sector_en: string;
  sector_ar: string;
  version: number;
  name_en: string;
  name_ar: string;
  description_en: string;
  description_ar: string;
  rules: BlueprintRuleTemplate[];
}

export interface BlueprintParams {
  instance_code: string;
  register_key: string | null;
  idle_days: number;
  report_every_hours: number;
  audience_module: string | null;
  enabled_on_apply: boolean;
}

const weekly = (en: string, ar: string): BlueprintRuleTemplate => ({
  suffix: 'weekly-status', kind: 'loop', trigger: 'weekly_status_missing', action: 'notify',
  name_en: `${en}: weekly status loop`, name_ar: `${ar}: حلقة الحالة الأسبوعية`,
  title_en: 'Weekly status is missing', title_ar: 'الحالة الأسبوعية مفقودة',
  body_en: `The weekly status for ${en.toLowerCase()} work has not been recorded yet.`,
  body_ar: `لم تُسجَّل الحالة الأسبوعية لأعمال ${ar} بعد.`,
  link: '/admin/settings/alerts/automation-flows',
});

const report = (en: string, ar: string): BlueprintRuleTemplate => ({
  suffix: 'report-digest', kind: 'report', trigger: 'scheduled_report', action: 'notify',
  name_en: `${en}: report digest`, name_ar: `${ar}: ملخص التقارير`,
  title_en: `${en} report digest is ready`, title_ar: `ملخص تقارير ${ar} جاهز`,
  body_en: `Open the Report Center for the current ${en.toLowerCase()} readings.`,
  body_ar: `افتح مركز التقارير لقراءات ${ar} الحالية.`,
  link: '/reports',
});

const idle = (en: string, ar: string): BlueprintRuleTemplate => ({
  suffix: 'idle-escalation', kind: 'escalation', trigger: 'register_idle', action: 'escalate',
  name_en: `${en}: idle record escalation`, name_ar: `${ar}: تصعيد السجلات الخاملة`,
  title_en: `${en} record is idle`, title_ar: `سجل ${ar} خامل`,
  body_en: `A ${en.toLowerCase()} record has not moved for the configured number of days.`,
  body_ar: `سجل في ${ar} لم يتحرك منذ عدد الأيام المضبوط.`,
  link: '/admin/settings/alerts/automation-flows',
});

const returned = (en: string, ar: string): BlueprintRuleTemplate => ({
  suffix: 'returned-notice', kind: 'rule', trigger: 'register_returned', action: 'notify',
  name_en: `${en}: returned record notice`, name_ar: `${ar}: إشعار السجل المُعاد`,
  title_en: `${en} record was returned`, title_ar: `أُعيد سجل في ${ar}`,
  body_en: `A ${en.toLowerCase()} record was returned for correction.`,
  body_ar: `أُعيد سجل في ${ar} للتصحيح.`,
  link: '/admin/settings/alerts/automation-flows',
});

const pack = (
  id: string, sector: string, sector_en: string, sector_ar: string,
  name_en: string, name_ar: string, description_en: string, description_ar: string,
  withRegister: boolean,
): SectorBlueprint => ({
  id, sector, sector_en, sector_ar, version: 1, name_en, name_ar, description_en, description_ar,
  rules: [
    ...(withRegister ? [idle(name_en, name_ar), returned(name_en, name_ar)] : []),
    weekly(name_en, name_ar),
    report(name_en, name_ar),
  ],
});


/** Zero-Code Starters: one-click PMO governance templates over the existing
 * automation-flows engine and the existing portfolios (a direct project
 * grouping). No programme layer and no Project Group: portfolios group
 * projects directly, advanced features stay optional in Settings. */
const starter = (
  suffix: string, kind: BlueprintRuleKind,
  trigger: BlueprintRuleTemplate['trigger'], action: BlueprintRuleTemplate['action'],
  name_en: string, name_ar: string, title_en: string, title_ar: string,
  body_en: string, body_ar: string, link: string,
): BlueprintRuleTemplate => ({ suffix, kind, trigger, action, name_en, name_ar, title_en, title_ar, body_en, body_ar, link });

export const ZERO_CODE_STARTERS: SectorBlueprint = {
  id: 'zero-code-pmo-starters', sector: 'pmo', sector_en: 'PMO starters', sector_ar: 'قوالب PMO الجاهزة',
  version: 1,
  name_en: 'Zero-Code PMO starters', name_ar: 'قوالب PMO الجاهزة دون كود',
  description_en: 'One-click intake, gate completeness, change impact, delay and critical-risk escalation, cross-portfolio resource conflict, Steering preparation, closure conditions and automatic benefits follow-up. Portfolios group projects directly; no programme layer.',
  description_ar: 'بنقرة واحدة: الاستقبال، اكتمال البوابة، أثر طلب التغيير، تصعيد التأخير والمخاطر الحرجة، تعارض الموارد عبر المحافظ، تحضير اجتماع Steering، شروط الإغلاق، وإنشاء متابعة المنافع تلقائيًا. المحافظ تجمع المشاريع مباشرة دون طبقة برنامج.',
  rules: [
    starter('intake', 'rule', 'register_submitted', 'notify',
      'Intake', 'الاستقبال', 'New intake submitted', 'استقبال جديد مُقدَّم',
      'A new intake record {{record}} was submitted in {{register}}; triage it and assign an owner.',
      'قُدّم سجل استقبال جديد {{record}} في {{register}}؛ فرزْه وعيّن مسؤولًا عنه.',
      '/admin/settings/alerts/automation-flows'),
    starter('gate-completeness', 'loop', 'register_review_idle', 'escalate',
      'Gate completeness check', 'فحص اكتمال البوابة', 'Gate record is incomplete', 'سجل البوابة غير مكتمل',
      'Gate record {{record}} has waited in review for {{days}} days; complete the missing gate evidence.',
      'سجل البوابة {{record}} ينتظر في المراجعة منذ {{days}} يومًا؛ أكمل أدلة البوابة الناقصة.',
      '/admin/settings/alerts/automation-flows'),
    starter('change-impact', 'rule', 'register_version', 'notify',
      'Change request and impact', 'طلب التغيير وأثره', 'Change version created', 'أُنشئت نسخة تغيير',
      'A new version of {{record}} was created; assess schedule, cost, scope and portfolio impact before approval.',
      'أُنشئت نسخة جديدة من {{record}}؛ قيّم أثر الجدول والكلفة والنطاق والمحفظة قبل الاعتماد.',
      '/admin/settings/alerts/automation-flows'),
    starter('delay-critical-risk', 'escalation', 'register_approval_idle', 'escalate',
      'Delay and critical-risk escalation', 'تصعيد التأخير والمخاطر الحرجة',
      'Approval is delayed', 'الاعتماد متأخر',
      'Record {{record}} has waited in approval for {{days}} days; escalate delay and critical risks to the portfolio owner.',
      'السجل {{record}} ينتظر الاعتماد منذ {{days}} يومًا؛ صعّد التأخير والمخاطر الحرجة إلى مسؤول المحفظة.',
      '/admin/settings/alerts/automation-flows'),
    starter('resource-conflict', 'report', 'scheduled_report', 'notify',
      'Cross-portfolio resource conflict', 'تعارض الموارد عبر المحافظ',
      'Check cross-portfolio resource conflicts', 'افحص تعارض الموارد عبر المحافظ',
      'Open Portfolios and Capacity to resolve resource conflicts across portfolios before they delay delivery.',
      'افتح المحافظ والطاقة لحل تعارض الموارد عبر المحافظ قبل أن يؤخر التسليم.',
      '/reports'),
    starter('steering-prep', 'report', 'scheduled_report', 'notify',
      'Steering meeting preparation', 'تحضير اجتماع Steering',
      'Prepare the Steering meeting', 'حضّر اجتماع Steering',
      'Prepare the Steering pack from the Report Center: portfolio exceptions, critical risks, decisions and benefits.',
      'حضّر حزمة Steering من مركز التقارير: استثناءات المحافظ والمخاطر الحرجة والقرارات والمنافع.',
      '/reports'),
    starter('closure-conditions', 'rule', 'register_approved', 'notify',
      'Closure conditions', 'شروط الإغلاق', 'Closure conditions check', 'فحص شروط الإغلاق',
      'Record {{record}} was approved; verify closure conditions, lessons, documents and benefits ownership.',
      'اعتُمد السجل {{record}}؛ تحقق من شروط الإغلاق والدروس والمستندات ومسؤولية المنافع.',
      '/admin/settings/alerts/automation-flows'),
    starter('benefits-followup', 'rule', 'register_approved', 'create_followup',
      'Benefits follow-up', 'متابعة المنافع', 'Benefits follow-up created', 'أُنشئت متابعة المنافع',
      'A benefits follow-up entry was created automatically for {{record}}; assign the benefits owner and review date.',
      'أُنشئت متابعة منافع تلقائيًا للسجل {{record}}؛ عيّن مسؤول المنافع وتاريخ المراجعة.',
      '/admin/settings/alerts/automation-flows'),
  ],
};

export const SECTOR_BLUEPRINTS: readonly SectorBlueprint[] = [
  ZERO_CODE_STARTERS,
  pack('telecom-site-delivery', 'telecom', 'Telecom', 'الاتصالات',
    'Telecom site delivery', 'تسليم مواقع الاتصالات',
    'Idle site records escalate, returned records notify, the weekly status loop and a report digest run on schedule.',
    'تصعيد سجلات المواقع الخاملة، وإشعار بالسجلات المُعادة، وحلقة الحالة الأسبوعية، وملخص تقارير مجدول.', true),
  pack('telecom-acceptance-handover', 'telecom', 'Telecom', 'الاتصالات',
    'Telecom acceptance and handover', 'قبول وتسليم الاتصالات',
    'Acceptance records that stall escalate before handover slips; weekly loop and report digest included.',
    'تصعيد سجلات القبول المتوقفة قبل انزلاق التسليم، مع الحلقة الأسبوعية وملخص التقارير.', true),
  pack('telecom-operations', 'telecom', 'Telecom', 'الاتصالات',
    'Telecom operations watch', 'مراقبة تشغيل الاتصالات',
    'Operations watch without any register binding: weekly status loop and scheduled report digest only.',
    'مراقبة تشغيل دون ربط بأي سجل: حلقة الحالة الأسبوعية وملخص التقارير المجدول فقط.', false),
  pack('construction-delivery', 'construction', 'Construction', 'الإنشاءات',
    'Construction delivery', 'تسليم الإنشاءات',
    'Idle and returned construction records, weekly status loop and report digest.',
    'سجلات إنشاءات خاملة ومُعادة، وحلقة الحالة الأسبوعية، وملخص التقارير.', true),
  pack('energy-utilities', 'energy', 'Energy and utilities', 'الطاقة والمرافق',
    'Energy and utilities operations', 'تشغيل الطاقة والمرافق',
    'Idle and returned operations records, weekly status loop and report digest.',
    'سجلات تشغيل خاملة ومُعادة، وحلقة الحالة الأسبوعية، وملخص التقارير.', true),
  pack('healthcare-projects', 'healthcare', 'Healthcare', 'الرعاية الصحية',
    'Healthcare projects', 'مشاريع الرعاية الصحية',
    'Idle and returned project records, weekly status loop and report digest.',
    'سجلات مشاريع خاملة ومُعادة، وحلقة الحالة الأسبوعية، وملخص التقارير.', true),
  pack('education-programmes', 'education', 'Education', 'التعليم',
    'Education delivery', 'تسليم التعليم',
    'Idle and returned delivery records, weekly status loop and report digest. No programme layer is required.',
    'سجلات تسليم خاملة ومُعادة، وحلقة الحالة الأسبوعية، وملخص التقارير. لا طبقة برنامج إجبارية.', true),
  pack('logistics-operations', 'logistics', 'Logistics', 'اللوجستيات',
    'Logistics operations', 'عمليات اللوجستيات',
    'Idle and returned operations records, weekly status loop and report digest.',
    'سجلات عمليات خاملة ومُعادة، وحلقة الحالة الأسبوعية، وملخص التقارير.', true),
  // Optional Project Board starter (99950): applying it creates only the
  // ordinary steering-prep/report flows; the board itself is a
  // steering_committees row with scope_kind='project' and the three
  // standard seats, enabled from governance.project_board_enabled.
  pack('project-board-optional', 'pmo', 'PMO governance', 'حوكمة PMO',
    'Optional Project Board', 'مجلس مشروع اختياري',
    'Optional Project Board over the steering committee: executive, senior user and senior supplier seats, weekly status loop and report digest. Off until governance.project_board_enabled is switched on.',
    'مجلس مشروع اختياري فوق اللجنة العليا: مقاعد الرئيس التنفيذي والمستخدم الأعلى والمورّد الأعلى، وحلقة حالة أسبوعية وملخص تقارير. متوقف حتى تفعيل governance.project_board_enabled.', false),
  pack('public-sector-general', 'public', 'Public sector and general', 'القطاع العام وعام',
    'General governance pack', 'حزمة الحوكمة العامة',
    'Sector-neutral pack: idle escalation, returned notice, weekly status loop and report digest.',
    'حزمة محايدة قطاعيًا: تصعيد الخامل، وإشعار المُعاد، وحلقة الحالة الأسبوعية، وملخص التقارير.', true),
];

export const blueprintById = (id: string): SectorBlueprint | undefined =>
  SECTOR_BLUEPRINTS.find((b) => b.id === id);

export const blueprintNeedsRegister = (b: SectorBlueprint): boolean =>
  b.rules.some((r) => r.trigger.startsWith('register_'));

/** Build the ordinary automation-flow bodies an apply would create. Pure: preview and apply share it. */
export function buildBlueprintFlows(b: SectorBlueprint, p: BlueprintParams) {
  const audience = p.audience_module
    ? { type: 'module', module: p.audience_module }
    : { type: 'system_admin' };
  return b.rules.map((r) => {
    const trigger: Record<string, unknown> =
      r.trigger === 'register_idle'
        ? { kind: 'record_idle', register_key: p.register_key, state: 'entry', days: p.idle_days }
        : r.trigger === 'register_review_idle'
          ? { kind: 'record_idle', register_key: p.register_key, state: 'in_review', days: p.idle_days }
          : r.trigger === 'register_approval_idle'
            ? { kind: 'record_idle', register_key: p.register_key, state: 'in_approval', days: p.idle_days }
            : r.trigger === 'register_returned'
              ? { kind: 'state_changed', register_key: p.register_key, to: ['returned'] }
              : r.trigger === 'register_submitted'
                ? { kind: 'state_changed', register_key: p.register_key, to: ['submitted'] }
                : r.trigger === 'register_approved'
                  ? { kind: 'state_changed', register_key: p.register_key, to: ['approved'] }
                  : r.trigger === 'register_version'
                    ? { kind: 'record_event', register_key: p.register_key, event: 'updated' }
                    : r.trigger === 'weekly_status_missing'
                      ? { kind: 'weekly_status_missing' }
                      : { kind: 'scheduled', every_hours: p.report_every_hours };
    return {
      code: `${p.instance_code}-${r.suffix}`.slice(0, 61),
      name_en: r.name_en,
      name_ar: r.name_ar,
      trigger,
      conditions: null,
      actions: r.action === 'create_followup'
        ? [
          { type: 'create', register_key: p.register_key, fields: {} },
          {
            type: 'notify', audience,
            title_en: r.title_en, title_ar: r.title_ar,
            body_en: r.body_en, body_ar: r.body_ar, link: r.link,
          },
        ]
        : [{
          type: r.action, audience,
          title_en: r.title_en, title_ar: r.title_ar,
          body_en: r.body_en, body_ar: r.body_ar, link: r.link,
        }],
      enabled: p.enabled_on_apply,
      blueprint_rule_kind: r.kind,
    };
  });
}

/**
 * AUTO-13 chain packs (migration 999606): six ready end-to-end chains over
 * the one automation-flows engine. A pack lists its rules with full
 * trigger/conditions/actions, the settings switches, registers, roles,
 * jobs and links it needs; readiness/preview/activate/deactivate live in
 * AutomationFlowsService + automation_chain_pack_* (reversible).
 * Source/target registers are admin-picked from the live catalogue where a
 * pack has no proven default; readiness reports an inactive register
 * instead of inventing one.
 */
interface ChainPackRule {
  suffix: string;
  name_en: string;
  name_ar: string;
  trigger: Record<string, unknown>;
  conditions: Record<string, unknown> | null;
  actions: Record<string, unknown>[];
  link_rule?: { link_field: string; from: 'source' | 'target' };
}

export interface ChainPack {
  id: string;
  name_en: string;
  name_ar: string;
  description_en: string;
  description_ar: string;
  required_switches: string[];
  /** LINK-10: proven default registers the pack runs on with no picking. */
  default_source: string;
  default_target: string;
  registers: string[];
  roles: string[];
  jobs: string[];
  links: string[];
  rules: ChainPackRule[];
}

export interface ChainPackParams {
  instance_code: string;
  source_register: string | null;
  target_register: string | null;
  link_field: string | null;
  enabled_on_apply: boolean;
}

const notifyAdmins = (en: string, ar: string): Record<string, unknown> => ({
  type: 'notify', audience: { type: 'system_admin' },
  title_en: en, title_ar: ar, body_en: en, body_ar: ar,
  link: '/admin/settings/alerts/automation-flows',
});

export const CHAIN_PACKS: readonly ChainPack[] = [
  {
    id: 'chain-acquisition-permits',
    name_en: 'Acquisition approved to HSE permit draft',
    name_ar: 'اعتماد الاستحواذ إلى مسودة تصريح HSE',
    description_en: 'An approved acquisition opens one linked permit draft with an owner.',
    description_ar: 'الاستحواذ المعتمد يفتح مسودة تصريح واحدة مرتبطة وبها مسؤول.',
    required_switches: ['enabled', 'event_intake', 'create'],
    default_source: 'acquisition', default_target: 'permits_hse',
    registers: ['acquisition', 'permits_hse'], roles: [], jobs: ['automation_flows'], links: ['acquisition_record_id'],
    rules: [{
      suffix: 'acq-permit', name_en: 'Acquisition to permit', name_ar: 'الاستحواذ إلى التصريح',
      trigger: { kind: 'record_event', event: 'approved' },
      conditions: null,
      actions: [{ type: 'create', register_key: 'permits_hse', fields: { status: 'Applied', valid_from: '{{today}}', valid_to: '{{today+14}}' } }, notifyAdmins('Permit draft created', 'أُنشئت مسودة التصريح')],
      link_rule: { link_field: 'acquisition_record_id', from: 'target' },
    }],
  },
  {
    id: 'chain-site-ready-plan',
    name_en: 'Site ready to PM plan draft',
    name_ar: 'جاهزية الموقع إلى مسودة خطة PM',
    description_en: 'A site reaching the ready state opens a linked PM plan draft and assigns the site team.',
    description_ar: 'الموقع الجاهز يفتح مسودة خطة مرتبطة ويُسند لفريق الموقع.',
    required_switches: ['enabled', 'event_intake', 'create', 'assign'],
    default_source: 'readiness_handover', default_target: 'field_assignments',
    registers: ['readiness_handover', 'field_assignments'], roles: [], jobs: ['automation_flows'], links: ['readiness_record_id'],
    rules: [{
      suffix: 'site-plan', name_en: 'Site ready to plan', name_ar: 'الموقع الجاهز إلى الخطة',
      trigger: { kind: 'state_changed', to: ['approved'] },
      conditions: null,
      actions: [{ type: 'create', register_key: 'field_assignments', fields: { assignment_type: 'Installation', assignment_state: 'open', scope: 'PM plan draft for the ready site' } }, { type: 'assign', site_team: true }],
      link_rule: { link_field: 'readiness_record_id', from: 'target' },
    }],
  },
  {
    id: 'chain-acceptance-handover',
    name_en: 'Acceptance approved to handover ticket',
    name_ar: 'اعتماد القبول إلى تذكرة التسليم',
    description_en: 'Approved acceptance opens one linked handover ticket due in seven days.',
    description_ar: 'القبول المعتمد يفتح تذكرة تسليم واحدة مرتبطة تستحق بعد سبعة أيام.',
    required_switches: ['enabled', 'event_intake', 'create'],
    default_source: 'acceptance_tests', default_target: 'readiness_handover',
    registers: ['acceptance_tests', 'readiness_handover'], roles: [], jobs: ['automation_flows'], links: ['acceptance_record_id'],
    rules: [{
      suffix: 'acc-handover', name_en: 'Acceptance to handover', name_ar: 'القبول إلى التسليم',
      trigger: { kind: 'record_event', event: 'approved' },
      conditions: null,
      actions: [{ type: 'create', register_key: 'readiness_handover', fields: { access_keys_handover_date: '{{today+7}}' } }, notifyAdmins('Handover ticket created', 'أُنشئت تذكرة التسليم')],
      link_rule: { link_field: 'acceptance_record_id', from: 'target' },
    }],
  },
  {
    id: 'chain-critical-issue-risk',
    name_en: 'Critical issue to risk',
    name_ar: 'المشكلة الحرجة إلى خطر',
    description_en: 'A critical issue creates exactly one linked risk; a low issue creates none.',
    description_ar: 'المشكلة الحرجة تنشئ خطرًا واحدًا مرتبطًا؛ والمنخفضة لا تنشئ شيئًا.',
    required_switches: ['enabled', 'event_intake', 'create'],
    default_source: 'issues', default_target: 'risks',
    registers: ['issues', 'risks'], roles: [], jobs: ['automation_flows'], links: ['issue_record_id'],
    rules: [{
      suffix: 'issue-risk', name_en: 'Critical issue to risk', name_ar: 'المشكلة الحرجة إلى الخطر',
      trigger: { kind: 'record_event', register_key: 'issues', event: 'created' },
      conditions: { op: 'and', items: [{ field: 'severity', operator: 'eq', value: 'Critical' }] },
      actions: [{ type: 'create', register_key: 'risks', fields: { risk_statement: '{{source.pending_issue}}', category: 'Quality', probability: 3, impact: 5, target_date: '{{today+14}}', status: 'Open' } }],
      link_rule: { link_field: 'issue_record_id', from: 'target' },
    }],
  },
  {
    id: 'chain-gate-decided',
    name_en: 'Gate decided to follow-up record',
    name_ar: 'قرار البوابة إلى سجل متابعة',
    description_en: 'A gate decision creates the follow-up record and notifies; every action runs, not only notify.',
    description_ar: 'قرار البوابة ينشئ سجل المتابعة ويُشعر؛ كل الإجراءات تعمل لا الإشعار فقط.',
    required_switches: ['enabled', 'event_intake', 'create'],
    default_source: 'pmo_stage_gate_decisions', default_target: 'issues',
    registers: ['issues'], roles: [], jobs: ['automation_flows'], links: [],
    rules: [{
      suffix: 'gate-followup', name_en: 'Gate decided follow-up', name_ar: 'متابعة قرار البوابة',
      trigger: { kind: 'pmo_event', event: 'gate_decided' },
      conditions: { op: 'and', items: [{ field: 'subject.decision', operator: 'not_empty' }] },
      actions: [{ type: 'create', register_key: 'issues', fields: { pending_issue: 'Gate follow-up: {{subject.gate_key}}', decision: '{{subject.decision}}', raised_date: '{{today}}', due_date: '{{today+7}}', issue_status: 'Open' } },
        notifyAdmins('Gate follow-up created', 'أُنشئت متابعة البوابة')],
    }],
  },
  {
    id: 'chain-demand-accepted',
    name_en: 'Demand accepted to delivery record',
    name_ar: 'قبول الطلب إلى سجل التنفيذ',
    description_en: 'An accepted demand creates the delivery record and notifies the requester.',
    description_ar: 'الطلب المقبول ينشئ سجل التنفيذ ويُشعر مقدم الطلب.',
    required_switches: ['enabled', 'event_intake', 'create'],
    default_source: 'pmo_demands', default_target: 'field_assignments',
    registers: ['field_assignments'], roles: [], jobs: ['automation_flows'], links: [],
    rules: [{
      suffix: 'demand-delivery', name_en: 'Demand accepted delivery', name_ar: 'تنفيذ الطلب المقبول',
      trigger: { kind: 'pmo_event', event: 'demand_accepted' },
      conditions: null,
      actions: [{ type: 'create', register_key: 'field_assignments', fields: { assignment_type: 'Installation', assignment_state: 'open', scope: 'Delivery for the accepted demand' } },
        { type: 'notify', audience: { type: 'explicit' },
          title_en: 'Demand accepted', title_ar: 'قُبل الطلب',
          body_en: 'Your demand was accepted and delivery started.',
          body_ar: 'قُبل طلبك وبدأ التنفيذ.', link: '/admin/settings/alerts/automation-flows' }],
    }],
  },
];

export const chainPackById = (id: string): ChainPack | undefined =>
  CHAIN_PACKS.find((p) => p.id === id);

/** Ordinary automation-flow bodies a chain pack preview/activate would create. Pure. */
export function buildChainPackFlows(pack: ChainPack, p: ChainPackParams) {
  return pack.rules.map((r) => {
    const trigger = { ...r.trigger };
    const sourceRegister = p.source_register ?? pack.default_source;
    const targetRegister = p.target_register ?? pack.default_target;
    if (sourceRegister && !trigger.register_key
        && ['record_event', 'state_changed', 'record_idle', 'version_created'].includes(String(trigger.kind))) {
      trigger.register_key = sourceRegister;
    }
    const actions = r.actions.map((a) => {
      if (a.type !== 'create') return a;
      return {
        ...a,
        register_key: (a.register_key as string | undefined) ?? targetRegister,
        ...((p.link_field ?? r.link_rule?.link_field)
          ? { link_field: p.link_field ?? r.link_rule!.link_field } : {}),
      };
    });
    return {
      code: `${p.instance_code}-${r.suffix}`.slice(0, 61),
      name_en: r.name_en, name_ar: r.name_ar,
      trigger, conditions: r.conditions, actions,
      enabled: p.enabled_on_apply,
    };
  });
}
