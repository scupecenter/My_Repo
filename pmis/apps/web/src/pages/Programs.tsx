import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAttachProgramProject, useCreateProgram, useDetachProgramProject, usePrograms, type Program } from '@/api/programs';
import { PageHeader } from '@/components/PageHeader';
import { useUnsavedGuard } from '@/lib/unsavedGuard';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';

/**
 * Programs (Master item 189): the optional grouping/oversight layer over
 * projects. A project works under its Portfolio with no program; detaching
 * deletes the link row only and deletes nothing else. Minimal admin
 * surface for the core: create, attach, detach. Dashboard/rollup/
 * escalation screens are PR2 (#4484).
 */
export function Programs() {
  const { i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar');
  const L = (en: string, arText: string) => (ar ? arText : en);
  const q = usePrograms();
  const create = useCreateProgram();
  const attach = useAttachProgramProject();
  const detach = useDetachProgramProject();
  const [form, setForm] = useState({ portfolio_id: '', code: '', name_ar: '', name_en: '', reason: '' });
  const [projectId, setProjectId] = useState<Record<string, string>>({});
  const dirty = Object.values(form).some((v) => v.trim() !== '')
    || Object.values(projectId).some((v) => v.trim() !== '');
  useUnsavedGuard({ scope: 'pages', dirty, label: L('Programs', 'البرامج') });
  if (q.isLoading) return <LoadingSkeleton testid="programs-loading" />;
  if (q.isError || !q.data) return <ErrorState onRetry={() => void q.refetch()} testid="programs-error" />;
  const items: Program[] = q.data.programmes;
  return (
    <div className="space-y-4">
      <PageHeader
        title={L('Programs', 'البرامج')}
        subtitle={L('Optional layer over projects — a project works under its Portfolio with no program.',
          'طبقة اختيارية فوق المشاريع — يعمل المشروع تحت محفظته بلا برنامج.')} />
      <form className="space-y-2" data-testid="program-create"
        onSubmit={(e) => { e.preventDefault(); create.mutate({ ...form }); }}>
        <div className="grid gap-2 md:grid-cols-3">
          <label className="text-sm font-semibold">{L('Portfolio ID', 'معرف المحفظة')}
            <input className="input mt-1 font-normal" required value={form.portfolio_id}
              onChange={(e) => setForm({ ...form, portfolio_id: e.target.value })} /></label>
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
        <button className="btn" type="submit" disabled={create.isPending}>{L('Create program', 'إنشاء برنامج')}</button>
        {create.isError && <p className="text-sm text-red-600">{String(create.error)}</p>}
      </form>
      {!items.length
        ? <EmptyState testid="programs-empty" title={L('No programs in your scope', 'لا برامج في نطاقك')} />
        : items.map((p) => (
          <section key={p.id} className="space-y-2" data-testid={`program-row-${p.id}`}>
            <h2 className="font-semibold">{ar && p.name_ar ? p.name_ar : p.name_en}
              <span className="mono text-xs"> ({p.code} · {p.status} · {p.project_count})</span></h2>
            <div className="flex gap-2">
              <input className="input" placeholder={L('Project ID', 'معرف المشروع')}
                value={projectId[p.id] ?? ''} onChange={(e) => setProjectId({ ...projectId, [p.id]: e.target.value })} />
              <button className="btn" disabled={attach.isPending || !(projectId[p.id] ?? '').trim()}
                onClick={() => attach.mutate({ id: p.id, project_id: (projectId[p.id] ?? '').trim(), reason: form.reason || 'attach from programs screen' })}>
                {L('Attach project', 'ضم مشروع')}</button>
              <button className="btn" disabled={detach.isPending || !(projectId[p.id] ?? '').trim()}
                onClick={() => detach.mutate({ id: p.id, project_id: (projectId[p.id] ?? '').trim(), reason: form.reason || 'detach from programs screen' })}>
                {L('Detach', 'فك الارتباط')}</button>
            </div>
          </section>))}
    </div>
  );
}
