import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useUnsavedGuard } from '@/lib/unsavedGuard';
import {
  useInitiationActivate, useInitiationAiDraftApply, useInitiationAiDraftSave,
  useInitiationDashboard, useInitiationDecide, useInitiationExceptionEscalate,
  useInitiationSave,
  useInitiationSteeringDecide, useInitiationSubmit, useInitiationUsers,
  useSteeringMeetingSave, useSteeringVote,
  type InitiationLinkOptions, type InitiationPackage, type InitiationPolicy, type InitiationUser,
} from '@/api/plc22';
import { Select } from '@/components/ui/Select';

const ROLE_CODES = ['admin', 'executive_sponsor', 'sponsor', 'steering_chair', 'steering_member',
  'steering_secretary', 'observer',
  'senior_user', 'senior_supplier', 'pmo', 'project_manager', 'engineer', 'team_member',
  'quality', 'finance', 'acceptance', 'operations', 'contractor', 'assurance'];
const INTERESTS = ['executive', 'senior_user', 'senior_supplier', 'finance', 'risk',
  'quality', 'operations', 'contractor', 'member'];
const NON_VOTING_ROLES = ['admin', 'pmo', 'steering_secretary', 'observer', 'project_manager'];
const DECISION_KINDS = ['business_case', 'charter', 'stage_gate', 'exception',
  'closure', 'benefits', 'steering'];

interface AssignmentDraft {
  userId: string; roleCode: string; isPrimary?: boolean; deputyUserId?: string; scopeKind?: string;
}
interface MemberDraft {
  userId: string; interest: string; deputyUserId?: string; voting?: boolean; veto?: boolean;
  conflictDeclared?: boolean;
}
interface AttendanceRow { present: boolean; userId: string; conflictDeclared: boolean }

/**
 * INIT-01/07/08 in its place on the PLC creation screen: one initiation card,
 * actual Users in addable project roles, one primary Sponsor/Executive, a
 * formed Steering Committee, PMO Controlling by default (Directive only by
 * explicit Admin settings activation), deficiencies in one list, approval
 * separate from activation, PMO dashboard reflection, and visible AI/Ask
 * analysis/Draft with Diff/Review/Approve of the draft only. AI never
 * approves, sends, activates or changes evidence.
 */
export function ProjectInitiationPanel() {
  const { i18n } = useTranslation();
  const ar = i18n.language.startsWith('ar');
  const L = (en: string, arText: string) => (ar ? arText : en);
  const dashboard = useInitiationDashboard();
  const users = useInitiationUsers();
  const save = useInitiationSave();
  const submit = useInitiationSubmit();
  const decide = useInitiationDecide();
  const activate = useInitiationActivate();
  const steeringDecide = useInitiationSteeringDecide();
  const exceptionEscalate = useInitiationExceptionEscalate();
  const steeringVote = useSteeringVote();
  const meetingSave = useSteeringMeetingSave();
  const aiSave = useInitiationAiDraftSave();
  const aiApply = useInitiationAiDraftApply();
  const [delegationValidTo] = useState(() => new Date(Date.now() + 365 * 86400000).toISOString());
  const [selectedId, setSelectedId] = useState('');
  const [reason, setReason] = useState('');
  const [chairId, setChairId] = useState('');
  const [secretaryId, setSecretaryId] = useState('');
  const [voteSeat, setVoteSeat] = useState('');
  const [myVote, setMyVote] = useState('approve');
  const [subjectRef, setSubjectRef] = useState('steering-1');
  const [meetingTitle, setMeetingTitle] = useState('');
  const [meetingAt, setMeetingAt] = useState('');
  const [agenda, setAgenda] = useState('');
  const [minutes, setMinutes] = useState('');
  const [steeringOutcome, setSteeringOutcome] = useState('approved');
  const [decisionKind, setDecisionKind] = useState('steering');
  const [gateDecisionId, setGateDecisionId] = useState('');
  const [quorumPolicyId, setQuorumPolicyId] = useState('');
  const [decisionMeetingId, setDecisionMeetingId] = useState('');
  const [linkEvidence, setLinkEvidence] = useState('');
  const [linkBusinessCase, setLinkBusinessCase] = useState('');
  const [linkCharter, setLinkCharter] = useState('');
  const [followUpTitle, setFollowUpTitle] = useState('');
  const [followUpOwner, setFollowUpOwner] = useState('');
  const [followUpDue, setFollowUpDue] = useState('');
  const [tolLevel, setTolLevel] = useState('stage');
  const [tolMetric, setTolMetric] = useState('costPct');
  const [tolForecast, setTolForecast] = useState('');
  const [tolLimit, setTolLimit] = useState('');
  const [tolCommitment, setTolCommitment] = useState('');
  const [forecastRecordId, setForecastRecordId] = useState('');
  const [escalationReason, setEscalationReason] = useState('');
  const [escalationRecordId, setEscalationRecordId] = useState('');
  const [attendance, setAttendance] = useState<Record<string, AttendanceRow>>({});
  const [aiPath, setAiPath] = useState('charter.purpose');
  const [aiAfter, setAiAfter] = useState('');
  const [aiSource, setAiSource] = useState('');
  const [aiConfidence, setAiConfidence] = useState('0.8');
  const [aiRationale, setAiRationale] = useState('');
  const [form, setForm] = useState<Record<string, string>>({
    code: '', nameEn: '', nameAr: '', type: 'delivery', size: 'large', risk: 'high',
    mandateSource: '', problem: '', options: '', benefits: '', costs: '', risks: '',
    assumptions: '', purpose: '', scopeIn: '', scopeOut: '', deliverables: '',
    evidenceRef: '', traceRefs: '', pmoMode: 'controlling',
    deliveryMethodology: 'waterfall', handoverMode: 'standard',
    sprintLengthDays: '14', wipLimitInProgress: '5', fixFlexTolerance: '10',
  });
  useUnsavedGuard({ scope: 'pages', dirty: Object.values(form).some((v) => v.trim() !== '' && !['delivery', 'large', 'high', 'controlling'].includes(v)), label: 'Project initiation' });
  const [assignments, setAssignments] = useState<AssignmentDraft[]>([
    { userId: '', roleCode: 'executive_sponsor', isPrimary: true, deputyUserId: '', scopeKind: 'project' },
    { userId: '', roleCode: 'project_manager', isPrimary: true, deputyUserId: '', scopeKind: 'project' },
    { userId: '', roleCode: 'pmo', scopeKind: 'portfolio' },
    { userId: '', roleCode: 'senior_user', scopeKind: 'project' },
    { userId: '', roleCode: 'senior_supplier', scopeKind: 'project' },
  ]);
  const [members, setMembers] = useState<MemberDraft[]>([
    { userId: '', interest: 'executive', deputyUserId: '', voting: true, veto: true },
    { userId: '', interest: 'senior_user', deputyUserId: '', voting: true },
    { userId: '', interest: 'senior_supplier', deputyUserId: '', voting: true },
  ]);
  const packages: InitiationPackage[] = dashboard.data?.packages ?? [];
  const selected = packages.find((p) => p.id === selectedId) ?? packages[0];
  const roles = dashboard.data?.roles ?? ROLE_CODES.map((code) => ({ code, label_en: code, label_ar: code }));
  const userOptions: InitiationUser[] = users.data?.items ?? [];
  const primarySponsor = assignments.find((a) => a.roleCode === 'executive_sponsor' && a.isPrimary)?.userId ?? '';
  const pm = assignments.find((a) => a.roleCode === 'project_manager')?.userId ?? '';
  const policy: InitiationPolicy = useMemo(
    () => dashboard.data?.settings ?? selected?.policy ?? {}, [dashboard.data, selected]);
  const linkOptions: InitiationLinkOptions = useMemo(
    () => selected?.link_options ?? {}, [selected]);
  const nonVotingUser = useCallback((userId: string) => assignments.some((a) => a.userId === userId
    && NON_VOTING_ROLES.includes(a.roleCode)) || userId === secretaryId, [assignments, secretaryId]);
  const decisionLinks = [
    { kind: 'evidence', ref: linkEvidence || linkOptions.evidence?.[0]?.ref || '' },
    { kind: 'business_case', ref: linkBusinessCase || selected?.id || '' },
    { kind: 'charter', ref: linkCharter || selected?.id || '' },
  ];
  const decisionFollowUps = followUpTitle && followUpOwner && followUpDue
    ? [{ title: followUpTitle, ownerId: followUpOwner,
         dueAt: new Date(followUpDue).toISOString() }] : [];
  // Recording a new escalation sends numbers and reason only: the
  // escalating actor and time are server-derived, never the current
  // user or a render-time clock claimed by this interface.
  const newEscalationPack = {
    level: tolLevel, metric: tolMetric,
    forecast: Number(tolForecast), limit: Number(tolLimit),
    commitmentAt: tolCommitment ? new Date(tolCommitment).toISOString() : '',
    forecastRecordId,
    escalation: { reason: escalationReason },
  };
  // The exception decision pack reads a prior escalation record back
  // verbatim, with its real escalating actor and server-recorded time.
  const escalationRecords = selected?.exception_escalations ?? [];
  const selectedEscalation = escalationRecords.find(
    (r) => String(r.id) === escalationRecordId)
    ?? escalationRecords.find((r) => r.subject_ref === subjectRef);
  const decisionTolerancePack = selectedEscalation?.tolerance ? {
    level: selectedEscalation.tolerance.level,
    metric: selectedEscalation.tolerance.metric,
    forecast: selectedEscalation.tolerance.forecast,
    limit: selectedEscalation.tolerance.limit,
    commitmentAt: selectedEscalation.tolerance.commitmentAt,
    forecastRecordId: selectedEscalation.tolerance.forecastRecordId,
    escalation: {
      byUserId: selectedEscalation.tolerance.escalation?.byUserId
        ?? selectedEscalation.escalated_by,
      at: selectedEscalation.tolerance.escalation?.at
        ?? selectedEscalation.escalated_at,
      reason: selectedEscalation.tolerance.escalation?.reason ?? '',
    },
  } : undefined;
  const payload = useMemo(() => ({
    identity: { code: form.code, nameEn: form.nameEn, nameAr: form.nameAr, type: form.type,
      size: form.size, risk: form.risk, deliveryMethodology: form.deliveryMethodology,
      handoverMode: form.handoverMode,
      agileBoardConfig: form.deliveryMethodology === 'waterfall' ? {}
        : form.deliveryMethodology === 'scrum'
          ? { scrum: { sprint_length_days: Number(form.sprintLengthDays) || 14 } }
          : form.deliveryMethodology === 'kanban'
            ? { kanban: { wip_limits: { in_progress: Number(form.wipLimitInProgress) || 5 } } }
            : { scrum: { sprint_length_days: Number(form.sprintLengthDays) || 14 },
                kanban: { wip_limits: { in_progress: Number(form.wipLimitInProgress) || 5 } },
                hybrid: { fix_flex_tolerance_percent: Number(form.fixFlexTolerance) || 10 } },
      externalDelivery: assignments.some((a) => a.roleCode === 'contractor') },
    mandate: { source: form.mandateSource, appointedExecutiveId: primarySponsor,
      projectTolerances: { costPct: 10, scheduleDays: 30, benefitShortfallPct: 10 } },
    businessCase: { problem: form.problem, options: form.options.split(',').filter(Boolean),
      benefits: form.benefits.split(',').filter(Boolean), costs: form.costs.split(',').filter(Boolean),
      risks: form.risks.split(',').filter(Boolean), assumptions: form.assumptions.split(',').filter(Boolean),
      ownerId: primarySponsor },
    charter: { purpose: form.purpose, scopeIn: form.scopeIn.split(',').filter(Boolean),
      scopeOut: form.scopeOut.split(',').filter(Boolean),
      deliverables: form.deliverables.split(',').filter(Boolean),
      signedBySponsorId: primarySponsor, delegatedPmId: pm },
    governance: { pmoMode: form.pmoMode, steeringRequired:
      form.size === 'large' || form.risk === 'high' || form.risk === 'critical'
      || form.type === 'strategic' || form.type === 'program' },
    assignments: assignments.filter((a) => a.userId),
    steering: { required: form.size === 'large' || form.risk === 'high' || form.risk === 'critical'
        || form.type === 'strategic' || form.type === 'program',
      chairUserId: chairId || primarySponsor, secretaryUserId: secretaryId,
      quorumPercent: policy.quorumPercent ?? 50,
      majorityRule: policy.majorityRule ?? 'simple_majority_of_eligible_votes',
      meetingCadence: policy.meetingCadence ?? 'monthly_and_exception',
      deputyMayVote: policy.deputyMayVote ?? true,
      vetoInterests: policy.vetoInterests ?? ['executive'],
      members: members.filter((m) => m.userId).map((m) => {
        const voting = m.voting !== false && !nonVotingUser(m.userId);
        const seat = { ...m, voting,
          veto: voting && (policy.vetoInterests ?? ['executive']).includes(m.interest) };
        return m.deputyUserId
          ? { ...seat, delegation: { kinds: ['initiation_package', 'business_case', 'charter',
              'stage_gate', 'exception', 'closure', 'benefits', 'steering'],
              validTo: delegationValidTo } } : seat;
      }) },
    tolerances: policy.tolerances ?? { project: { costPct: 10, scheduleDays: 30, benefitShortfallPct: 10 },
      stage: { costPct: 5, scheduleDays: 14, benefitShortfallPct: 5 },
      workPackage: { costPct: 2, scheduleDays: 5, benefitShortfallPct: 0 } },
    evidence: form.evidenceRef ? [{ kind: 'evidence', ref: form.evidenceRef,
      ownerId: (linkOptions.evidence ?? []).find((x) => x.ref === form.evidenceRef)?.owner_id
        ?? primarySponsor, version: '1' }] : [],
    trace: ['requirement', 'acceptance', 'gate', 'closure', 'benefit'].map((kind) => ({
      kind, ref: form.traceRefs ? `${kind}:${form.traceRefs}` : '', ownerId: pm })),
  }), [form, assignments, members, primarySponsor, pm, chairId, secretaryId, policy, linkOptions, delegationValidTo, nonVotingUser]);

  const field = (name: string, label: string, area = false) => (
    <label key={name} className="block text-sm">{label}
      {area
        ? <textarea className="input mt-1 block w-full" rows={3} data-testid={`init-${name}`}
            value={form[name] ?? ''} onChange={(e) => setForm({ ...form, [name]: e.target.value })} />
        : <input className="input mt-1 block w-full" data-testid={`init-${name}`}
            value={form[name] ?? ''} onChange={(e) => setForm({ ...form, [name]: e.target.value })} />}
    </label>
  );
  const userSelect = (value: string, onChange: (v: string) => void, testid: string) => (
    <Select className="input" data-testid={testid} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{L('Select actual user', 'اختر مستخدمًا فعليًا')}</option>
      {userOptions.map((u) => <option key={u.id} value={u.id}>
        {u.display_name}{u.employee_id ? ` · ${u.employee_id}` : ''} · {(u.system_roles ?? []).join(', ')}</option>)}
    </Select>
  );
  const error = [save, submit, decide, activate, steeringDecide, exceptionEscalate, steeringVote, meetingSave, aiSave, aiApply]
    .find((m) => m.isError)?.error;

  return (
    <main data-testid="project-initiation-panel" className="space-y-6 p-4">
      <header>
        <h1>{L('Project initiation and Steering Committee', 'تأسيس المشروع واللجنة العليا')}</h1>
        <p>{L('One creation card and approvable initiation package. Business Mandate appoints one Executive; the primary Sponsor signs the Charter and delegates the PM. PMO Controlling is default; Directive needs explicit Admin activation and never bypasses Sponsor, Board or independent acceptance. No methodology compliance is claimed.',
          'بطاقة إنشاء واحدة وحزمة تأسيس قابلة للاعتماد. Business Mandate يعين Executive واحدًا؛ الراعي الرئيسي يوقع Charter ويفوض مدير المشروع. PMO Controlling افتراضي؛ Directive بتفعيل Admin صريح وبلا تجاوز راعٍ أو لجنة أو قبول مستقل. لا ادعاء امتثال منهجية.')}</p>
        <p data-testid="init-ai-ask-note">
          <strong>AI/Ask:</strong>{' '}
          {L('visible here for analysis and Drafts under your own permissions, membership and scope, with Diff/Review/Approve of the draft only. AI never approves, sends, activates or changes evidence.',
            'ظاهر هنا للتحليل والمسودات بصلاحياتك وعضويتك ونطاقك، مع Diff/Review/Approve للمسودة فقط. لا يعتمد AI ولا يرسل ولا يفعّل ولا يغير دليلًا.')}{' '}
          <Link className="underline" to="/ask">Ask</Link>
        </p>
      </header>

      <section aria-label={L('PMO initiation dashboard', 'لوحة PMO للتأسيس')} data-testid="init-dashboard">
        <h2>{L('PMO / Dashboard', 'PMO / لوحة المتابعة')}</h2>
        {dashboard.isPending ? <p>{L('Loading…', 'جارٍ التحميل…')}</p> : null}
        <p>{L('Packages', 'الحزم')}: {packages.length} · {L('Steering formed', 'لجان مشكلة')}: {dashboard.data?.steering_formed ?? 0}
          {' '}· {L('Decisions due', 'قرارات مستحقة')}: {dashboard.data?.decisions_due ?? 0}
          {' '}· PMO: {dashboard.data?.settings?.pmoMode ?? 'controlling'}</p>
        <ul>
          {packages.map((p) => (
            <li key={p.id}>
              <button type="button" className="btn" data-testid={`init-package-${p.code}`}
                onClick={() => setSelectedId(p.id)}>{p.code} · {p.status} · v{p.version}</button>
              {' '}{p.steering_committee ? `${L('Steering', 'اللجنة')}: ${p.steering_committee.status}` : ''}
              {' '}· {L('deficiencies', 'نواقص')}: {p.deficiencies?.length ?? 0}
            </li>
          ))}
        </ul>
      </section>

      <section aria-label={L('One initiation card', 'بطاقة تأسيس واحدة')}>
        <h2>{L('One initiation card', 'بطاقة تأسيس واحدة')}</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          {field('code', L('Project code', 'كود المشروع'))}
          {field('nameEn', L('Name (English)', 'الاسم بالإنجليزية'))}
          {field('nameAr', L('Name (Arabic)', 'الاسم بالعربية'))}
          <label className="block text-sm">{L('Type', 'النوع')}
            <Select className="input mt-1 block w-full" value={form.type}
              onChange={(e) => setForm({ ...form, type: e.target.value })}>
              {['delivery', 'program', 'operations', 'strategic'].map((x) => <option key={x}>{x}</option>)}
            </Select></label>
          <label className="block text-sm">{L('Size', 'الحجم')}
            <Select className="input mt-1 block w-full" value={form.size}
              onChange={(e) => setForm({ ...form, size: e.target.value })}>
              {['small', 'medium', 'large'].map((x) => <option key={x}>{x}</option>)}
            </Select></label>
          <label className="block text-sm">{L('Risk', 'المخاطر')}
            <Select className="input mt-1 block w-full" value={form.risk}
              onChange={(e) => setForm({ ...form, risk: e.target.value })}>
              {['low', 'medium', 'high', 'critical'].map((x) => <option key={x}>{x}</option>)}
            </Select></label>
          <label className="block text-sm">PMO
            <Select className="input mt-1 block w-full" data-testid="init-pmo-mode" value={form.pmoMode}
              onChange={(e) => setForm({ ...form, pmoMode: e.target.value })}>
              {['supportive', 'controlling', 'directive', 'strategic'].map((x) => <option key={x}>{x}</option>)}
            </Select></label>
          <label className="block text-sm">{L('Delivery methodology', 'منهجية التسليم')}
            <Select className="input mt-1 block w-full" data-testid="init-methodology" value={form.deliveryMethodology}
              onChange={(e) => setForm({ ...form, deliveryMethodology: e.target.value })}>
              <option value="waterfall">{L('Waterfall (MS1-MS10)', 'الشلال (MS1-MS10)')}</option>
              <option value="scrum">{L('Scrum', 'سكرم')}</option>
              <option value="kanban">{L('Kanban', 'كانبان')}</option>
              <option value="hybrid">{L('Hybrid (stage gates + Agile)', 'الهجين (بوابات مراحل + أجايل)')}</option>
            </Select></label>
          {form.deliveryMethodology === 'waterfall' && (
            <p className="text-sm text-mute" data-testid="init-methodology-fields">
              {L('Waterfall steps: MS1-MS10 stage gates with sequential approval; no sprint or WIP fields apply.',
                 'خطوات الشلال: بوابات MS1-MS10 باعتماد متسلسل؛ لا تنطبق حقول السبرنت أو WIP.')}</p>)}
          {(form.deliveryMethodology === 'scrum' || form.deliveryMethodology === 'hybrid') && (
            <label className="block text-sm">{L('Sprint length (days)', 'طول السبرنت (أيام)')}
              <input type="number" min={1} max={60} className="input mt-1 block w-full"
                data-testid="init-sprint-days" value={form.sprintLengthDays}
                onChange={(e) => setForm({ ...form, sprintLengthDays: e.target.value })} /></label>)}
          {(form.deliveryMethodology === 'kanban' || form.deliveryMethodology === 'hybrid') && (
            <label className="block text-sm">{L('Kanban WIP limit (in progress)', 'حد WIP للكانبان (قيد التنفيذ)')}
              <input type="number" min={1} max={1000} className="input mt-1 block w-full"
                data-testid="init-wip-limit" value={form.wipLimitInProgress}
                onChange={(e) => setForm({ ...form, wipLimitInProgress: e.target.value })} /></label>)}
          {form.deliveryMethodology === 'hybrid' && (
            <label className="block text-sm">{L('Hybrid Fix/Flex tolerance (%)', 'سماحية Fix/Flex للهجين (%)')}
              <input type="number" min={0} max={100} className="input mt-1 block w-full"
                data-testid="init-fix-flex" value={form.fixFlexTolerance}
                onChange={(e) => setForm({ ...form, fixFlexTolerance: e.target.value })} /></label>)}
          {(form.deliveryMethodology === 'scrum' || form.deliveryMethodology === 'hybrid') && (
            <p className="text-sm text-mute" data-testid="init-methodology-roles">
              {L('Scrum steps: backlog, sprint planning, daily standup, review and retrospective; Product Owner and Scrum Master roles are required after creation.',
                 'خطوات سكرم: قائمة الأعمال، تخطيط السبرنت، الاجتماع اليومي، المراجعة والاسترجاع؛ دورا Product Owner وScrum Master مطلوبان بعد الإنشاء.')}</p>)}
          {form.deliveryMethodology === 'kanban' && (
            <p className="text-sm text-mute" data-testid="init-methodology-roles">
              {L('Kanban steps: continuous flow board with WIP limits, swimlanes and service classes; no sprint fields apply.',
                 'خطوات كانبان: لوحة تدفق مستمر بحدود WIP ومسارات وفئات خدمة؛ لا تنطبق حقول السبرنت.')}</p>)}
          <label className="block text-sm">{L('Handover mode', 'وضع التسليم')}
            <Select className="input mt-1 block w-full" data-testid="init-handover-mode" value={form.handoverMode}
              onChange={(e) => setForm({ ...form, handoverMode: e.target.value })}>
              <option value="standard">{L('Standard', 'قياسي')}</option>
              <option value="agile_release">{L('Agile release', 'إصدار أجايل')}</option>
              <option value="hybrid_stage_gate">{L('Hybrid stage gate', 'بوابة مرحلة هجينة')}</option>
            </Select></label>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {field('mandateSource', 'Business Mandate', true)}
          {field('problem', L('Business Case problem', 'مشكلة Business Case'), true)}
          {field('options', L('Options (comma separated)', 'الخيارات (بفواصل)'))}
          {field('benefits', L('Benefits (comma separated)', 'المنافع (بفواصل)'))}
          {field('costs', L('Costs (comma separated)', 'الكلفة (بفواصل)'))}
          {field('risks', L('Risks (comma separated)', 'المخاطر (بفواصل)'))}
          {field('assumptions', L('Assumptions (comma separated)', 'الافتراضات (بفواصل)'))}
          {field('purpose', L('Charter purpose', 'غرض Charter'), true)}
          {field('scopeIn', L('Scope in (comma separated)', 'النطاق داخل (بفواصل)'))}
          {field('scopeOut', L('Scope out (comma separated)', 'النطاق خارج (بفواصل)'))}
          {field('deliverables', L('Deliverables (comma separated)', 'التسليمات (بفواصل)'))}
          <label className="block text-sm">{L('Evidence record (live)', 'سجل دليل حي')}
            <Select className="input mt-1 block w-full" data-testid="init-evidenceRef"
              value={form.evidenceRef}
              onChange={(e) => setForm({ ...form, evidenceRef: e.target.value })}>
              <option value="">{L('Select a live evidence record for this package/project', 'اختر سجل دليل حيًا لهذه الحزمة/المشروع')}</option>
              {(linkOptions.evidence ?? []).map((x) => (
                <option key={x.ref} value={x.ref}>{x.record_kind} · {x.title || x.ref}</option>))}
            </Select></label>
          {field('traceRefs', L('Trace reference suffix', 'لاحقة مرجع التتبع'))}
        </div>
      </section>

      <section aria-label={L('Actual users and roles', 'مستخدمون فعليون وأدوار')}>
        <h2>{L('Actual Users, addable roles, scope and separate actions', 'مستخدمون فعليون وأدوار قابلة للإضافة ونطاق وأفعال منفصلة')}</h2>
        {assignments.map((a, i) => (
          <div key={i} className="flex flex-wrap gap-2">
            {userSelect(a.userId, (v) => setAssignments(assignments.map((x, j) => j === i ? { ...x, userId: v } : x)), `init-assignment-user-${i}`)}
            <Select className="input" value={a.roleCode} data-testid={`init-assignment-role-${i}`}
              onChange={(e) => setAssignments(assignments.map((x, j) => j === i ? { ...x, roleCode: e.target.value } : x))}>
              {roles.map((r) => <option key={r.code} value={r.code}>{ar ? r.label_ar : r.label_en}</option>)}
            </Select>
            <Select className="input" value={a.scopeKind ?? 'project'}
              onChange={(e) => setAssignments(assignments.map((x, j) => j === i ? { ...x, scopeKind: e.target.value } : x))}>
              {['system', 'organization', 'portfolio', 'project', 'stage', 'work_package', 'record'].map((x) => <option key={x}>{x}</option>)}
            </Select>
            <label><input type="checkbox" checked={Boolean(a.isPrimary)}
              onChange={(e) => setAssignments(assignments.map((x, j) => j === i ? { ...x, isPrimary: e.target.checked } : x))} />
              {L('Primary', 'رئيسي')}</label>
            {userSelect(a.deputyUserId ?? '', (v) => setAssignments(assignments.map((x, j) => j === i ? { ...x, deputyUserId: v } : x)), `init-assignment-deputy-${i}`)}
          </div>
        ))}
        <button type="button" className="btn" onClick={() => setAssignments([...assignments,
          { userId: '', roleCode: 'team_member', scopeKind: 'work_package' }])}>
          {L('Add role assignment', 'إضافة إسناد دور')}</button>
      </section>

      <section aria-label={L('Steering Committee formation', 'تشكيل اللجنة العليا')}>
        <h2>{L('Steering Committee formation', 'تشكيل اللجنة العليا')}</h2>
        <p>{L('Executive, Senior User and Senior Supplier interests; quorum, deputy, conflict recusal and veto by stored settings. Silence is not approval. PMO, Admin, secretary, observer and PM never vote.',
          'مصالح Executive وSenior User وSenior Supplier؛ نصاب وبديل وتنحي تضارب ونقض بالإعدادات المخزنة. الصمت ليس موافقة. PMO وAdmin والسكرتير والمراقب ومدير المشروع لا يصوتون.')}</p>
        <p data-testid="init-policy">{L('Stored policy', 'السياسة المخزنة')}: quorum {policy.quorumPercent ?? 50}% · {policy.majorityRule ?? 'simple_majority_of_eligible_votes'}
          {' '}· veto {(policy.vetoInterests ?? ['executive']).join(', ')}
          {' '}· deputy {policy.deputyMayVote === false ? L('cannot vote', 'لا يصوت') : L('may vote', 'قد يصوت')}
          {' '}· {policy.meetingCadence ?? 'monthly_and_exception'}</p>
        <div className="flex flex-wrap gap-2">
          <label className="text-sm">{L('Chair (actual user)', 'الرئيس (مستخدم فعلي)')}
            {userSelect(chairId, setChairId, 'init-chair')}</label>
          <label className="text-sm">{L('Secretary (actual user)', 'السكرتير (مستخدم فعلي)')}
            {userSelect(secretaryId, setSecretaryId, 'init-secretary')}</label>
        </div>
        {members.map((m, i) => (
          <div key={i} className="flex flex-wrap gap-2">
            {userSelect(m.userId, (v) => setMembers(members.map((x, j) => j === i ? { ...x, userId: v } : x)), `init-member-user-${i}`)}
            <Select className="input" value={m.interest} data-testid={`init-member-interest-${i}`}
              onChange={(e) => setMembers(members.map((x, j) => j === i ? { ...x, interest: e.target.value } : x))}>
              {INTERESTS.map((x) => <option key={x}>{x}</option>)}
            </Select>
            {userSelect(m.deputyUserId ?? '', (v) => setMembers(members.map((x, j) => j === i ? { ...x, deputyUserId: v } : x)), `init-member-deputy-${i}`)}
            <label><input type="checkbox" data-testid={`init-member-voting-${i}`}
              checked={m.voting !== false && !nonVotingUser(m.userId)}
              disabled={nonVotingUser(m.userId)}
              onChange={(e) => setMembers(members.map((x, j) => j === i ? { ...x, voting: e.target.checked } : x))} />
              {L('Voting seat', 'مقعد مصوت')}{nonVotingUser(m.userId)
                ? ` (${L('non-voting by office', 'غير مصوت بحكم الدور')})` : ''}</label>
            <label><input type="checkbox" checked={Boolean(m.conflictDeclared)}
              onChange={(e) => setMembers(members.map((x, j) => j === i ? { ...x, conflictDeclared: e.target.checked } : x))} />
              {L('Conflict declared', 'تضارب معلن')}</label>
          </div>
        ))}
        <button type="button" className="btn" onClick={() => setMembers([...members,
          { userId: '', interest: 'member', voting: true }])}>{L('Add committee member', 'إضافة عضو لجنة')}</button>
      </section>

      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-accent" data-testid="init-save" disabled={save.isPending}
          onClick={() => save.mutate({ id: selected?.status === 'draft' || selected?.status === 'returned' ? selected.id : undefined,
            payload, idempotencyKey: `init-${form.code}` },
            { onSuccess: (r) => setSelectedId(r.id) })}>
          {L('Save initiation card', 'حفظ بطاقة التأسيس')}</button>
        <button type="button" className="btn" data-testid="init-submit" disabled={!selected || submit.isPending}
          onClick={() => selected && submit.mutate({ id: selected.id })}>
          {L('Submit frozen package', 'إرسال الحزمة المجمدة')}</button>
      </div>
      {save.data?.deficiencies?.length ? (
        <section data-testid="init-deficiencies"><h2>{L('One deficiency list', 'قائمة نواقص واحدة')}</h2>
          <ul>{save.data.deficiencies.map((d, i) => (
            <li key={i}><Link className="underline" to={d.link}>{d.section}:{d.field}</Link>
              {' '}· {ar ? d.message_ar : d.message_en} · {d.owner_role}</li>))}</ul>
        </section>) : null}
      {selected?.deficiencies?.length ? (
        <section data-testid="init-selected-deficiencies"><h2>{L('Selected package deficiencies', 'نواقص الحزمة المختارة')}</h2>
          <ul>{selected.deficiencies.map((d, i) => (
            <li key={i}>{d.section}:{d.field} · {ar ? d.message_ar : d.message_en}</li>))}</ul>
        </section>) : null}

      {selected ? (
        <section aria-label={L('Decision and activation', 'القرار والتفعيل')} data-testid="init-decision">
          <h2>{selected.code} · {selected.status}</h2>
          <p>{L('Each voter casts their own live vote (or the named deputy inside a limited delegation). Nobody records votes for others; minutes are a record, not a decision.',
            'كل مصوت يدلي بصوته الحي بنفسه (أو البديل المسمى ضمن تفويض محدود). لا أحد يسجل أصوات غيره؛ المحضر سجل لا قرار.')}</p>
          <div className="flex flex-wrap gap-2">
            <label className="text-sm">{L('Seat', 'المقعد')}
              <Select className="input" data-testid="init-vote-seat" value={voteSeat}
                onChange={(e) => setVoteSeat(e.target.value)}>
                <option value="">{L('My own seat', 'مقعدي')}</option>
                {(selected.steering_committee?.members ?? []).map((m) => (
                  <option key={m.user_id} value={m.user_id} disabled={!m.voting}>
                    {m.interest} · {m.user_id}{m.voting ? '' : ` · ${L('non-voting', 'غير مصوت')}`}</option>))}
              </Select></label>
            <label className="text-sm">{L('My vote', 'صوتي')}
              <Select className="input" data-testid="init-my-vote" value={myVote}
                onChange={(e) => setMyVote(e.target.value)}>
                {['approve', 'reject', 'abstain', 'veto', 'recused'].map((x) => <option key={x}>{x}</option>)}
              </Select></label>
            <label className="text-sm">{L('Subject reference', 'مرجع الموضوع')}
              <input className="input" data-testid="init-subject-ref" value={subjectRef}
                onChange={(e) => setSubjectRef(e.target.value)} /></label>
            <button type="button" className="btn" data-testid="init-cast-vote"
              onClick={() => steeringVote.mutate({ id: selected.id, kind: decisionKind,
                subjectRef, onBehalfOfUserId: voteSeat || undefined, vote: myVote, reason,
                meetingId: decisionMeetingId || undefined,
                quorumPolicyId: quorumPolicyId || undefined })}>
              {L('Cast my live vote', 'إدلاء بصوتي الحي')}</button>
            <button type="button" className="btn" data-testid="init-cast-package-vote"
              onClick={() => steeringVote.mutate({ id: selected.id, kind: 'initiation_package',
                subjectRef: selected.fingerprint ?? selected.id,
                onBehalfOfUserId: voteSeat || undefined, vote: myVote, reason,
                quorumPolicyId: quorumPolicyId || undefined })}>
              {L('Vote on initiation package', 'تصويت على حزمة التأسيس')}</button>
          </div>
          <ul>{(selected.votes ?? []).map((v) => (
            <li key={v.id}>{v.kind} · {v.subject_ref} · {v.vote} · {v.voter_id}</li>))}</ul>
          <div className="grid gap-3 sm:grid-cols-3" data-testid="init-decision-pack">
            <label className="block text-sm">{L('Decision kind', 'نوع القرار')}
              <Select className="input mt-1 block w-full" data-testid="init-decision-kind"
                value={decisionKind} onChange={(e) => setDecisionKind(e.target.value)}>
                {DECISION_KINDS.map((x) => <option key={x}>{x}</option>)}
              </Select></label>
            <label className="block text-sm">{L('Gate decision (live, required for stage_gate)', 'قرار البوابة (حي، إلزامي لـstage_gate)')}
              <Select className="input mt-1 block w-full" data-testid="init-gate-decision"
                value={gateDecisionId} onChange={(e) => setGateDecisionId(e.target.value)}>
                <option value="">{L('Select live gate decision', 'اختر قرار بوابة حيًا')}</option>
                {(linkOptions.gate_decisions ?? []).map((x) => (
                  <option key={x.ref} value={x.ref}>{x.decision} · {x.ref}</option>))}
              </Select></label>
            <label className="block text-sm">{L('Quorum policy (required: named active or stored active default)', 'سياسة النصاب (إلزامية: مسماة نشطة أو افتراضية مخزنة نشطة)')}
              <Select className="input mt-1 block w-full" data-testid="init-quorum-policy"
                value={quorumPolicyId} onChange={(e) => setQuorumPolicyId(e.target.value)}>
                <option value="">{L('Stored default quorum policy', 'سياسة النصاب الافتراضية المخزنة')}
                  {linkOptions.default_quorum_policy_id ? ` · ${linkOptions.default_quorum_policy_id}` : ''}</option>
                {(linkOptions.quorum_policies ?? []).map((x) => (
                  <option key={x.ref} value={x.ref}>{x.area} · {x.register_key} · {x.ref}</option>))}
              </Select></label>
            <label className="block text-sm">{L('Held meeting', 'اجتماع منعقد')}
              <Select className="input mt-1 block w-full" data-testid="init-decision-meeting"
                value={decisionMeetingId} onChange={(e) => setDecisionMeetingId(e.target.value)}>
                <option value="">{L('No meeting (live votes only)', 'بلا اجتماع (أصوات حية فقط)')}</option>
                {(selected.meetings ?? []).filter((mt) => mt.status === 'held').map((mt) => (
                  <option key={mt.id} value={mt.id}>{mt.title} · {mt.scheduled_at}</option>))}
              </Select></label>
            <label className="block text-sm">{L('Evidence record (live)', 'سجل دليل حي')}
              <Select className="input mt-1 block w-full" data-testid="init-link-evidence"
                value={linkEvidence} onChange={(e) => setLinkEvidence(e.target.value)}>
                <option value="">{L('Select live evidence record', 'اختر سجل دليل حيًا')}</option>
                {(linkOptions.evidence ?? []).map((x) => (
                  <option key={x.ref} value={x.ref}>{x.record_kind} · {x.title || x.ref}</option>))}
              </Select></label>
            <label className="block text-sm">Business Case
              <Select className="input mt-1 block w-full" data-testid="init-link-business-case"
                value={linkBusinessCase} onChange={(e) => setLinkBusinessCase(e.target.value)}>
                {(linkOptions.business_case ?? [{ ref: selected.id, title: selected.code }]).map((x) => (
                  <option key={x.ref} value={x.ref}>{x.title || x.ref}</option>))}
              </Select></label>
            <label className="block text-sm">Charter
              <Select className="input mt-1 block w-full" data-testid="init-link-charter"
                value={linkCharter} onChange={(e) => setLinkCharter(e.target.value)}>
                {(linkOptions.charter ?? [{ ref: selected.id, title: selected.code }]).map((x) => (
                  <option key={x.ref} value={x.ref}>{x.title || x.ref}</option>))}
              </Select></label>
            <label className="block text-sm">{L('Follow-up title (required)', 'عنوان المتابعة (إلزامي)')}
              <input className="input mt-1 block w-full" data-testid="init-followup-title"
                value={followUpTitle} onChange={(e) => setFollowUpTitle(e.target.value)} /></label>
            <label className="block text-sm">{L('Follow-up owner (required)', 'مالك المتابعة (إلزامي)')}
              {userSelect(followUpOwner, setFollowUpOwner, 'init-followup-owner')}</label>
            <label className="block text-sm">{L('Follow-up due (required)', 'موعد المتابعة (إلزامي)')}
              <input className="input mt-1 block w-full" type="datetime-local"
                data-testid="init-followup-due" value={followUpDue}
                onChange={(e) => setFollowUpDue(e.target.value)} /></label>
          </div>
          {decisionKind === 'exception' ? (
            <div className="grid gap-3 sm:grid-cols-3" data-testid="init-tolerance-pack">
              <label className="block text-sm">{L('Tolerance level', 'مستوى السماح')}
                <Select className="input mt-1 block w-full" data-testid="init-tol-level"
                  value={tolLevel} onChange={(e) => setTolLevel(e.target.value)}>
                  {['project', 'stage', 'work_package'].map((x) => <option key={x}>{x}</option>)}
                </Select></label>
              <label className="block text-sm">{L('Tolerance metric', 'مقياس السماح')}
                <Select className="input mt-1 block w-full" data-testid="init-tol-metric"
                  value={tolMetric} onChange={(e) => setTolMetric(e.target.value)}>
                  {['costPct', 'scheduleDays', 'benefitShortfallPct'].map((x) => <option key={x}>{x}</option>)}
                </Select></label>
              <label className="block text-sm">{L('Forecast record (live owner record)', 'سجل التوقع (سجل مالك حي)')}
                <Select className="input mt-1 block w-full" data-testid="init-forecast-record"
                  value={forecastRecordId} onChange={(e) => setForecastRecordId(e.target.value)}>
                  <option value="">{L('Select live forecast record', 'اختر سجل توقع حيًا')}</option>
                  {(linkOptions.forecast_records ?? []).map((x) => (
                    <option key={x.ref} value={x.ref}>{x.record_kind} · {x.title || x.ref}</option>))}
                </Select></label>
              <label className="block text-sm">{L('Forecast (must match record)', 'التوقع (يطابق السجل)')}
                <input className="input mt-1 block w-full" type="number" data-testid="init-tol-forecast"
                  value={tolForecast} onChange={(e) => setTolForecast(e.target.value)} /></label>
              <label className="block text-sm">{L('Limit (package/policy tolerance)', 'الحد (سماح الحزمة/السياسة)')}
                <input className="input mt-1 block w-full" type="number" data-testid="init-tol-limit"
                  value={tolLimit} onChange={(e) => setTolLimit(e.target.value)} /></label>
              <label className="block text-sm">{L('Commitment at (future)', 'وقت الالتزام (مستقبل)')}
                <input className="input mt-1 block w-full" type="datetime-local"
                  data-testid="init-tol-commitment" value={tolCommitment}
                  onChange={(e) => setTolCommitment(e.target.value)} /></label>
              <label className="block text-sm">{L('Escalation reason (actor and time are server-recorded)', 'سبب التصعيد (الفاعل والوقت يسجلان خادميًا)')}
                <input className="input mt-1 block w-full" data-testid="init-escalation-reason"
                  value={escalationReason} onChange={(e) => setEscalationReason(e.target.value)} /></label>
              <button type="button" className="btn" data-testid="init-exception-escalate"
                onClick={() => exceptionEscalate.mutate({ id: selected.id, subjectRef,
                  pack: { tolerance: newEscalationPack } })}>
                {L('Record escalation before commitment (server actor and time)', 'تسجيل التصعيد قبل الالتزام (فاعل ووقت خادميان)')}</button>
              <label className="block text-sm">{L('Prior escalation record for the exception decision (real actor and time)', 'سجل تصعيد سابق لقرار الاستثناء (فاعل ووقت حقيقيان)')}
                <Select className="input mt-1 block w-full" data-testid="init-escalation-record"
                  value={escalationRecordId}
                  onChange={(e) => setEscalationRecordId(e.target.value)}>
                  <option value="">{L('Select a recorded escalation', 'اختر تصعيدًا مسجلًا')}</option>
                  {escalationRecords.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.subject_ref} · {r.escalated_by} · {r.escalated_at}
                      {' '}· {r.tolerance?.level} {r.tolerance?.metric}
                      {' '}{r.tolerance?.forecast}/{r.tolerance?.matched_limit ?? r.tolerance?.limit}
                    </option>))}
                </Select></label>
              {selectedEscalation ? (
                <p data-testid="init-escalation-selected">
                  {L('Escalated by', 'صعّد بواسطة')} {selectedEscalation.escalated_by}
                  {' '}· {selectedEscalation.escalated_at}
                  {' '}· {selectedEscalation.tolerance?.escalation?.reason}</p>
              ) : (
                <p>{L('Record the escalation first, then select its record here; the exception decision reads that prior record, never a fresh clock.',
                  'سجل التصعيد أولًا ثم اختر سجله هنا؛ قرار الاستثناء يقرأ ذلك السجل السابق، لا وقتًا جديدًا.')}</p>)}
            </div>) : null}
          <label className="block text-sm">{L('Decision reason', 'سبب القرار')}
            <input className="input mt-1 block w-full" data-testid="init-reason" value={reason}
              onChange={(e) => setReason(e.target.value)} /></label>
          <p data-testid="init-decision-authority-note">
            {L('Approved/rejected on the initiation package is a Steering Committee decision with a mandatory quorum policy when policy forms a committee, or the one Executive/primary Sponsor decision when policy forms none. Returned is return for rework by the Sponsor or chair: it authorizes nothing and is not a committee decision.',
              'الاعتماد/الرفض على حزمة التأسيس قرار لجنة عليا بسياسة نصاب إلزامية حين تشكل السياسة لجنة، أو قرار Executive/الراعي الرئيسي الواحد حين لا تشكل السياسة لجنة. الإرجاع إعادة عمل من الراعي أو الرئيس: لا يخول شيئًا وليس قرار لجنة.')}</p>
          <div className="flex flex-wrap gap-2">
            {(['approved', 'returned', 'rejected'] as const).map((decision) => (
              <button key={decision} type="button" className="btn" data-testid={`init-decide-${decision}`}
                onClick={() => decide.mutate({ id: selected.id, decision, reason,
                  links: decisionLinks, followUps: decisionFollowUps,
                  quorumPolicyId: quorumPolicyId || undefined,
                  idempotencyKey: `decide-${selected.id}-${selected.version}-${decision}` })}>
                {decision === 'returned'
                  ? L('returned (return for rework, not a committee decision)', 'إرجاع (إعادة عمل، ليس قرار لجنة)')
                  : decision}</button>
            ))}
            <Select className="input" data-testid="init-steering-outcome" value={steeringOutcome}
              onChange={(e) => setSteeringOutcome(e.target.value)}>
              {['approved', 'rejected', 'vetoed'].map((x) => <option key={x}>{x}</option>)}
            </Select>
            <button type="button" className="btn" data-testid="init-steering-decide"
              onClick={() => steeringDecide.mutate({ id: selected.id, kind: decisionKind, subjectRef,
                decision: steeringOutcome, reason,
                links: decisionLinks,
                followUps: decisionFollowUps,
                pack: { version: selected.version, fingerprint: selected.fingerprint,
                  meetingId: decisionMeetingId || undefined,
                  gateDecisionId: gateDecisionId || undefined,
                  quorumPolicyId: quorumPolicyId || undefined,
                  tolerance: decisionKind === 'exception' ? decisionTolerancePack : undefined },
                idempotencyKey: `steering-${selected.id}-${decisionKind}-${subjectRef}-${steeringOutcome}` })}>
              {L('Record Steering gate decision', 'تسجيل قرار بوابة اللجنة')}</button>
            <button type="button" className="btn btn-accent" data-testid="init-activate"
              onClick={() => activate.mutate({ id: selected.id, reason })}>
              {L('Activate separately', 'تفعيل منفصل')}</button>
          </div>
          <details><summary>{L('Decisions, links and follow-ups', 'القرارات والروابط والمتابعات')}</summary>
            <pre>{JSON.stringify(selected.decisions ?? [], null, 2)}</pre></details>
        </section>
      ) : null}

      {selected ? (
        <section aria-label={L('Steering meetings', 'اجتماعات اللجنة')} data-testid="init-meetings">
          <h2>{L('Meetings, agenda, attendance, minutes', 'الاجتماعات والأجندة والحضور والمحضر')}</h2>
          <p>{L('Minutes are a record, never a decision. Meeting due and minutes-overdue alerts ride the notification outbox.',
            'المحضر سجل لا قرار أبدًا. تنبيهات الاجتماع والمحضر المتأخر عبر صندوق الإشعارات.')}</p>
          <div className="flex flex-wrap gap-2">
            <input className="input" data-testid="init-meeting-title" placeholder={L('Meeting title', 'عنوان الاجتماع')}
              value={meetingTitle} onChange={(e) => setMeetingTitle(e.target.value)} />
            <input className="input" type="datetime-local" data-testid="init-meeting-at"
              value={meetingAt} onChange={(e) => setMeetingAt(e.target.value)} />
            <input className="input" data-testid="init-meeting-agenda" placeholder={L('Agenda (comma separated)', 'الأجندة (بفواصل)')}
              value={agenda} onChange={(e) => setAgenda(e.target.value)} />
            <button type="button" className="btn" data-testid="init-meeting-save"
              onClick={() => meetingSave.mutate({ id: selected.id, title: meetingTitle,
                scheduledAt: new Date(meetingAt).toISOString(),
                agenda: agenda.split(',').map((x) => x.trim()).filter(Boolean),
                status: 'scheduled', attendance: [],
                idempotencyKey: `meeting-${selected.id}-${meetingTitle}-${meetingAt}` })}>
              {L('Schedule meeting', 'جدولة اجتماع')}</button>
          </div>
          <p>{L('Attendance is per seat: mark only who was actually present, as the member or their named deputy. Nobody is marked present in bulk.',
            'الحضور لكل مقعد: علم فقط من حضر فعلًا، العضو أو بديله المسمى. لا تعليم جماعي للحضور.')}</p>
          <ul>{(selected.meetings ?? []).map((mt) => (
            <li key={mt.id}>{mt.title} · {mt.status} · {mt.scheduled_at}
              {' '}· {L('attendance', 'حضور')}: {(mt.attendance ?? []).filter((a) => a.present).length}
              {mt.minutes ? <> · {L('minutes recorded (not a decision)', 'محضر مسجل (ليس قرارًا)')}</> : null}
              {(selected.steering_committee?.members ?? []).map((m) => {
                const key = `${mt.id}:${m.user_id}`;
                const row = attendance[key] ?? { present: false, userId: m.user_id,
                  conflictDeclared: Boolean(m.conflict_declared) };
                const setRow = (patch: Partial<AttendanceRow>) =>
                  setAttendance({ ...attendance, [key]: { ...row, ...patch } });
                return (
                  <div key={key} className="flex flex-wrap gap-2">
                    <span>{m.interest} · {m.user_id}</span>
                    <label><input type="checkbox" data-testid={`init-attendance-present-${mt.id}-${m.user_id}`}
                      checked={Boolean(row.present)}
                      onChange={(e) => setRow({ present: e.target.checked })} />
                      {L('Present', 'حاضر')}</label>
                    <Select className="input" data-testid={`init-attendance-user-${mt.id}-${m.user_id}`}
                      value={row.userId} onChange={(e) => setRow({ userId: e.target.value })}>
                      <option value={m.user_id}>{L('Member', 'العضو')} · {m.user_id}</option>
                      {m.deputy_user_id ? (
                        <option value={m.deputy_user_id}>{L('Named deputy', 'البديل المسمى')} · {m.deputy_user_id}</option>) : null}
                    </Select>
                    <label><input type="checkbox" checked={Boolean(row.conflictDeclared)}
                      onChange={(e) => setRow({ conflictDeclared: e.target.checked })} />
                      {L('Conflict declared', 'تضارب معلن')}</label>
                  </div>);
              })}
              <button type="button" className="btn" data-testid={`init-meeting-held-${mt.id}`}
                onClick={() => meetingSave.mutate({ id: selected.id, meetingId: mt.id,
                  title: mt.title, scheduledAt: mt.scheduled_at, agenda: mt.agenda ?? [],
                  status: 'held', minutes: minutes || undefined,
                  attendance: (selected.steering_committee?.members ?? []).map((m) => {
                    const row = attendance[`${mt.id}:${m.user_id}`]
                      ?? { present: false, userId: m.user_id,
                           conflictDeclared: Boolean(m.conflict_declared) };
                    return { seatUserId: m.user_id, userId: row.userId,
                      present: Boolean(row.present),
                      conflictDeclared: Boolean(row.conflictDeclared) };
                  }) })}>
                {L('Mark held with attendance', 'تسجيل انعقاد مع الحضور')}</button>
            </li>))}</ul>
          <label className="block text-sm">{L('Minutes (record only)', 'المحضر (سجل فقط)')}
            <textarea className="input mt-1 block w-full" data-testid="init-minutes"
              value={minutes} onChange={(e) => setMinutes(e.target.value)} /></label>
        </section>
      ) : null}
      {selected ? (
        <section aria-label="AI/Ask Draft" data-testid="init-ai-draft">
          <h2>AI/Ask — {L('Draft only', 'مسودة فقط')}</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm">{L('Draft path', 'مسار المسودة')}
              <input className="input mt-1 block w-full" value={aiPath} onChange={(e) => setAiPath(e.target.value)} /></label>
            <label className="block text-sm">{L('Proposed value', 'القيمة المقترحة')}
              <input className="input mt-1 block w-full" value={aiAfter} onChange={(e) => setAiAfter(e.target.value)} /></label>
            <label className="block text-sm">{L('Source', 'المصدر')}
              <input className="input mt-1 block w-full" value={aiSource} onChange={(e) => setAiSource(e.target.value)} /></label>
            <label className="block text-sm">{L('Confidence 0..1', 'الثقة 0..1')}
              <input className="input mt-1 block w-full" value={aiConfidence} onChange={(e) => setAiConfidence(e.target.value)} /></label>
            <label className="block text-sm">{L('Rationale', 'المبرر')}
              <input className="input mt-1 block w-full" value={aiRationale} onChange={(e) => setAiRationale(e.target.value)} /></label>
          </div>
          <button type="button" className="btn" data-testid="init-ai-create" disabled={aiSave.isPending}
            onClick={() => aiSave.mutate({ id: selected.id, baseVersion: selected.version,
              changes: [{ path: aiPath, before: null, after: aiAfter, source: aiSource,
                confidence: Number(aiConfidence), rationale: aiRationale }],
              idempotencyKey: `ai-${selected.id}-${selected.version}-${aiPath}` })}>
            {L('Create AI Draft with Diff', 'إنشاء مسودة AI مع Diff')}</button>
          <ul>
            {(selected.ai_drafts ?? []).map((d) => (
              <li key={d.id}>{d.status} · <pre>{JSON.stringify(d.diff, null, 2)}</pre>
                <button type="button" className="btn" data-testid={`init-ai-apply-${d.id}`}
                  onClick={() => aiApply.mutate({ draftId: d.id, action: 'apply' })}>
                  {L('Review/approve draft application', 'مراجعة/اعتماد تطبيق المسودة')}</button>
                <button type="button" className="btn" onClick={() => aiApply.mutate({ draftId: d.id, action: 'reject' })}>
                  {L('Reject draft', 'رفض المسودة')}</button>
                <button type="button" className="btn" onClick={() => aiApply.mutate({ draftId: d.id, action: 'undo' })}>
                  Undo</button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {error ? <div role="alert">{error.message}</div> : null}
    </main>
  );
}
