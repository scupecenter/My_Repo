import { UserX } from 'lucide-react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDormantDisable, useSetDormantDisable } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';

type Draft = { enabled: boolean; days: string };

/**
 * Settings, Security, Dormant accounts (S-8 of the security review; migration 0909, contract 0.15.909): while on, the daily job disables an active account with no
 * sign-in for the configured days (7 to 365; a never-used account counts from its creation). Break-glass accounts and System Admins are never disabled this way, and
 * re-enabling stays the manual audited action. Off by default. System Admin only, a reason, a step-up, audited. The alert rule kind account_dormant (Settings,
 * Security, Alerts) only notifies; this switch is the one that disables.
 */
export function DormantDisable() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useDormantDisable(), set = useSetDormantDisable();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="dormdisable-loading" />;
  const cur = q.data;
  const v = draft ?? { enabled: cur.enabled, days: String(cur.days) };
  const daysOk = /^[0-9]+$/.test(v.days) && Number(v.days) >= 7 && Number(v.days) <= 365;
  const dirty = v.enabled !== cur.enabled || (daysOk && Number(v.days) !== cur.days);
  const ro = !cur.can_edit;
  const ar = i18n.language === 'ar';
  return (
    <section className="card space-y-4 p-4" data-testid="page-dormant-disable">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><UserX size={16} aria-hidden />{t('dormdisable.title')}</h2>
        <p className="text-sm text-mute">{t('dormdisable.note')}</p>
      </div>
      <div className="space-y-3">
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" data-testid="dormdisable-enabled" checked={v.enabled} disabled={ro} onChange={(e) => setDraft({ ...v, enabled: e.target.checked })} />
          <span>
            <span className="font-semibold">{t('dormdisable.enabled')}</span>
            {cur.enabled && <span className="chip ms-2 bg-state-locked-bg text-state-locked-fg" data-testid="dormdisable-in-force">{t('seclocks.in_force')}</span>}
            <span className="block text-xs text-mute">{t('dormdisable.enabled_note')}</span>
          </span>
        </label>
        <label className="block text-sm font-semibold">{t('dormdisable.days')}
          <input type="number" min={7} max={365} className="input mt-1 w-28 font-normal" data-testid="dormdisable-days" value={v.days} disabled={ro} onChange={(e) => setDraft({ ...v, days: e.target.value })} /></label>
        {!daysOk && <p role="alert" className="text-xs text-lateInk" data-testid="dormdisable-days-err">{t('dormdisable.days_err')}</p>}
      </div>
      <p className="text-xs text-mute" data-testid="dormdisable-updated">
        {cur.updated_by && cur.updated_at ? t('seclocks.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, ar ? 'ar' : 'en') }) : t('dormdisable.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="dormdisable-readonly">{t('seclocks.readonly')}</p>
        : <button className="btn btn-accent" data-testid="dormdisable-save" disabled={!dirty || !daysOk} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty && daysOk} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, enabled: v.enabled, days: Number(v.days), reason }, { onSuccess: () => res(true), onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="dormdisable-dialog" title={t('dormdisable.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, enabled: v.enabled, days: Number(v.days), reason },
            { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="dormdisable-confirm">
            {t('dormdisable.confirm', { state: t(v.enabled ? 'locks.on' : 'locks.off'), days: v.days })}
          </p>
        </FormDialog>
      )}
    </section>
  );
}
