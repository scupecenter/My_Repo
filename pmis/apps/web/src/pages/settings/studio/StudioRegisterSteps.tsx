import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRegisterDefs } from '@/api/registers';
import { useInsertRegisterStep, useRegisterSteps, useRemoveRegisterStep, type RegisterStep } from '@/api/workflowEditor';
import { FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { useErr } from '../wf/useErr';

/**
 * Migration 9551 (plan 2026-11-15 F16): the register steps of the shown version. A register (Car Dispatcher, Financial Advances, any
 * active register) is placed at a position with dependencies on tasks and milestones. Placement only: the step keeps no state and
 * gates nothing; the counts come from the register's own approvals. Every write goes with a reason, a step-up and If-Match.
 */
const codes = (v: string): string[] => v.split(/[,\s]+/).map((x) => x.trim()).filter(Boolean);
const open = (s: RegisterStep): number => s.status.entry + s.status.in_review + s.status.in_approval;

export function StudioRegisterSteps({ version, etag, canEdit, why }: { version: number; etag: number; canEdit: boolean; why: string | null }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const err = useErr();
  const ar = i18n.language === 'ar';
  const steps = useRegisterSteps(version).data?.steps ?? [];
  const defs = useRegisterDefs().data ?? [];
  const insert = useInsertRegisterStep(version, etag);
  const remove = useRemoveRegisterStep(version, etag);
  const [adding, setAdding] = useState(false);
  const [register, setRegister] = useState('');
  const [after, setAfter] = useState('');
  const [preds, setPreds] = useState('');
  const [succs, setSuccs] = useState('');
  const [dlg, setDlg] = useState<null | { mode: 'add' } | { mode: 'remove'; register: string }>(null);

  const placed = new Set(steps.map((s) => s.register_key));
  const choices = defs.filter((d) => d.is_active !== false && !placed.has(d.register_key));
  const nm = (x: { name_en?: string; name_ar?: string | null }) => (ar && x.name_ar ? x.name_ar : x.name_en ?? '');
  const close = () => { setDlg(null); setAdding(false); setRegister(''); setAfter(''); setPreds(''); setSuccs(''); };

  return (
    <section className="card rounded-xl p-3" data-testid="studio-regsteps" aria-label={t('studioReg.title')}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-bold">{t('studioReg.title')}</h3>
        {canEdit && <button type="button" className="btn ms-auto min-h-11" data-testid="regsteps-add" disabled={choices.length === 0} title={why ?? undefined} onClick={() => setAdding((o) => !o)}><Plus size={14} aria-hidden />{t('studioReg.add')}</button>}
      </div>
      <p className="mt-1 text-xs text-mute">{t('studioReg.hint')}</p>
      {steps.length === 0 && <p className="mt-2 text-sm text-mute" data-testid="regsteps-none">{t('studioReg.none')}</p>}
      <ul className="mt-2 space-y-2">
        {steps.map((s) => (
          <li key={s.register_key} className="flex flex-wrap items-center gap-2 rounded-lg border border-line p-2" data-testid={`regstep-${s.register_key}`}>
            <bdi dir="auto" className="font-semibold">{nm(s)}</bdi>
            {s.after_code && <span className="chip bg-card2 text-ink" data-testid={`regstep-after-${s.register_key}`}>{t('studioReg.position', { code: s.after_code })}</span>}
            {s.predecessors.length > 0 && <span className="text-xs text-mute">{t('studioReg.waits', { codes: s.predecessors.join(', ') })}</span>}
            {s.successors.length > 0 && <span className="text-xs text-mute">{t('studioReg.before', { codes: s.successors.join(', ') })}</span>}
            <span className="text-xs text-mute" data-testid={`regstep-status-${s.register_key}`}>{t('studioReg.status', { approved: s.status.approved, open: open(s) })}</span>
            {canEdit && <button type="button" className="btn ms-auto min-h-11 px-2" data-testid={`regstep-remove-${s.register_key}`} title={why ?? t('studioReg.remove')} onClick={() => setDlg({ mode: 'remove', register: s.register_key })}><Trash2 size={14} aria-hidden /></button>}
          </li>
        ))}
      </ul>
      {adding && canEdit && (
        <div className="mt-2 grid gap-2 rounded-lg border border-line p-2 sm:grid-cols-2" data-testid="regsteps-form">
          <label className="text-xs text-mute">{t('studioReg.register')}
            <select className="input mt-1 min-h-11 w-full" data-testid="regsteps-register" value={register} onChange={(e) => setRegister(e.target.value)}>
              <option value="">{'—'}</option>
              {choices.map((d) => <option key={d.register_key} value={d.register_key}>{nm(d)}</option>)}
            </select></label>
          <label className="text-xs text-mute">{t('studioReg.after')}
            <input className="input mt-1 min-h-11 w-full" data-testid="regsteps-after" value={after} onChange={(e) => setAfter(e.target.value)} placeholder="B2" /></label>
          <label className="text-xs text-mute">{t('studioReg.predecessors')}
            <input className="input mt-1 min-h-11 w-full" data-testid="regsteps-preds" value={preds} onChange={(e) => setPreds(e.target.value)} placeholder="B1, B2" /></label>
          <label className="text-xs text-mute">{t('studioReg.successors')}
            <input className="input mt-1 min-h-11 w-full" data-testid="regsteps-succs" value={succs} onChange={(e) => setSuccs(e.target.value)} placeholder="MOB-1" /></label>
          <div className="sm:col-span-2"><button type="button" className="btn btn-accent min-h-11" data-testid="regsteps-place" disabled={!register} onClick={() => setDlg({ mode: 'add' })}>{t('studioReg.place')}</button></div>
        </div>
      )}
      {dlg?.mode === 'add' && (
        <FormDialog open onClose={() => setDlg(null)} testid="regsteps-add-dialog" title={t('studioReg.add')} busy={insert.isPending} error={insert.isError ? err(insert.error) : null}
          onSubmit={(reason) => insert.mutate({ register, after_code: after.trim() || null, predecessors: codes(preds), successors: codes(succs), reason }, { onSuccess: () => { toast(t('studioReg.placed')); close(); } })}>
          <p className="text-sm text-mute">{t('studioReg.hint')}</p>
        </FormDialog>
      )}
      {dlg?.mode === 'remove' && (
        <FormDialog open onClose={() => setDlg(null)} testid="regsteps-remove-dialog" title={t('studioReg.remove')} busy={remove.isPending} error={remove.isError ? err(remove.error) : null}
          onSubmit={(reason) => remove.mutate({ register: dlg.register, reason }, { onSuccess: () => { toast(t('studioReg.removed')); setDlg(null); } })}>
          <p className="text-sm text-mute">{t('studioReg.remove_hint')}</p>
        </FormDialog>
      )}
    </section>
  );
}
