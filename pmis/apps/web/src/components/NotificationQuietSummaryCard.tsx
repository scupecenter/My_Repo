import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNotificationQuietSummary, useSetNotificationQuietSummary, type NotificationQuietSummary } from '@/api/notificationPersonal';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { Select } from '@/components/ui/Select';

/** Settings > Alerts: the quiet-time summary and the channel digest (contract 0.15.9652). Both off by default. Audited, reason required. */
export function NotificationQuietSummaryCard() {
  const q = useNotificationQuietSummary();
  if (!q.data) return <QueryFallback queries={[q]} testid="qs-loading" />;
  return <Card key={q.data.version} s={q.data} />;
}

function Card({ s }: { s: NotificationQuietSummary }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useSetNotificationQuietSummary();
  const [d, setD] = useState({ quiet_summary: s.quiet_summary, channel_digest: s.channel_digest, channel_digest_hour: s.channel_digest_hour ?? 8, channel_digest_weekday: s.channel_digest_weekday ?? 1, channel_digest_channels: s.channel_digest_channels ?? ['whatsapp', 'sms'] });
  const [open, setOpen] = useState(false);
  const dirty = JSON.stringify(d) !== JSON.stringify({ quiet_summary: s.quiet_summary, channel_digest: s.channel_digest, channel_digest_hour: s.channel_digest_hour ?? 8, channel_digest_weekday: s.channel_digest_weekday ?? 1, channel_digest_channels: s.channel_digest_channels ?? ['whatsapp', 'sms'] });
  return (
    <section className="card space-y-3 p-4" data-testid="np-quiet-summary">
      <h2 className="font-bold">{t('npp.qs_title')}</h2>
      <p className="text-sm text-mute">{t('npp.qs_note')}</p>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="qs-summary" checked={d.quiet_summary} onChange={(e) => setD({ ...d, quiet_summary: e.target.checked })} />{t('npp.qs_summary')}</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="qs-digest" checked={d.channel_digest} onChange={(e) => setD({ ...d, channel_digest: e.target.checked })} />{t('npp.qs_digest')}</label>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">{t('npp.qs_hour')}
          <Select className="input mt-1 block" data-testid="qs-hour" value={d.channel_digest_hour} onChange={(e) => setD({ ...d, channel_digest_hour: Number(e.target.value) })}>
            {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
          </Select>
        </label>
        <label className="text-sm">{t('npp.qs_weekday')}
          <Select className="input mt-1 block" data-testid="qs-weekday" value={d.channel_digest_weekday} onChange={(e) => setD({ ...d, channel_digest_weekday: Number(e.target.value) })}>
            {[0, 1, 2, 3, 4, 5, 6].map((day) => <option key={day} value={day}>{new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 7 + day)))}</option>)}
          </Select>
        </label>
      </div>
      <fieldset className="space-y-1" data-testid="qs-channels">
        <legend className="text-sm font-semibold">{t('npp.qs_channels')}</legend>
        {(['sms', 'whatsapp', 'telegram', 'web_push'] as const).map((c) => (
          <label key={c} className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid={`qs-channel-${c}`} checked={d.channel_digest_channels.includes(c)}
              onChange={(e) => setD({ ...d, channel_digest_channels: e.target.checked ? [...d.channel_digest_channels, c] : d.channel_digest_channels.filter((x) => x !== c) })} />
            {t(`np.ch_${c}`)}
          </label>
        ))}
      </fieldset>
      <button type="button" className="btn btn-accent" data-testid="qs-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="qs-dialog" title={t('npp.qs_title')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: s.version, body: { ...d, reason } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); } })} />
      )}
    </section>
  );
}
