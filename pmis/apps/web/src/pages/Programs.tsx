import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useAttachProgramBenefit, useAttachProgramProject, useCreateProgram,
  useDetachProgramBenefit, useDetachProgramProject, useProgramAssignments,
  useProgramBenefits, useProgramOptions, useProgramPortfolios, usePrograms,
  useRemoveProgramAssignment, useSaveProgramAssignment,
  type Program, type ProgramRoleCode,
} from '@/api/programs';
import { PageHeader } from '@/components/PageHeader';
import { useUnsavedGuard } from '@/lib/unsavedGuard';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';

/**
 * Programs (Master items 3 and 189): the optional grouping/oversight layer
 * over projects. A project works under its Portfolio with no program;
 * detaching deletes the link row only and deletes nothing else.
 *
 * Everything is picked by name/code from selection lists — portfolios for
 * creation, and per program the options door (portfolio projects, people
 * holding a program position, unlinked benefits). Ids travel only as option
 * values, never typed by hand. Assignments and benefits are edited here,
 * every edit with a reason the API and SQL doors require and audit.
 * Dashboard/rollup/escalation screens are PR2 (#4484).
 */
const ROLE_LABEL: Record<ProgramRoleCode, [string, string]> = {
  PROGRAM_MANAGER: ['Program manager', 'مدير البرنامج'],
  PROGRAM_DIRECTOR: ['Program director', 'مدير إدارة البرنامج'],
  PROGRAM_SPONSOR: ['Program sponsor', 'راعي البرنامج'],
  PROGRAM_COORDINATOR: ['Program coordinator', 'منسق البرنامج'],
};

type L = (en: string, arText: string) => string;

function ProgramCard({ p, ar, L, onDirty }: {
  p: Program; ar: boolean; L: L; onDirty: (id: string, dirty: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [projectSel, setProjectSel] = useState('');
  const [candidateSel, setCandidateSel] = useState('');
  const [benefitSel, setBenefitSel] = useState('');
  const assignments = useProgramAssignments(p.id, open);
  const benefits = useProgramBenefits(p.id, open);
  const options = useProgramOptions(p.id, open);
  const attachProject = useAttachProgramProject();
  const detachProject = useDetachProgramProject();
  const saveAssignment = useSaveProgramAssignment();
  const removeAssignment = useRemoveProgramAssignment();
  const attachBenefit = useAttachProgramBenefit();
  const detachBenefit = useDetachProgramBenefit();

  const dirty = [reason, projectSel, candidateSel, benefitSel].some((v) => v.trim() !== '');
  useEffect(() => { onDirty(p.id, dirty); }, [p.id, dirty, onDirty]);
  useEffect(() => () => onDirty(p.id, false), [p.id, onDirty]);

  const reasonOk = reason.trim().length >= 3;
  const busy = [attachProject, detachProject, saveAssignment, removeAssignment,
    attachBenefit, detachBenefit].some((m) => m.isPending);
  const errors = [attachProject, detachProject, saveAssignment, removeAssignment,
    attachBenefit, detachBenefit].filter((m) => m.isError);
  // Options are writers-only in SQL: a 403 there means read-only here, so the
  // current assignments/benefits still show but no edit control does.
  const canEdit = options.isSuccess;
  const opts = options.data;
  const selectedProject = opts?.projects.find((x) => x.project_id === projectSel);
  const candidates = (opts?.assignment_candidates ?? []).filter((c) => !c.already_assigned);
  const roleLabel = (code: ProgramRoleCode) => L(ROLE_LABEL[code][0], ROLE_LABEL[code][1]);
  const personLabel = (name: string | null, code: ProgramRoleCode) =>
    `${name ?? L('Unnamed', 'بلا اسم')} — ${roleLabel(code)}`;

  return (
    <section className="space-y-2" data-testid={`program-row-${p.id}`}>
      <h2 className="font-semibold">{ar && p.name_ar ? p.name_ar : p.name_en}
        <span className="mono text-xs"> ({p.code} · {p.status} · {p.project_count})</span></h2>
      <button className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? L('Hide details', 'إخفاء التفاصيل') : L('Projects, assignments and benefits', 'المشاريع والتكليفات والمنافع')}
      </button>
      {open && (
        <div className="space-y-4">
          {(assignments.isLoading || benefits.isLoading || options.isLoading)
            && <p className="text-sm">{L('Loading…', 'جارٍ التحميل…')}</p>}
          {options.isError && (
            <p className="text-sm">{L(
              'Read-only for your role: assignments and benefits are shown, editing is not available.',
              'للعرض فقط لدورك: تظهر التكليفات والمنافع ولا يتوفر التحرير.')}</p>)}
          {canEdit && (
            <label className="block text-sm font-semibold">
              {L('Reason for every edit below', 'سبب كل تحرير أدناه')}
              <input className="input mt-1 font-normal" required minLength={3}
                data-testid={`program-reason-${p.id}`} value={reason}
                onChange={(e) => setReason(e.target.value)} />
            </label>
          )}

          {canEdit && opts && (
            <div className="flex flex-wrap items-end gap-2">
              <label className="text-sm font-semibold">{L('Project', 'المشروع')}
                <select className="input mt-1 font-normal" data-testid={`program-project-${p.id}`}
                  value={projectSel} onChange={(e) => setProjectSel(e.target.value)}>
                  <option value="">{L('Select a project…', 'اختر مشروعًا…')}</option>
                  {opts.projects.map((x) => (
                    <option key={x.project_id} value={x.project_id}>
                      {x.code} — {ar && x.name_ar ? x.name_ar : x.name_en} ({x.status}
                      {x.link_state === 'in_this_programme'
                        ? ` · ${L('in this program', 'في هذا البرنامج')}`
                        : ` · ${L('direct under portfolio', 'مباشرة تحت المحفظة')}`})
                    </option>
                  ))}
                </select></label>
              {selectedProject?.link_state === 'in_this_programme' ? (
                <button className="btn" disabled={busy || !reasonOk}
                  onClick={() => detachProject.mutate(
                    { id: p.id, project_id: projectSel, reason: reason.trim() },
                    { onSuccess: () => setProjectSel('') })}>
                  {L('Detach project', 'فك ارتباط المشروع')}</button>
              ) : (
                <button className="btn" disabled={busy || !reasonOk || !projectSel}
                  onClick={() => attachProject.mutate(
                    { id: p.id, project_id: projectSel, reason: reason.trim() },
                    { onSuccess: () => setProjectSel('') })}>
                  {L('Attach project', 'ضم المشروع')}</button>
              )}
            </div>
          )}

          <div className="space-y-1">
            <h3 className="text-sm font-semibold">{L('Assignments', 'التكليفات')}</h3>
            {assignments.isError && <p className="text-sm text-red-600">{String(assignments.error)}</p>}
            {(assignments.data?.assignments ?? []).map((a) => (
              <div key={`${a.user_id}-${a.role_code}`} className="flex flex-wrap items-center gap-2">
                <span className="text-sm">{personLabel(a.display_name, a.role_code)}
                  {!a.engine_assignment_active
                    && ` (${L('position no longer active in the roles engine', 'المنصب لم يعد فعالًا في محرك الأدوار')})`}
                </span>
                {canEdit && (
                  <button className="btn" disabled={busy || !reasonOk}
                    onClick={() => removeAssignment.mutate(
                      { id: p.id, user_id: a.user_id, role_code: a.role_code, reason: reason.trim() })}>
                    {L('Remove', 'إزالة')}</button>
                )}
              </div>
            ))}
            {assignments.isSuccess && !assignments.data.assignments.length
              && <p className="text-sm">{L('No assignments yet.', 'لا تكليفات بعد.')}</p>}
            {canEdit && (
              <div className="flex flex-wrap items-end gap-2">
                <label className="text-sm font-semibold">
                  {L('Person and position', 'الشخص والمنصب')}
                  <select className="input mt-1 font-normal" data-testid={`program-candidate-${p.id}`}
                    value={candidateSel} onChange={(e) => setCandidateSel(e.target.value)}>
                    <option value="">{L('Select a person…', 'اختر شخصًا…')}</option>
                    {candidates.map((c) => (
                      <option key={`${c.user_id}-${c.role_code}`}
                        value={`${c.user_id}|${c.role_code}`}>
                        {personLabel(c.display_name, c.role_code)}
                      </option>
                    ))}
                  </select></label>
                <button className="btn" disabled={busy || !reasonOk || !candidateSel}
                  onClick={() => {
                    const [user_id, role_code] = candidateSel.split('|');
                    saveAssignment.mutate(
                      { id: p.id, user_id, role_code: role_code as ProgramRoleCode, reason: reason.trim() },
                      { onSuccess: () => setCandidateSel('') });
                  }}>
                  {L('Add assignment', 'إضافة تكليف')}</button>
              </div>
            )}
          </div>

          <div className="space-y-1">
            <h3 className="text-sm font-semibold">{L('Benefits', 'المنافع')}</h3>
            {benefits.isError && <p className="text-sm text-red-600">{String(benefits.error)}</p>}
            {(benefits.data?.benefits ?? []).map((b) => (
              <div key={b.benefit_id} className="flex flex-wrap items-center gap-2">
                <span className="text-sm">
                  {b.benefit_code ?? ''}{b.title ? ` — ${b.title}` : ''}
                  {b.benefit_status ? ` (${b.benefit_status})` : ''}
                  {b.realized_value !== null && b.target_value !== null
                    && ` · ${b.realized_value} / ${b.target_value}`}
                </span>
                {canEdit && (
                  <button className="btn" disabled={busy || !reasonOk}
                    onClick={() => detachBenefit.mutate(
                      { id: p.id, benefit_id: b.benefit_id, reason: reason.trim() })}>
                    {L('Unlink', 'فك الربط')}</button>
                )}
              </div>
            ))}
            {benefits.isSuccess && !benefits.data.benefits.length
              && <p className="text-sm">{L('No benefits linked yet.', 'لا منافع مرتبطة بعد.')}</p>}
            {canEdit && opts && (
              <div className="flex flex-wrap items-end gap-2">
                <label className="text-sm font-semibold">{L('Benefit', 'المنفعة')}
                  <select className="input mt-1 font-normal" data-testid={`program-benefit-${p.id}`}
                    value={benefitSel} onChange={(e) => setBenefitSel(e.target.value)}>
                    <option value="">{L('Select a benefit…', 'اختر منفعة…')}</option>
                    {opts.benefits_available.map((b) => (
                      <option key={b.benefit_id} value={b.benefit_id}>
                        {b.benefit_code ?? ''}{b.title ? ` — ${b.title}` : ''}
                        {b.benefit_status ? ` (${b.benefit_status})` : ''}
                      </option>
                    ))}
                  </select></label>
                <button className="btn" disabled={busy || !reasonOk || !benefitSel}
                  onClick={() => attachBenefit.mutate(
                    { id: p.id, benefit_id: benefitSel, reason: reason.trim() },
                    { onSuccess: () => setBenefitSel('') })}>
                  {L('Link benefit', 'ربط المنفعة')}</button>
              </div>
            )}
          </div>

          {errors.map((m, i) => (
            <p key={i} className="text-sm text-red-600">{String(m.error)}</p>
          ))}
        </div>
      )}
    </section>
  );
}

export function Programs() {
  const { i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar');
  const L: L = (en, arText) => (ar ? arText : en);
  const q = usePrograms();
  const portfolios = useProgramPortfolios();
  const create = useCreateProgram();
  const [form, setForm] = useState({ portfolio_id: '', code: '', name_ar: '', name_en: '', reason: '' });
  const [dirtyCards, setDirtyCards] = useState<Record<string, boolean>>({});
  const onCardDirty = useCallback((id: string, dirty: boolean) => {
    setDirtyCards((prev) => (prev[id] === dirty ? prev : { ...prev, [id]: dirty }));
  }, []);
  const dirty = Object.values(form).some((v) => v.trim() !== '')
    || Object.values(dirtyCards).some(Boolean);
  useUnsavedGuard({ scope: 'pages', dirty, label: L('Programs', 'البرامج') });
  if (q.isLoading) return <LoadingSkeleton testid="programs-loading" />;
  if (q.isError || !q.data) return <ErrorState onRetry={() => void q.refetch()} testid="programs-error" />;
  const items: Program[] = q.data.programmes;
  const portfolioOptions = portfolios.data?.portfolios ?? [];
  return (
    <div className="space-y-4">
      <PageHeader
        title={L('Programs', 'البرامج')}
        subtitle={L('Optional layer over projects — a project works under its Portfolio with no program.',
          'طبقة اختيارية فوق المشاريع — يعمل المشروع تحت محفظته بلا برنامج.')} />
      <form className="space-y-2" data-testid="program-create"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate({ ...form, name_ar: form.name_ar || undefined },
            { onSuccess: () => setForm({ portfolio_id: '', code: '', name_ar: '', name_en: '', reason: '' }) });
        }}>
        <div className="grid gap-2 md:grid-cols-3">
          <label className="text-sm font-semibold">{L('Portfolio', 'المحفظة')}
            <select className="input mt-1 font-normal" required data-testid="program-portfolio"
              value={form.portfolio_id} disabled={portfolios.isLoading || portfolios.isError}
              onChange={(e) => setForm({ ...form, portfolio_id: e.target.value })}>
              <option value="">{L('Select a portfolio…', 'اختر محفظة…')}</option>
              {portfolioOptions.map((pf) => (
                <option key={pf.id} value={pf.id}>
                  {pf.code} — {ar && pf.name_ar ? pf.name_ar : pf.name_en}
                </option>
              ))}
            </select></label>
          <label className="text-sm font-semibold">{L('Code', 'الرمز')}
            <input className="input mt-1 font-normal" required maxLength={40} value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value })} /></label>
          <label className="text-sm font-semibold">{L('Reason', 'السبب')}
            <input className="input mt-1 font-normal" required minLength={3} value={form.reason}
              onChange={(e) => setForm({ ...form, reason: e.target.value })} /></label>
          <label className="text-sm font-semibold">{L('Name (Arabic)', 'الاسم بالعربية')}
            <input className="input mt-1 font-normal" maxLength={200} value={form.name_ar}
              onChange={(e) => setForm({ ...form, name_ar: e.target.value })} /></label>
          <label className="text-sm font-semibold">{L('Name (English)', 'الاسم بالإنجليزية')}
            <input className="input mt-1 font-normal" required maxLength={200} value={form.name_en}
              onChange={(e) => setForm({ ...form, name_en: e.target.value })} /></label>
        </div>
        {portfolios.isError && (
          <p className="text-sm text-red-600">{String(portfolios.error)}</p>)}
        {portfolios.isSuccess && !portfolioOptions.length && (
          <p className="text-sm">{L('No portfolio in your scope to create a program under.',
            'لا محفظة في نطاقك لإنشاء برنامج تحتها.')}</p>)}
        <button className="btn" type="submit"
          disabled={create.isPending || !form.portfolio_id}>
          {L('Create program', 'إنشاء برنامج')}</button>
        {create.isError && <p className="text-sm text-red-600">{String(create.error)}</p>}
      </form>
      {!items.length
        ? <EmptyState testid="programs-empty" title={L('No programs in your scope', 'لا برامج في نطاقك')} />
        : items.map((p) => (
          <ProgramCard key={p.id} p={p} ar={!!ar} L={L} onDirty={onCardDirty} />))}
    </div>
  );
}
