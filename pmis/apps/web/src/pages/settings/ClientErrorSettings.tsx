import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAckClientErrorAlert, useClientErrorAlerts, useClientErrorSettings, useSaveClientErrorSettings, type ClientErrorSettings as Cfg } from '@/api/settingsCoverage';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { useUnsavedGuard } from '@/lib/unsavedGuard';

const NUMS = ['alert_threshold', 'alert_window_minutes', 'daily_quota', 'per_user_per_minute', 'per_ip_per_minute', 'escalation_after_minutes', 'escalation_repeat_minutes', 'escalation_max_repeats'] as const;

/** Settings > Data > Client errors (9372): every receiver/alert setting, admin chooses only. */
export function ClientErrorSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useClientErrorSettings();
  const alerts = useClientErrorAlerts();
  const save = useSaveClientErrorSettings();
  const ack = useAckClientErrorAlert();
  const [draft, setDraft] = useState<Cfg | null>(null);
  const [open, setOpen] = useState(false);
  const [ackId, setAckId] = useState<string | null>(null);
  useUnsavedGuard({ scope: 'inline', dirty: draft !== null, label: t('clientErrors.title') });
  if (!q.data) return <section className="card p-4" data-testid="page-client-error-settings"><QueryFallback queries={[q]} testid="client-errors-loading" /></section>;
  const row = draft ?? q.data;
  const set = (patch: Partial<Cfg>) => setDraft({ ...row, ...patch });
  return (
    <section className="card space-y-4 p-4" data-testid="page-client-error-settings">
      <h2 className="font-bold">{t('clientErrors.title')}</h2>
      <p className="text-sm text-mute">{t('clientErrors.note')}</p>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="ce-enabled" checked={row.enabled} onChange={(e) => set({ enabled: e.target.checked })} />{t('clientErrors.enabled')}</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="ce-notify" checked={row.notify_admins_on_alert} onChange={(e) => set({ notify_admins_on_alert: e.target.checked })} />{t('clientErrors.notify')}</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="ce-escalation" checked={row.escalation_enabled} onChange={(e) => set({ escalation_enabled: e.target.checked })} />{t('clientErrors.escalation_enabled')}</label>
      {NUMS.map((k) => (
        <div key={k}>
          <label className="block text-sm font-semibold" htmlFor={`ce-${k}`}>{t(`clientErrors.${k}`)}</label>
          <input id={`ce-${k}`} data-testid={`ce-${k}`} className="input" type="number" value={row[k]} onChange={(e) => set({ [k]: Number(e.target.value) } as Partial<Cfg>)} />
        </div>
      ))}
      <div>
        <label className="block text-sm font-semibold" htmlFor="ce-retention">{t('clientErrors.retention_days')}</label>
        <input id="ce-retention" data-testid="ce-retention_days" className="input" type="number" value={row.retention_days ?? ''} placeholder={t('clientErrors.retention_inherit')} onChange={(e) => set({ retention_days: e.target.value === '' ? null : Number(e.target.value) })} />
      </div>
      <button type="button" className="btn btn-accent" data-testid="ce-save" onClick={() => setOpen(true)}>{t('common.save')}</button>
      <h3 className="font-bold">{t('clientErrors.alerts')}</h3>
      <ul className="space-y-2" data-testid="ce-alerts">
        {(alerts.data?.items ?? []).map((a) => (
          <li key={a.id} className="flex flex-wrap items-center gap-2 text-sm">
            <span>{a.created_at} · {a.route} · {a.report_count}/{a.window_minutes}m · {a.status}{(a.escalation_count ?? 0) > 0 ? ` · ${t('clientErrors.escalated', { count: a.escalation_count })}` : ''}</span>
            {a.status === 'open' && <button type="button" className="btn" data-testid={`ce-ack-${a.id}`} onClick={() => setAckId(a.id)}>{t('clientErrors.ack')}</button>}
          </li>
        ))}
      </ul>
      <FormDialog open={open} onClose={() => setOpen(false)} title={t('clientErrors.title')} testid="ce-save-dialog" busy={save.isPending} error={save.error ? errText(save.error, t) : null}
        onSubmit={(reason) => save.mutate({ ...row, reason }, { onSuccess: () => { toast(t('clientErrors.saved')); setOpen(false); setDraft(null); } })}>
        <p className="text-sm">{t('clientErrors.confirm')}</p>
      </FormDialog>
      <FormDialog open={ackId !== null} onClose={() => setAckId(null)} title={t('clientErrors.ack')} testid="ce-ack-dialog" busy={ack.isPending} error={ack.error ? errText(ack.error, t) : null}
        onSubmit={(reason) => { if (ackId) ack.mutate({ id: ackId, reason }, { onSuccess: () => setAckId(null) }); }}>
        <p className="text-sm">{t('clientErrors.confirm')}</p>
      </FormDialog>
    </section>
  );
}
