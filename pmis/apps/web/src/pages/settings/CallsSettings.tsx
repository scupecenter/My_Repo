import { Phone } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CallsFeatures } from '@/api/types';
import { useCallsConfig, useCallsSettings, useClearCallsConfig, useSetCallsConfig, useSetCallsSettings, useTestCallsConfig } from '@/api/calls';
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
  const cfg = useCallsConfig(), setCfg = useSetCallsConfig(), testCfg = useTestCallsConfig(), clearCfg = useClearCallsConfig();
  const [draft, setDraft] = useState<CallsFeatures | null>(null);
  const [open, setOpen] = useState(false);
  const [cfgOpen, setCfgOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [secret, setSecret] = useState('');
  const [clearSecret, setClearSecret] = useState(false);
  const [mode, setMode] = useState<'embedded' | 'cloud'>('embedded');
  const [testOpen, setTestOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  // Audio/video device test (99990): microphone level and camera preview on this device only; nothing is
  // sent anywhere, and every track stops when the panel closes or the page is left.
  const [devOpen, setDevOpen] = useState(false);
  const [devState, setDevState] = useState<{ mic: 'idle' | 'ok' | 'failed'; cam: 'idle' | 'ok' | 'failed' }>({ mic: 'idle', cam: 'idle' });
  const [micLevel, setMicLevel] = useState(0);
  const streamRef = useRef<MediaStreamTrack[]>([]);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<{ ctx: AudioContext; timer: number } | null>(null);
  const stopDevices = () => {
    streamRef.current.forEach((track) => track.stop());
    streamRef.current = [];
    if (videoRef.current) videoRef.current.srcObject = null;
    if (audioRef.current) { window.clearInterval(audioRef.current.timer); void audioRef.current.ctx.close(); audioRef.current = null; }
    setMicLevel(0);
  };
  useEffect(() => () => {
    streamRef.current.forEach((track) => track.stop());
    if (audioRef.current) { window.clearInterval(audioRef.current.timer); void audioRef.current.ctx.close(); }
  }, []);
  const startDevices = async () => {
    stopDevices();
    setDevState({ mic: 'idle', cam: 'idle' });
    if (!navigator.mediaDevices?.getUserMedia) { setDevState({ mic: 'failed', cam: 'failed' }); return; }
    const tracks: MediaStreamTrack[] = [];
    try {
      const audio = await navigator.mediaDevices.getUserMedia({ audio: true });
      tracks.push(...audio.getAudioTracks());
      setDevState((d) => ({ ...d, mic: 'ok' }));
      const Ctx = window.AudioContext;
      try { if (Ctx) {
        const ctx = new Ctx();
        const analyser = ctx.createAnalyser();
        ctx.createMediaStreamSource(audio).connect(analyser);
        const buf = new Uint8Array(analyser.fftSize);
        const timer = window.setInterval(() => {
          analyser.getByteTimeDomainData(buf);
          let sum = 0;
          for (const x of buf) sum += (x - 128) * (x - 128);
          setMicLevel(Math.min(100, Math.round(Math.sqrt(sum / buf.length) * 4)));
        }, 200);
        audioRef.current = { ctx, timer };
      } } catch { /* the level meter is optional; the microphone itself already opened */ }
    } catch { setDevState((d) => ({ ...d, mic: 'failed' })); }
    try {
      const video = await navigator.mediaDevices.getUserMedia({ video: true });
      tracks.push(...video.getVideoTracks());
      setDevState((d) => ({ ...d, cam: 'ok' }));
      // Attaching the preview must never re-mark a working camera as failed (some
      // environments refuse srcObject/play while getUserMedia itself succeeded).
      try { if (videoRef.current) { videoRef.current.srcObject = video; void videoRef.current.play().catch(() => undefined); } } catch { /* preview only */ }
    } catch { setDevState((d) => ({ ...d, cam: 'failed' })); }
    streamRef.current = tracks;
  };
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
  const openCfg = () => { setMode(cfg.data?.mode ?? 'embedded'); setUrl(cfg.data?.url ?? ''); setApiKey(cfg.data?.api_key ?? ''); setSecret(''); setClearSecret(false); setCfgOpen(true); };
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
          {cfg.data.mode === 'embedded'
            ? t(cfg.data.embedded_available ? 'callset.embedded_ready' : 'callset.embedded_missing')
            : cfg.data.configured
              ? t('callset.config_set', { url: cfg.data.url, key: cfg.data.api_key })
              : t('callset.config_missing')}
          {cfg.data.has_secret && <span className="ms-1 text-xs text-mute">{t('callset.has_secret')}</span>}
        </p>
        <p className="mt-1 text-sm" data-testid="callset-mode-state">{t(cfg.data.mode === 'embedded' ? 'callset.mode_embedded' : 'callset.mode_cloud')}</p>
        {cfg.data.mode === 'embedded' && <p className="mt-1 text-sm text-mute" data-testid="callset-embedded-state">{t(cfg.data.embedded_available ? 'callset.embedded_ready' : 'callset.embedded_missing')}</p>}
        <p className="mt-1 text-sm text-mute" data-testid="callset-turn-state">
          {t(cfg.data.turn_available ? 'callset.turn_ready' : 'callset.turn_missing')}
          <span className="block text-xs" data-testid="callset-turn-ports">{t('callset.turn_ports')}</span>
        </p>
        <p className="mt-1 text-sm" data-testid="callset-health">
          {t('callset.health')}: {t(`callset.health_${cfg.data.health.status}`)}
          {cfg.data.health.last_test_at && <span className="ms-1 text-xs text-mute">{fmtDateTime(cfg.data.health.last_test_at, i18n.language === 'ar' ? 'ar' : 'en')}</span>}
          {cfg.data.health.detail && <span className="block text-xs text-mute">{cfg.data.health.detail}</span>}
        </p>
        {!ro && (
          <span className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="btn" data-testid="callset-config-open" onClick={openCfg}>{t('callset.config_edit')}</button>
            <button type="button" className="btn" data-testid="callset-test-open" onClick={() => setTestOpen(true)}>{t('callset.test')}</button>
            <button type="button" className="btn" data-testid="callset-delete-open" onClick={() => setDeleteOpen(true)}>{t('callset.delete_config')}</button>
            <button type="button" className="btn" data-testid="callset-device-open" onClick={() => { setDevOpen(true); void startDevices(); }}>{t('callset.device_test')}</button>
          </span>
        )}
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
            version: cfg.data?.version, reason, mode,
            url: url.trim() || undefined, api_key: apiKey.trim() || undefined,
            secret: secret || undefined, clear_secret: clearSecret || undefined,
          }, { onSuccess: () => { toast(t('settings.audited')); setCfgOpen(false); } })}>
          <label className="block text-sm font-semibold">{t('callset.mode')}
            <select className="input mt-1 font-normal" data-testid="callset-mode" value={mode} onChange={(e) => setMode(e.target.value as 'embedded' | 'cloud')}>
              <option value="embedded">{t('callset.mode_embedded')}</option>
              <option value="cloud">{t('callset.mode_cloud')}</option>
            </select></label>
          {mode === 'embedded' && <p className="text-sm text-mute" data-testid="callset-embedded-note">{t(cfg.data?.embedded_available ? 'callset.embedded_ready' : 'callset.embedded_missing')}</p>}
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
      {testOpen && (
        <FormDialog open onClose={() => setTestOpen(false)} testid="callset-test-dialog" title={t('callset.test')} busy={testCfg.isPending} error={testCfg.isError ? errText(testCfg.error, t) : null}
          onSubmit={(reason) => testCfg.mutate({ reason }, { onSuccess: (r) => { toast(t(r.ok ? 'callset.test_ok' : 'callset.test_failed')); setTestOpen(false); } })}>
          <p className="text-sm text-mute">{t('callset.health')}: {t(`callset.health_${cfg.data.health.status}`)}</p>
        </FormDialog>
      )}
      {devOpen && (
        <div className="rounded-md bg-soft p-3" data-testid="callset-device-panel">
          <h3 className="text-sm font-semibold">{t('callset.device_test')}</h3>
          <p className="mt-1 text-sm text-mute">{t('callset.device_note')}</p>
          <video ref={videoRef} data-testid="callset-device-video" className="mt-2 w-full max-w-sm rounded-md bg-black" muted playsInline />
          <p className="mt-2 text-sm" data-testid="callset-device-mic">{t(devState.mic === 'ok' ? 'callset.device_mic_ok' : devState.mic === 'failed' ? 'callset.device_mic_failed' : 'callset.device_waiting')}</p>
          <div className="mt-1 h-2 w-full max-w-sm rounded bg-soft" role="meter" aria-label={t('callset.device_level')} aria-valuenow={micLevel} aria-valuemin={0} aria-valuemax={100} data-testid="callset-device-mic-level">
            <div className="h-2 rounded bg-accent" style={{ width: `${micLevel}%` }} />
          </div>
          <p className="mt-2 text-sm" data-testid="callset-device-cam">{t(devState.cam === 'ok' ? 'callset.device_cam_ok' : devState.cam === 'failed' ? 'callset.device_cam_failed' : 'callset.device_waiting')}</p>
          <span className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="btn" data-testid="callset-device-restart" onClick={() => void startDevices()}>{t('callset.device_start')}</button>
            <button type="button" className="btn" data-testid="callset-device-stop" onClick={() => { stopDevices(); setDevOpen(false); setDevState({ mic: 'idle', cam: 'idle' }); }}>{t('callset.device_stop')}</button>
          </span>
        </div>
      )}
      {deleteOpen && (
        <FormDialog open onClose={() => setDeleteOpen(false)} testid="callset-delete-dialog" title={t('callset.delete_config')} busy={clearCfg.isPending} error={clearCfg.isError ? errText(clearCfg.error, t) : null}
          onSubmit={(reason) => clearCfg.mutate({ version: cfg.data?.version, reason }, { onSuccess: () => { toast(t('settings.audited')); setDeleteOpen(false); } })}>
          <p className="text-sm text-mute">{t('callset.delete_note')}</p>
        </FormDialog>
      )}
    </section>
  );
}
