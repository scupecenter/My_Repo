import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNotificationQuietSummary, useSetNotificationQuietSummary, type NotificationQuietSummary } from '@/api/notificationPersonal';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/** Settings > Alerts: the quiet-time summary and the channel digest (contract 0.15.1011). Both off by default. Audited, reason required. */
export function NotificationQuietSummaryCard() {
  const q = useNotificationQuietSummary();
  if (!q.data) return <QueryFallback queries={[q]} testid="qs-loading" />;
  return <Card key={q.data.version} s={q.data} />;
}

function Card({ s }: { s: NotificationQuietSummary }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useSetNotificationQuietSummary();
  const [d, setD] = useState({ quiet_summary: s.quiet_summary, channel_digest: s.channel_digest });
  const [open, setOpen] = useState(false);
  const dirty = d.quiet_summary !== s.quiet_summary || d.channel_digest !== s.channel_digest;
  return (
    <section className="card space-y-3 p-4" data-testid="np-quiet-summary">
      <h2 className="font-bold">{t('npp.qs_title')}</h2>
      <p className="text-sm text-mute">{t('npp.qs_note')}</p>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="qs-summary" checked={d.quiet_summary} onChange={(e) => setD({ ...d, quiet_summary: e.target.checked })} />{t('npp.qs_summary')}</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="qs-digest" checked={d.channel_digest} onChange={(e) => setD({ ...d, channel_digest: e.target.checked })} />{t('npp.qs_digest')}</label>
      <button type="button" className="btn btn-accent" data-testid="qs-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="qs-dialog" title={t('npp.qs_title')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: s.version, body: { ...d, reason } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); } })} />
      )}
    </section>
  );
}
