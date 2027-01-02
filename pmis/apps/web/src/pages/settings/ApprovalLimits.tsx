import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type ApprovalLimitRow, useApprovalLimits, useSetApprovalLimits } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fieldErrors, fieldErrorId } from '@/lib/fields';
import { Select } from '@/components/ui/Select';
import { AuthorityMatrixEditor, type AuthorityMatrix } from '@/components/AuthorityMatrixEditor';
import { useEngineSetting, useSaveEngineSetting } from '@/api/pmoCore';

const EMPTY: ApprovalLimitRow = { register_key: '', role: '', level: 1, max_amount: 0, amount_field: '' };

/**
 * Settings, Workflow, Approval limits (migration 1420, contract 0.15.1420, FINAL-S5). One row per register, role and level: a holder of that role cannot approve a record
 * whose amount is above the maximum. The list starts empty, so nothing is refused until a row is saved. System Admin only; saving needs a reason and step-up.
 */
export function ApprovalLimits() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useApprovalLimits(), set = useSetApprovalLimits();
  const [draft, setDraft] = useState<ApprovalLimitRow[] | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="approval-limits-loading" />;
  const cur = q.data;
  const rows = draft ?? cur.rows;
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(cur.rows);
  const edit = (i: number, p: Partial<ApprovalLimitRow>) => setDraft(rows.map((r, k) => (k === i ? { ...r, ...p } : r)));
  const errs = fieldErrors(set.error);
  return (
    <section className="card space-y-3 p-4" data-testid="page-approval-limits">
      <h2 className="font-bold">{t('approvalLimits.title')}</h2>
      <p className="text-sm text-mute">{t('approvalLimits.note')}</p>
      <p className="mono text-xs text-mute" data-testid="approval-limits-version">{t('scopeMatch.version', { version: cur.version })}{dirty && <span className="chip ms-2">{t('scopeMatch.unsaved')}</span>}</p>
      {rows.length === 0 && <p className="text-sm text-mute" data-testid="approval-limits-empty">{t('approvalLimits.empty')}</p>}
      <ul className="grid gap-2" data-testid="approval-limits-rows">
        {rows.map((r, i) => (
          <li key={i} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`approval-limit-${i}`}>
            <input className="input" dir="ltr" aria-label={t('approvalLimits.register')} placeholder={t('approvalLimits.register')} disabled={!cur.can_edit} value={r.register_key} onChange={(e) => edit(i, { register_key: e.target.value })} />
            <input className="input" dir="ltr" aria-label={t('approvalLimits.role')} placeholder={t('approvalLimits.role')} disabled={!cur.can_edit} value={r.role} onChange={(e) => edit(i, { role: e.target.value })} />
            <Select className="input" aria-label={t('approvalLimits.level')} disabled={!cur.can_edit} value={r.level} onChange={(e) => edit(i, { level: Number(e.target.value) })}>
              {[1, 2, 3].map((l) => <option key={l} value={l}>{t('approvalLimits.level_n', { n: l })}</option>)}
            </Select>
            <input className="input w-32" type="number" min={0} dir="ltr" aria-label={t('approvalLimits.max')} placeholder={t('approvalLimits.max')} disabled={!cur.can_edit} value={r.max_amount} onChange={(e) => edit(i, { max_amount: Number(e.target.value) })} />
            <input className="input" dir="ltr" aria-label={t('approvalLimits.field')} placeholder={t('approvalLimits.field')} disabled={!cur.can_edit} value={r.amount_field} onChange={(e) => edit(i, { amount_field: e.target.value })} />
            {cur.can_edit && <button type="button" className="btn" data-testid={`approval-limit-remove-${i}`} onClick={() => setDraft(rows.filter((_, k) => k !== i))}>{t('common.remove')}</button>}
          </li>
        ))}
      </ul>
      {Object.keys(errs).map((p) => <p key={p} role="alert" id={fieldErrorId(p)} className="text-xs text-lateInk">{p}: {errs[p]}</p>)}
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, reason, rows }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {cur.can_edit && (
        <div className="flex gap-2">
          <button type="button" className="btn" data-testid="approval-limits-add" onClick={() => setDraft([...rows, { ...EMPTY }])}>{t('approvalLimits.add')}</button>
          <button type="button" className="btn btn-accent" data-testid="approval-limits-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
        </div>
      )}
      <AuthorityMatrixSection />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="approval-limits-dialog" title={t('approvalLimits.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, reason, rows }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('approvalLimits.confirm_note')}</p>
        </FormDialog>
      )}
    </section>
  );
}


/** PMO-13: authority matrix in Settings > Workflow > Approval limits. */
function AuthorityMatrixSection() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useEngineSetting('governance.authority_matrix');
  const save = useSaveEngineSetting();
  const [matrix, setMatrix] = useState<AuthorityMatrix | null>(null);
  const [reason, setReason] = useState('');
  const value = matrix ?? (q.data?.value as unknown as AuthorityMatrix | undefined)
    ?? { enabled: false, rows: [] };
  return (
    <div className="space-y-2 border-t border-line pt-3" data-testid="approval-limits-authority">
      <h3 className="font-semibold">{t('pmoCore.authority_matrix')}</h3>
      <AuthorityMatrixEditor value={value} onChange={setMatrix} />
      <label className="block text-sm">{t('pmoCore.reason')}
        <input className="input mt-1 block w-full" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      <button type="button" className="btn btn-accent" disabled={!matrix || reason.trim().length < 3 || save.isPending}
        onClick={() => save.mutate({ key: 'governance.authority_matrix', value: matrix,
          reason: reason.trim(), version: q.data?.version },
          { onSuccess: () => toast(t('pmoCore.saved')) })}>{t('pmoCore.save')}</button>
      {save.isError && <p role="alert" className="text-sm text-lateInk">{errText(save.error, t)}</p>}
    </div>
  );
}
