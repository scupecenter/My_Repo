import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { usePurgeVoiceNotes, useSaveVoiceConfig, useVoiceConfig, type VoiceConfig } from '@/api/voice';
import { Select } from '@/components/ui/Select';
import { VoiceProviderPanel } from '@/components/VoiceProviderPanel';

/**
 * Administration > Settings > Screens > Voice notes (setting voice.config, contract 0.15.2520): the switch (off by default), the longest note, the largest file, whether a typed
 * transcript is allowed, and the retention. Retention is empty by default: nothing is ever removed. With a value, an admin runs the removal here; no job runs it.
 */
export function VoiceSettings() {
  const q = useVoiceConfig();
  if (!q.data) return <QueryFallback queries={[q]} testid="vns-loading" />;
  return <div className="space-y-4" data-testid="page-vns"><ConfigCard key={q.data.version} c={q.data} /><VoiceProviderPanel /><PurgeCard retention={q.data.retention_days} /></div>;
}

function ConfigCard({ c }: { c: VoiceConfig }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useSaveVoiceConfig();
  const [v, setV] = useState({ enabled: c.enabled, transcript: c.transcript, secs: String(c.max_seconds), mb: String(c.max_mb), days: c.retention_days === null ? '' : String(c.retention_days), dictation: c.dictation_enabled, commands: c.commands_enabled, tts: c.tts_enabled, language: c.language, dialect: c.dialect, rate: String(c.tts_rate), provider: c.provider, providerUrl: c.provider_url ?? '', providerModel: c.provider_model ?? '', providerKeyRef: c.provider_key_ref ?? '', providerLanguage: c.provider_language ?? 'auto', residency: c.data_residency ?? 'in_country_only', rawDays: String(c.raw_retention_days), emergency: c.emergency_stop });
  const [open, setOpen] = useState(false);
  const num = (s: string, a: number, b: number) => /^\d{1,4}$/.test(s) && Number(s) >= a && Number(s) <= b;
  const bad = !num(v.secs, 10, 600) || !num(v.mb, 1, 25) || (v.days.trim() !== '' && !num(v.days.trim(), 30, 3650)) || !/^[a-z]{2}(-[A-Z]{2})?$/.test(v.dialect) || !(Number(v.rate) >= 0.5 && Number(v.rate) <= 2) || !num(v.rawDays, 0, 3650);
  const body = { enabled: v.enabled, transcript: v.transcript, max_seconds: Number(v.secs), max_mb: Number(v.mb), retention_days: v.days.trim() === '' ? null : Number(v.days.trim()), dictation_enabled: v.dictation, commands_enabled: v.commands, tts_enabled: v.tts, language: v.language, dialect: v.dialect, tts_rate: Number(v.rate), provider: v.provider, provider_url: v.providerUrl, provider_model: v.providerModel, provider_key_ref: v.providerKeyRef, provider_language: v.providerLanguage, data_residency: v.residency, raw_retention_days: Number(v.rawDays), emergency_stop: v.emergency };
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
      <div className="flex flex-wrap gap-4">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="vns-dictation" checked={v.dictation} onChange={(e) => setV({ ...v, dictation: e.target.checked })} />{t('vns.dictation')}</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="vns-commands" checked={v.commands} onChange={(e) => setV({ ...v, commands: e.target.checked })} />{t('vns.commands')}</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="vns-tts" checked={v.tts} onChange={(e) => setV({ ...v, tts: e.target.checked })} />{t('vns.tts')}</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="vns-emergency" checked={v.emergency} onChange={(e) => setV({ ...v, emergency: e.target.checked })} />{t('vns.emergency')}</label>
      </div>
      <div className="flex flex-wrap gap-3">
        <label className="text-sm">{t('vns.language')}<Select className="input mt-1 block w-32" data-testid="vns-language" value={v.language} onChange={(e) => setV({ ...v, language: e.target.value as typeof v.language })}><option value="auto">{t('vns.language_auto')}</option><option value="ar">{t('vns.language_ar')}</option><option value="en">{t('vns.language_en')}</option></Select></label>
        <label className="text-sm">{t('vns.dialect')}<input className="input mt-1 block w-28" data-testid="vns-dialect" value={v.dialect} dir="ltr" onChange={(e) => setV({ ...v, dialect: e.target.value })} /></label>
        <label className="text-sm">{t('vns.rate')}<input inputMode="decimal" className="input mt-1 block w-24" data-testid="vns-rate" value={v.rate} dir="ltr" onChange={(e) => setV({ ...v, rate: e.target.value })} /></label>
        <label className="text-sm">{t('vns.provider')}<Select className="input mt-1 block w-36" data-testid="vns-provider" value={v.provider} onChange={(e) => setV({ ...v, provider: e.target.value as typeof v.provider })}><option value="browser">{t('vns.provider_browser')}</option><option value="local">{t('vns.provider_local')}</option><option value="external">{t('vns.provider_external')}</option></Select></label>
        <label className="text-sm">{t('vns.raw_days')}<input inputMode="numeric" className="input mt-1 block w-28" data-testid="vns-raw-days" value={v.rawDays} onChange={(e) => setV({ ...v, rawDays: e.target.value })} /></label>
      </div>
      {v.provider !== 'browser' && (
        <div className="flex flex-wrap gap-3">
          <label className="text-sm">{t('con15.url')}<input className="input mt-1 block w-72" data-testid="con15-url" value={v.providerUrl} dir="ltr" onChange={(e) => setV({ ...v, providerUrl: e.target.value })} /></label>
          <label className="text-sm">{t('con15.model')}<input className="input mt-1 block w-44" data-testid="con15-model" value={v.providerModel} dir="ltr" onChange={(e) => setV({ ...v, providerModel: e.target.value })} /></label>
          <label className="text-sm">{t('con15.key_ref')}<input className="input mt-1 block w-44" data-testid="con15-key-ref" value={v.providerKeyRef} dir="ltr" onChange={(e) => setV({ ...v, providerKeyRef: e.target.value })} /></label>
          <label className="text-sm">{t('con15.language')}<input className="input mt-1 block w-28" data-testid="con15-language" value={v.providerLanguage} dir="ltr" onChange={(e) => setV({ ...v, providerLanguage: e.target.value })} /></label>
          <label className="text-sm">{t('con15.residency')}<Select className="input mt-1 block w-52" data-testid="con15-residency" value={v.residency} onChange={(e) => setV({ ...v, residency: e.target.value as typeof v.residency })}><option value="in_country_only">{t('con15.residency_in')}</option><option value="external_allowed">{t('con15.residency_external')}</option></Select></label>
        </div>
      )}
      <p className="text-xs text-mute">{t('con15.note')}</p>
      <p className="text-xs text-mute">{t('vns.provider_note')}</p>
      <p className="text-xs text-mute">{t('vns.raw_note')}</p>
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
