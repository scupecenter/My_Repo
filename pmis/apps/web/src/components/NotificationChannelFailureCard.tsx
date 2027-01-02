import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNotificationChannelFailure, useSetNotificationChannelFailure, type NotificationChannelFailure } from '@/api/notificationPersonal';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/** Settings > Alerts: the channel-failure feed to escalation (contract 0.15.9652). Off by default. Audited, reason required. */
export function NotificationChannelFailureCard() {
  const q = useNotificationChannelFailure();
  if (!q.data) return <QueryFallback queries={[q]} testid="cf-loading" />;
  return <Card key={q.data.version} s={q.data} />;
}

function Card({ s }: { s: NotificationChannelFailure }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useSetNotificationChannelFailure();
  const [d, setD] = useState({ enabled: s.enabled, escalate_after_dead: s.escalate_after_dead, notify_system_admins: s.notify_system_admins, automation_event: s.automation_event });
  const [open, setOpen] = useState(false);
  const dirty = JSON.stringify(d) !== JSON.stringify({ enabled: s.enabled, escalate_after_dead: s.escalate_after_dead, notify_system_admins: s.notify_system_admins, automation_event: s.automation_event });
  return (
    <section className="card space-y-3 p-4" data-testid="np-channel-failure">
      <h2 className="font-bold">{t('npp.cf_title')}</h2>
      <p className="text-sm text-mute">{t('npp.cf_note')}</p>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="cf-enabled" checked={d.enabled} onChange={(e) => setD({ ...d, enabled: e.target.checked })} />{t('npp.cf_enabled')}</label>
      <label className="block text-sm">{t('npp.cf_after_dead')}
        <input type="number" min={1} max={100} className="input mt-1 block" data-testid="cf-after-dead" value={d.escalate_after_dead}
          onChange={(e) => setD({ ...d, escalate_after_dead: Math.min(100, Math.max(1, Number(e.target.value) || 1)) })} />
      </label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="cf-notify-admins" checked={d.notify_system_admins} onChange={(e) => setD({ ...d, notify_system_admins: e.target.checked })} />{t('npp.cf_notify_admins')}</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="cf-automation" checked={d.automation_event} onChange={(e) => setD({ ...d, automation_event: e.target.checked })} />{t('npp.cf_automation')}</label>
      <button type="button" className="btn btn-accent" data-testid="cf-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="cf-dialog" title={t('npp.cf_title')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: s.version, body: { ...d, reason } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); } })} />
      )}
    </section>
  );
}
