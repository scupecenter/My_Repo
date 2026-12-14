import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  useInitiationActivate, useInitiationAiDraftApply, useInitiationAiDraftSave,
  useInitiationDashboard, useInitiationDecide, useInitiationSave,
  useInitiationSteeringDecide, useInitiationSubmit, useInitiationUsers,
  type InitiationPackage,
} from '@/api/plc22';

const ROLE_CODES = ['admin', 'executive_sponsor', 'sponsor', 'steering_chair', 'steering_member',
  'senior_user', 'senior_supplier', 'pmo', 'project_manager', 'engineer', 'team_member',
  'quality', 'finance', 'acceptance', 'operations', 'contractor', 'assurance'];
const INTERESTS = ['executive', 'senior_user', 'senior_supplier', 'finance', 'risk',
  'quality', 'operations', 'contractor', 'member'];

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
  const aiSave = useInitiationAiDraftSave();
  const aiApply = useInitiationAiDraftApply();
  const [selectedId, setSelectedId] = useState('');
  const [reason, setReason] = useState('');
  const [votes, setVotes] = useState<Record<string, string>>({});
  const [steeringOutcome, setSteeringOutcome] = useState('approved');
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
  });
  const [assignments, setAssignments] = useState<Array<Record<string, any>>>([
    { userId: '', roleCode: 'executive_sponsor', isPrimary: true, deputyUserId: '', scopeKind: 'project' },
    { userId: '', roleCode: 'project_manager', isPrimary: true, deputyUserId: '', scopeKind: 'project' },
    { userId: '', roleCode: 'pmo', scopeKind: 'portfolio' },
    { userId: '', roleCode: 'senior_user', scopeKind: 'project' },
    { userId: '', roleCode: 'senior_supplier', scopeKind: 'project' },
  ]);
  const [members, setMembers] = useState<Array<Record<string, any>>>([
    { userId: '', interest: 'executive', deputyUserId: '', voting: true, veto: true },
    { userId: '', interest: 'senior_user', deputyUserId: '', voting: true },
    { userId: '', interest: 'senior_supplier', deputyUserId: '', voting: true },
  ]);
  const packages: InitiationPackage[] = dashboard.data?.packages ?? [];
  const selected = packages.find((p) => p.id === selectedId) ?? packages[0];
  const roles = dashboard.data?.roles ?? ROLE_CODES.map((code) => ({ code, label_en: code, label_ar: code }));
  const userOptions = users.data?.items ?? [];
  const primarySponsor = assignments.find((a) => a.roleCode === 'executive_sponsor' && a.isPrimary)?.userId ?? '';
  const pm = assignments.find((a) => a.roleCode === 'project_manager')?.userId ?? '';
  const payload = useMemo(() => ({
    identity: { code: form.code, nameEn: form.nameEn, nameAr: form.nameAr, type: form.type,
      size: form.size, risk: form.risk, externalDelivery: assignments.some((a) => a.roleCode === 'contractor') },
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
    governance: { pmoMode: form.pmoMode, steeringRequired: true },
    assignments: assignments.filter((a) => a.userId),
    steering: { required: true, chairUserId: primarySponsor, quorumPercent: 50,
      meetingCadence: 'monthly_and_exception', members: members.filter((m) => m.userId) },
    tolerances: { project: { costPct: 10, scheduleDays: 30, benefitShortfallPct: 10 },
      stage: { costPct: 5, scheduleDays: 14, benefitShortfallPct: 5 },
      workPackage: { costPct: 2, scheduleDays: 5, benefitShortfallPct: 0 } },
    evidence: form.evidenceRef ? [{ kind: 'document', ref: form.evidenceRef, ownerId: primarySponsor, version: '1' }] : [],
    trace: ['requirement', 'acceptance', 'gate', 'closure', 'benefit'].map((kind) => ({
      kind, ref: form.traceRefs ? `${kind}:${form.traceRefs}` : '', ownerId: pm })),
  }), [form, assignments, members, primarySponsor, pm]);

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
    <select className="input" data-testid={testid} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{L('Select actual user', 'اختر مستخدمًا فعليًا')}</option>
      {userOptions.map((u) => <option key={u.id} value={u.id}>
        {u.display_name}{u.employee_id ? ` · ${u.employee_id}` : ''} · {(u.system_roles ?? []).join(', ')}</option>)}
    </select>
  );
  const voteList = () => Object.entries(votes).filter(([, v]) => v)
    .map(([memberId, encoded]) => {
      const [actorId, vote] = encoded.split(':');
      return actorId === memberId ? { userId: actorId, vote }
        : { userId: actorId, onBehalfOfUserId: memberId, vote };
    });
  const payloadWithDraft = (draft: any) => {
    const next = JSON.parse(JSON.stringify(selected?.payload ?? {}));
    for (const change of draft.changes ?? []) {
      const parts = String(change.path).split('.');
      let node = next;
      for (const part of parts.slice(0, -1)) node = node[part] ??= {};
      node[parts[parts.length - 1]] = change.after;
    }
    return next;
  };
  const error = [save, submit, decide, activate, steeringDecide, aiSave, aiApply]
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
            <select className="input mt-1 block w-full" value={form.type}
              onChange={(e) => setForm({ ...form, type: e.target.value })}>
              {['delivery', 'program', 'operations', 'strategic'].map((x) => <option key={x}>{x}</option>)}
            </select></label>
          <label className="block text-sm">{L('Size', 'الحجم')}
            <select className="input mt-1 block w-full" value={form.size}
              onChange={(e) => setForm({ ...form, size: e.target.value })}>
              {['small', 'medium', 'large'].map((x) => <option key={x}>{x}</option>)}
            </select></label>
          <label className="block text-sm">{L('Risk', 'المخاطر')}
            <select className="input mt-1 block w-full" value={form.risk}
              onChange={(e) => setForm({ ...form, risk: e.target.value })}>
              {['low', 'medium', 'high', 'critical'].map((x) => <option key={x}>{x}</option>)}
            </select></label>
          <label className="block text-sm">PMO
            <select className="input mt-1 block w-full" data-testid="init-pmo-mode" value={form.pmoMode}
              onChange={(e) => setForm({ ...form, pmoMode: e.target.value })}>
              {['supportive', 'controlling', 'directive', 'strategic'].map((x) => <option key={x}>{x}</option>)}
            </select></label>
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
          {field('evidenceRef', L('Evidence reference', 'مرجع الدليل'))}
          {field('traceRefs', L('Trace reference suffix', 'لاحقة مرجع التتبع'))}
        </div>
      </section>

      <section aria-label={L('Actual users and roles', 'مستخدمون فعليون وأدوار')}>
        <h2>{L('Actual Users, addable roles, scope and separate actions', 'مستخدمون فعليون وأدوار قابلة للإضافة ونطاق وأفعال منفصلة')}</h2>
        {assignments.map((a, i) => (
          <div key={i} className="flex flex-wrap gap-2">
            {userSelect(a.userId, (v) => setAssignments(assignments.map((x, j) => j === i ? { ...x, userId: v } : x)), `init-assignment-user-${i}`)}
            <select className="input" value={a.roleCode} data-testid={`init-assignment-role-${i}`}
              onChange={(e) => setAssignments(assignments.map((x, j) => j === i ? { ...x, roleCode: e.target.value } : x))}>
              {roles.map((r: any) => <option key={r.code} value={r.code}>{ar ? r.label_ar : r.label_en}</option>)}
            </select>
            <select className="input" value={a.scopeKind ?? 'project'}
              onChange={(e) => setAssignments(assignments.map((x, j) => j === i ? { ...x, scopeKind: e.target.value } : x))}>
              {['system', 'organization', 'portfolio', 'project', 'stage', 'work_package', 'record'].map((x) => <option key={x}>{x}</option>)}
            </select>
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
        <p>{L('Executive, Senior User and Senior Supplier interests; quorum, deputy, conflict recusal and veto by settings. Silence is not approval.',
          'مصالح Executive وSenior User وSenior Supplier؛ نصاب وبديل وتنحي تضارب ونقض بالإعدادات. الصمت ليس موافقة.')}</p>
        {members.map((m, i) => (
          <div key={i} className="flex flex-wrap gap-2">
            {userSelect(m.userId, (v) => setMembers(members.map((x, j) => j === i ? { ...x, userId: v } : x)), `init-member-user-${i}`)}
            <select className="input" value={m.interest} data-testid={`init-member-interest-${i}`}
              onChange={(e) => setMembers(members.map((x, j) => j === i ? { ...x, interest: e.target.value } : x))}>
              {INTERESTS.map((x) => <option key={x}>{x}</option>)}
            </select>
            {userSelect(m.deputyUserId ?? '', (v) => setMembers(members.map((x, j) => j === i ? { ...x, deputyUserId: v } : x)), `init-member-deputy-${i}`)}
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
            { onSuccess: (r: any) => setSelectedId(r.id) })}>
          {L('Save initiation card', 'حفظ بطاقة التأسيس')}</button>
        <button type="button" className="btn" data-testid="init-submit" disabled={!selected || submit.isPending}
          onClick={() => selected && submit.mutate({ id: selected.id })}>
          {L('Submit frozen package', 'إرسال الحزمة المجمدة')}</button>
      </div>
      {save.data?.deficiencies?.length ? (
        <section data-testid="init-deficiencies"><h2>{L('One deficiency list', 'قائمة نواقص واحدة')}</h2>
          <ul>{save.data.deficiencies.map((d: any, i: number) => (
            <li key={i}><Link className="underline" to={d.link}>{d.section}:{d.field}</Link>
              {' '}· {ar ? d.message_ar : d.message_en} · {d.owner_role}</li>))}</ul>
        </section>) : null}
      {selected?.deficiencies?.length ? (
        <section data-testid="init-selected-deficiencies"><h2>{L('Selected package deficiencies', 'نواقص الحزمة المختارة')}</h2>
          <ul>{selected.deficiencies.map((d: any, i: number) => (
            <li key={i}>{d.section}:{d.field} · {ar ? d.message_ar : d.message_en}</li>))}</ul>
        </section>) : null}

      {selected ? (
        <section aria-label={L('Decision and activation', 'القرار والتفعيل')} data-testid="init-decision">
          <h2>{selected.code} · {selected.status}</h2>
          {(selected.steering_committee?.members ?? []).map((m: any) => (
            <label key={m.user_id} className="block text-sm">{m.interest} · {m.user_id}
              <select className="input ms-2" value={votes[m.user_id] ?? ''}
                onChange={(e) => setVotes({ ...votes, [m.user_id]: e.target.value })}>
                <option value="">{L('No vote recorded', 'لا صوت مسجل')}</option>
                {['approve', 'reject', 'abstain', 'veto'].map((x) => (
                  <option key={x} value={`${m.user_id}:${x}`}>{x}</option>))}
                {m.deputy_user_id ? ['approve', 'reject', 'abstain', 'veto'].map((x) => (
                  <option key={`deputy-${x}`} value={`${m.deputy_user_id}:${x}`}>
                    {L('Deputy', 'البديل')}: {x}</option>)) : null}
              </select></label>
          ))}
          <label className="block text-sm">{L('Decision reason', 'سبب القرار')}
            <input className="input mt-1 block w-full" data-testid="init-reason" value={reason}
              onChange={(e) => setReason(e.target.value)} /></label>
          <div className="flex flex-wrap gap-2">
            {(['approved', 'returned', 'rejected'] as const).map((decision) => (
              <button key={decision} type="button" className="btn" data-testid={`init-decide-${decision}`}
                onClick={() => decide.mutate({ id: selected.id, decision, reason, votes: voteList(),
                  links: [], followUps: [], idempotencyKey: `decide-${selected.id}-${selected.version}-${decision}` })}>
                {decision}</button>
            ))}
            <select className="input" data-testid="init-steering-outcome" value={steeringOutcome}
              onChange={(e) => setSteeringOutcome(e.target.value)}>
              {['approved', 'rejected', 'returned', 'escalated'].map((x) => <option key={x}>{x}</option>)}
            </select>
            <button type="button" className="btn" data-testid="init-steering-decide"
              onClick={() => steeringDecide.mutate({ id: selected.id, kind: 'stage_gate', decision: steeringOutcome,
                reason, votes: voteList(), links: [], followUps: [],
                idempotencyKey: `steering-${selected.id}-${Date.now()}` })}>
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
            {(selected.ai_drafts ?? []).map((d: any) => (
              <li key={d.id}>{d.status} · <pre>{JSON.stringify(d.diff, null, 2)}</pre>
                <button type="button" className="btn" data-testid={`init-ai-apply-${d.id}`}
                  onClick={() => aiApply.mutate({ draftId: d.id, action: 'apply', payload: payloadWithDraft(d) })}>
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
