import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useGoalsVisibility, useSetGoalsVisibility } from '@/api/okr';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/** Settings, Registers, who reads goals (0.15.5004, migration 4245). Restricted by default; company wide only when a System Admin switches it on. */
export function GoalsVisibilityScreen() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useGoalsVisibility(), set = useSetGoalsVisibility();
  const [draft, setDraft] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <section className="card p-4" data-testid="page-goals-visibility"><QueryFallback queries={[q]} testid="goals-visibility-loading" /></section>;
  const cur = draft ?? q.data.org_wide;
  return (
    <section className="card space-y-3 p-4" data-testid="page-goals-visibility">
      <h2 className="font-bold">{t('goalsVisibility.title')}</h2>
      <p className="text-sm text-mute">{t('goalsVisibility.note')}</p>
      <p className="mono text-xs text-mute" data-testid="goals-visibility-version">{t('scopeMatch.version', { version: q.data.version })}{draft !== null && <span className="chip ms-2">{t('scopeMatch.unsaved')}</span>}</p>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" data-testid="goals-visibility-org" disabled={!q.data.can_edit} checked={cur} onChange={(e) => setDraft(e.target.checked === q.data!.org_wide ? null : e.target.checked)} />{t('goalsVisibility.org_wide')}
      </label>
      <p className="ps-6 text-xs text-mute">{t('goalsVisibility.org_wide_hint')}</p>
      {!q.data.can_edit && <p className="text-sm text-mute" data-testid="goals-visibility-readonly">{t('goalsVisibility.admin_only')}</p>}
      <button className="btn btn-accent" data-testid="goals-visibility-save" disabled={draft === null} onClick={() => setOpen(true)}>{t('common.save')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="goals-visibility-dialog" title={t('goalsVisibility.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: q.data!.version, body: { org_wide: cur, reason } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })} />
      )}
    </section>
  );
}
