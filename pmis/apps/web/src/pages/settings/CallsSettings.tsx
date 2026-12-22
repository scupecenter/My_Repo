import { Phone } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CallsFeatures } from '@/api/types';
import { useCallsConfig, useCallsSettings, useSetCallsConfig, useSetCallsSettings, useTestCallsConfig } from '@/api/calls';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Settings > Connect > Calls (migration 8064, contract 0.15.8064). OFF by default: while off, no call can be started or joined.
 * The module switch and the per-surface options take a reason and a step-up and are audited. The call server configuration
 * (url, API key, secret) is admin-only; the secret is write-only, is stored encrypted and is never returned (has_secret marks it).
 */
export function CallsSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useCallsSettings(), set = useSetCallsSettings();
  const cfg = useCallsConfig(), setCfg = useSetCallsConfig(), testCfg = useTestCallsConfig();
  const [draft, setDraft] = useState<CallsFeatures | null>(null);
  const [open, setOpen] = useState(false);
  const [cfgOpen, setCfgOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [secret, setSecret] = useState('');
  const [clearSecret, setClearSecret] = useState(false);
  if (!q.data || !cfg.data) return <QueryFallback queries={[q, cfg]} testid="callset-loading" />;
  const cur = q.data;
  const base: CallsFeatures = { enabled: cur.enabled, video: cur.video, direct: cur.direct, channels: cur.channels, meetings: cur.meetings };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<CallsFeatures>) => setDraft({ ...v, ...p });
  const toggle = (key: keyof CallsFeatures, testid: string, label: string, note?: string) => (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-1" data-testid={testid} disabled={ro || (key !== 'enabled' && !v.enabled)} checked={!!v[key]} onChange={(e) => patch({ [key]: e.target.checked })} />
      <span><span className="font-semibold">{t(label)}</span>{note && <span className="block text-xs text-mute">{t(note)}</span>}</span>
    </label>
  );
  const openCfg = () => { setUrl(cfg.data?.url ?? ''); setApiKey(cfg.data?.api_key ?? ''); setSecret(''); setClearSecret(false); setCfgOpen(true); };
  return (
    <section className="card space-y-4 p-4" data-testid="page-calls-settings">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Phone size={16} aria-hidden />{t('callset.title')}</h2>
        <p className="text-sm text-mute">{t('callset.note')}</p>
      </div>
      {toggle('enabled', 'callset-enabled', 'callset.enabled', 'callset.enabled_note')}
      {toggle('video', 'callset-video', 'callset.video', 'callset.video_note')}
      {toggle('direct', 'callset-direct', 'callset.direct', 'callset.direct_note')}
      {toggle('channels', 'callset-channels', 'callset.channels', 'callset.channels_note')}
      {toggle('meetings', 'callset-meetings', 'callset.meetings', 'callset.meetings_note')}
      <div className="rounded-md bg-soft p-3" data-testid="callset-config">
        <h3 className="text-sm font-semibold">{t('callset.config')}</h3>
        <p className="mt-1 text-sm" data-testid="callset-config-state">
          {cfg.data.configured
            ? t('callset.config_set', { url: cfg.data.url, key: cfg.data.api_key })
            : t('callset.config_missing')}
          {cfg.data.has_secret && <span className="ms-1 text-xs text-mute">{t('callset.has_secret')}</span>}
        </p>
        <p className="mt-1 text-xs text-mute" data-testid="callset-mode">{t(cfg.data.mode === 'custom' ? 'callset.mode_custom' : 'callset.mode_embedded')}</p>
        {!ro && <button type="button" className="btn mt-2 ms-2" data-testid="callset-test" disabled={testCfg.isPending} onClick={() => testCfg.mutate()}>{t('callset.test')}</button>}
        {testCfg.data && <p className="mt-2 text-sm" data-testid="callset-test-result">{testCfg.data.ok
          ? t('callset.test_ok', { mode: testCfg.data.mode, ms: testCfg.data.latency_ms ?? 0, rooms: testCfg.data.rooms ?? 0 })
          : t('callset.test_fail', { error: testCfg.data.error ?? 'unknown' })}</p>}
        {!ro && <button type="button" className="btn mt-2" data-testid="callset-config-open" onClick={openCfg}>{t('callset.config_edit')}</button>}
      </div>
      <p className="text-xs text-mute" data-testid="callset-updated">
        {cur.updated_by && cur.updated_at ? t('threads.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('threads.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="callset-readonly">{t('threads.readonly')}</p>
        : <button className="btn btn-accent" data-testid="callset-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty && !ro} needsReason label={t('callset.title')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="callset-dialog" title={t('callset.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('callset.note')}</p>
        </FormDialog>
      )}
      {cfgOpen && (
        <FormDialog open onClose={() => setCfgOpen(false)} testid="callset-config-dialog" title={t('callset.config')} busy={setCfg.isPending} error={setCfg.isError ? errText(setCfg.error, t) : null}
          onSubmit={(reason) => setCfg.mutate({
            version: cfg.data?.version, reason,
            url: url.trim() || undefined, api_key: apiKey.trim() || undefined,
            secret: secret || undefined, clear_secret: clearSecret || undefined,
          }, { onSuccess: () => { toast(t('settings.audited')); setCfgOpen(false); } })}>
          <label className="block text-sm font-semibold">{t('callset.url')}
            <input className="input mt-1 font-normal" dir="ltr" data-testid="callset-url" maxLength={500} placeholder="wss://" value={url} onChange={(e) => setUrl(e.target.value)} /></label>
          <label className="block text-sm font-semibold">{t('callset.api_key')}
            <input className="input mt-1 font-normal" dir="ltr" data-testid="callset-apikey" maxLength={200} value={apiKey} onChange={(e) => setApiKey(e.target.value)} /></label>
          <label className="block text-sm font-semibold">{t('callset.secret')}
            <input type="password" className="input mt-1 font-normal" dir="ltr" data-testid="callset-secret" maxLength={500} placeholder={cfg.data?.has_secret ? t('callset.secret_keep') : ''} value={secret} onChange={(e) => setSecret(e.target.value)} /></label>
          {cfg.data?.has_secret && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" data-testid="callset-clear-secret" checked={clearSecret} onChange={(e) => setClearSecret(e.target.checked)} />{t('callset.clear_secret')}
            </label>
          )}
        </FormDialog>
      )}
    </section>
  );
}
