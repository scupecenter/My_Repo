import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { usePurgeVoiceNotes, useSaveVoiceConfig, useVoiceConfig, type VoiceConfig } from '@/api/voice';

/**
 * Administration > Settings > Screens > Voice notes (setting voice.config, contract 0.15.2520): the switch (off by default), the longest note, the largest file, whether a typed
 * transcript is allowed, and the retention. Retention is empty by default: nothing is ever removed. With a value, an admin runs the removal here; no job runs it.
 */
export function VoiceSettings() {
  const q = useVoiceConfig();
  if (!q.data) return <QueryFallback queries={[q]} testid="vns-loading" />;
  return <div className="space-y-4" data-testid="page-vns"><ConfigCard key={q.data.version} c={q.data} /><PurgeCard retention={q.data.retention_days} /></div>;
}

function ConfigCard({ c }: { c: VoiceConfig }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useSaveVoiceConfig();
  const [v, setV] = useState({ enabled: c.enabled, transcript: c.transcript, secs: String(c.max_seconds), mb: String(c.max_mb), days: c.retention_days === null ? '' : String(c.retention_days) });
  const [open, setOpen] = useState(false);
  const num = (s: string, a: number, b: number) => /^\d{1,4}$/.test(s) && Number(s) >= a && Number(s) <= b;
  const bad = !num(v.secs, 10, 600) || !num(v.mb, 1, 25) || (v.days.trim() !== '' && !num(v.days.trim(), 30, 3650));
  const body = { enabled: v.enabled, transcript: v.transcript, max_seconds: Number(v.secs), max_mb: Number(v.mb), retention_days: v.days.trim() === '' ? null : Number(v.days.trim()) };
  return (
    <section className="card space-y-3 p-4">
      <div><h2 className="font-bold">{t('vns.title')}</h2><p className="text-sm text-mute">{t('vns.note')}</p></div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="vns-enabled" checked={v.enabled} onChange={(e) => setV({ ...v, enabled: e.target.checked })} />{t('vns.enabled')}</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="vns-transcript" checked={v.transcript} onChange={(e) => setV({ ...v, transcript: e.target.checked })} />{t('vns.transcript')}</label>
      <div className="flex flex-wrap gap-3">
        <label className="text-sm">{t('vns.secs')}<input inputMode="numeric" className="input mt-1 block w-28" data-testid="vns-secs" value={v.secs} onChange={(e) => setV({ ...v, secs: e.target.value })} /></label>
        <label className="text-sm">{t('vns.mb')}<input inputMode="numeric" className="input mt-1 block w-28" data-testid="vns-mb" value={v.mb} onChange={(e) => setV({ ...v, mb: e.target.value })} /></label>
        <label className="text-sm">{t('vns.days')}<input inputMode="numeric" className="input mt-1 block w-28" data-testid="vns-days" placeholder={t('vns.days_none')} value={v.days} onChange={(e) => setV({ ...v, days: e.target.value })} /></label>
      </div>
      <p className="text-xs text-mute">{t('vns.days_note')}</p>
      <button type="button" className="btn btn-accent" data-testid="vns-save" disabled={bad} onClick={() => setOpen(true)}>{t('common.save')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="vns-dialog" title={t('vns.title')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: c.version, body: { ...body, reason } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); } })} />
      )}
    </section>
  );
}

function PurgeCard({ retention }: { retention: number | null }) {
  const { t } = useTranslation();
  const toast = useToast();
  const purge = usePurgeVoiceNotes();
  const [open, setOpen] = useState(false);
  return (
    <section className="card space-y-2 p-4" data-testid="vns-purge-card">
      <h2 className="font-bold">{t('vns.purge_title')}</h2>
      <p className="text-sm text-mute">{retention === null ? t('vns.purge_off') : t('vns.purge_note', { n: retention })}</p>
      <button type="button" className="btn" data-testid="vns-purge" disabled={retention === null} onClick={() => setOpen(true)}>{t('vns.purge_run')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="vns-purge-dialog" title={t('vns.purge_title')} busy={purge.isPending} error={purge.isError ? errText(purge.error, t) : null}
          onSubmit={(reason) => purge.mutate({ reason }, { onSuccess: (r) => { toast(t('vns.purged', { n: r.purged })); setOpen(false); } })} />
      )}
    </section>
  );
}
