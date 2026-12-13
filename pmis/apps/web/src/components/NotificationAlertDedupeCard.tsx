import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNotificationAlertDedupe, useSetNotificationAlertDedupe, type NotificationAlertDedupe } from '@/api/notificationPersonal';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

const KEYS = ['kind', 'title', 'link', 'task', 'channel', 'module', 'region'] as const;

/** Settings > Alerts: grouping of repeated same-state alerts (contract 0.15.9653). Off by default.
 *  Urgent alerts and required escalation always bypass grouping. Audited, reason required. */
export function NotificationAlertDedupeCard() {
  const q = useNotificationAlertDedupe();
  if (!q.data) return <QueryFallback queries={[q]} testid="ad-loading" />;
  return <Card key={q.data.version} s={q.data} />;
}

function Card({ s }: { s: NotificationAlertDedupe }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useSetNotificationAlertDedupe();
  const initial = { enabled: s.enabled, window_minutes: s.window_minutes, grouping_keys: s.grouping_keys };
  const [d, setD] = useState(initial);
  const [open, setOpen] = useState(false);
  const dirty = JSON.stringify(d) !== JSON.stringify(initial);
  const m = s.metrics;
  return (
    <section className="card space-y-3 p-4" data-testid="np-alert-dedupe">
      <h2 className="font-bold">{t('npp.ad_title')}</h2>
      <p className="text-sm text-mute">{t('npp.ad_note')}</p>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="ad-enabled" checked={d.enabled} onChange={(e) => setD({ ...d, enabled: e.target.checked })} />{t('npp.ad_enabled')}</label>
      <label className="block text-sm">{t('npp.ad_window')}
        <input type="number" className="input mt-1 block" data-testid="ad-window" min={1} max={10080} value={d.window_minutes}
          onChange={(e) => setD({ ...d, window_minutes: Number(e.target.value) })} />
      </label>
      <fieldset className="space-y-1" data-testid="ad-keys">
        <legend className="text-sm font-semibold">{t('npp.ad_keys')}</legend>
        {KEYS.map((k) => (
          <label key={k} className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid={`ad-key-${k}`} checked={d.grouping_keys.includes(k)}
              onChange={(e) => setD({ ...d, grouping_keys: e.target.checked ? [...d.grouping_keys, k] : d.grouping_keys.filter((x) => x !== k) })} />
            {t(`npp.ad_key_${k}`)}
          </label>
        ))}
      </fieldset>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="ad-urgent-bypass" checked disabled />{t('npp.ad_urgent_bypass')}</label>
      {m && <p className="text-sm text-mute" data-testid="ad-metrics">{t('npp.ad_metrics', { delivered: m.delivered, grouped: m.grouped, pct: m.noise_removed_pct, esc: m.escalation_delivered, lost: m.lost_escalation })}</p>}
      <button type="button" className="btn btn-accent" data-testid="ad-save" disabled={!dirty || d.grouping_keys.length === 0} onClick={() => setOpen(true)}>{t('common.save')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="ad-dialog" title={t('npp.ad_title')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: s.version, body: { ...d, urgent_bypass: true, reason } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); } })} />
      )}
    </section>
  );
}
