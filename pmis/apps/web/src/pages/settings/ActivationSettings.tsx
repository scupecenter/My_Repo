import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useLanguages, useLicenseKey, useSaveLanguage, useSaveLicenseKey,
  useSaveVoiceMeeting, useSetLanguageEnabled, useTestLanguage, useTestLicenseKey,
  useTestVoiceMeeting, useVoiceMeetingSettings, useWipeLanguage,
} from '@/api/activation';
import { api } from '@/api/client';
import { applyLanguagePack, forgetLanguagePack, forgetMarketplacePackage, nextLanguageGeneration } from '@/i18n';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Settings > Data > Activation: signed-license vendor key, meeting voice and added languages.
 * Enter, test against the real server, enable or disable, wipe the secret or key. No
 * server-environment edit and no extra code after activation.
 */
export function ActivationSettings() {
  const { t } = useTranslation();
  return (
    <section className="card space-y-4 p-4" data-testid="page-activation-settings">
      <div><h2 className="font-bold">{t('activation.title')}</h2>
      <p className="text-sm text-mute">{t('activation.note')}</p></div>
      <LicenseKeySection />
      <VoiceMeetingSection />
      <LanguageSection />
    </section>
  );
}

function LicenseKeySection() {
  const { t } = useTranslation(); const toast = useToast();
  const q = useLicenseKey(); const save = useSaveLicenseKey(); const test = useTestLicenseKey();
  const [pem, setPem] = useState(''); const [enabled, setEnabled] = useState<boolean | null>(null);
  const [reason, setReason] = useState(''); const [result, setResult] = useState<string | null>(null);
  const [confirmReplace, setConfirmReplace] = useState(false);
  if (!q.data) return null;
  const cur = q.data; const on = enabled ?? cur.enabled;
  const err = (e: { problem?: { detail?: string; code?: string } }) => setResult(e.problem?.detail ?? e.problem?.code ?? 'error');
  return (
    <div className="space-y-3 rounded-md border border-line p-3" data-testid="activation-license-key">
      <UnsavedGuard scope="settings" dirty={pem !== '' || enabled !== null || reason !== ''} label={t('activation.lic_title')} />
      <div><h3 className="font-semibold">{t('activation.lic_title')}</h3>
      <p className="text-sm text-mute">{t('activation.lic_note')}</p></div>
      {cur.has_key && <p className="text-sm font-mono" dir="ltr" data-testid="lic-fingerprint">{cur.fingerprint}</p>}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="lic-enabled" checked={on} onChange={(e) => setEnabled(e.target.checked)} />
        {t('activation.lic_enabled')}</label>
      <label className="block text-sm">{t('activation.lic_pem')}
        <textarea className="input mt-1 w-full font-mono" dir="ltr" rows={4} data-testid="lic-pem" value={pem}
          onChange={(e) => setPem(e.target.value)} autoComplete="off" /></label>
      <label className="block text-sm">{t('activation.lic_file')}
        <input className="input mt-1 w-full" type="file" accept=".pem,.pub,.txt,text/plain" data-testid="lic-file"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void f.text().then(setPem); }} /></label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="lic-confirm-replace" checked={confirmReplace}
          onChange={(e) => setConfirmReplace(e.target.checked)} />
        {t('activation.lic_confirm_replace')}</label>
      <label className="block text-sm">{t('activation.reason')}
        <input className="input mt-1 w-full" data-testid="lic-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      {result && <p className="text-sm" data-testid="lic-result">{result}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" data-testid="lic-test" disabled={!pem || test.isPending}
          onClick={() => test.mutate({ public_key_pem: pem }, { onSuccess: (r) => setResult(r.detail), onError: err })}>{t('activation.test')}</button>
        <button type="button" className="btn btn-accent" data-testid="lic-save" disabled={save.isPending || reason.trim().length < 3}
          onClick={() => save.mutate({ enabled: on, public_key_pem: pem, confirm_replace: confirmReplace, reason, version: cur.version },
            { onSuccess: () => { setPem(''); setEnabled(null); setReason(''); toast(t('activation.saved')); }, onError: err })}>
          {t('activation.save')}</button>
        <button type="button" className="btn" data-testid="lic-wipe" disabled={save.isPending || reason.trim().length < 3}
          onClick={() => save.mutate({ enabled: false, public_key_pem: '', clear_key: true, confirm_replace: confirmReplace, reason, version: cur.version },
            { onSuccess: () => { setPem(''); setEnabled(null); setReason(''); toast(t('activation.wiped')); }, onError: err })}>
          {t('activation.wipe')}</button>
      </div>
    </div>
  );
}

function VoiceMeetingSection() {
  const { t } = useTranslation(); const toast = useToast();
  const q = useVoiceMeetingSettings(); const save = useSaveVoiceMeeting(); const test = useTestVoiceMeeting();
  const [form, setForm] = useState<Record<string, string> | null>(null);
  const [flags, setFlags] = useState<Record<string, boolean> | null>(null);
  const [reason, setReason] = useState(''); const [result, setResult] = useState<string | null>(null);
  if (!q.data) return null;
  const cur = q.data;
  const f = form ?? { provider: cur.provider, base_url: cur.base_url, region: cur.region,
    model: cur.model, translation_model: cur.translation_model,
    source_language: cur.source_language, target_languages: cur.target_languages.join(', '),
    retention_days: String(cur.retention_days),
    voiceover_rate: String(cur.voiceover_rate), secret: '' };
  const fl = flags ?? { enabled: cur.enabled, captions_enabled: cur.captions_enabled,
    translation_enabled: cur.translation_enabled, transcription_enabled: cur.transcription_enabled,
    voiceover_enabled: cur.voiceover_enabled,
    store_transcript: cur.store_transcript };
  const set = (k: string, v: string) => setForm({ ...f, [k]: v });
  const body = { provider: f.provider as typeof cur.provider,
    base_url: f.base_url, region: f.region, model: f.model,
    translation_model: f.translation_model, source_language: f.source_language || 'auto',
    target_languages: f.target_languages.split(/[\\s,]+/).map((x) => x.trim()).filter(Boolean),
    retention_days: Number(f.retention_days) || 30,
    captions_enabled: fl.captions_enabled, translation_enabled: fl.translation_enabled,
    transcription_enabled: fl.transcription_enabled,
    voiceover_enabled: fl.voiceover_enabled,
    voiceover_rate: Math.min(2, Math.max(0.5, Number(f.voiceover_rate) || 1)),
    store_transcript: fl.store_transcript,
    secret: f.secret || undefined };
  const err = (e: { problem?: { detail?: string; code?: string } }) =>
    setResult(e.problem?.detail ?? e.problem?.code ?? 'error');
  const check = (key: string, label: string, testid: string) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" data-testid={testid} checked={fl[key]}
        onChange={(e) => setFlags({ ...fl, [key]: e.target.checked })} />{label}
    </label>
  );
  const field = (key: string, label: string, testid: string, type = 'text') => (
    <label className="block text-sm">{label}
      <input className="input mt-1 w-full" dir="ltr" type={type} data-testid={testid} value={f[key]}
        autoComplete={type === 'password' ? 'new-password' : 'off'}
        onChange={(e) => set(key, e.target.value)} /></label>
  );
  return (
    <div className="space-y-3 rounded-md border border-line p-3" data-testid="activation-voice-meeting">
      <UnsavedGuard scope="settings" dirty={form !== null || flags !== null || reason !== ''}
        label={t('activation.voice_title')} />
      <div><h3 className="font-semibold">{t('activation.voice_title')}</h3>
      <p className="text-sm text-mute">{t('activation.voice_note')}</p></div>
      <p className="text-sm" data-testid="voice-state">
        {t(cur.enabled ? 'activation.on' : 'activation.off')}
        {cur.has_secret ? ` · ${t('activation.has_secret')}` : ''}</p>
      {check('enabled', t('activation.turn_on'), 'voice-enabled')}
      <label className="block text-sm">{t('activation.voice_provider')}
        <select className="input mt-1 w-full" data-testid="voice-provider" value={f.provider}
          onChange={(e) => set('provider', e.target.value)}>
          <option value="browser">{t('activation.voice_browser')}</option>
          <option value="openai">OpenAI</option>
          <option value="azure">Azure</option>
          <option value="deepgram">Deepgram</option>
          <option value="google">Google</option>
          <option value="custom">{t('activation.voice_custom')}</option>
        </select></label>
      {field('base_url', t('activation.voice_base_url'), 'voice-base-url')}
      {field('region', t('activation.voice_region'), 'voice-region')}
      {field('model', t('activation.voice_model'), 'voice-model')}
      {field('translation_model', t('activation.voice_translation_model'), 'voice-translation-model')}
      {field('source_language', t('activation.voice_source_language'), 'voice-source-language')}
      {field('target_languages', t('activation.voice_target_languages'), 'voice-target-languages')}
      {field('secret', t('activation.voice_key'), 'voice-secret', 'password')}
      {check('captions_enabled', t('activation.voice_captions'), 'voice-captions')}
      {check('translation_enabled', t('activation.voice_translation'), 'voice-translation')}
      {check('transcription_enabled', t('activation.voice_transcription'), 'voice-transcription')}
      {check('voiceover_enabled', t('activation.voice_voiceover'), 'voice-voiceover')}
      {field('voiceover_rate', t('activation.voice_voiceover_rate'), 'voice-voiceover-rate', 'number')}
      {check('store_transcript', t('activation.voice_store_transcript'), 'voice-store-transcript')}
      {field('retention_days', t('activation.voice_retention_days'), 'voice-retention-days', 'number')}
      <label className="block text-sm">{t('activation.reason')}
        <input className="input mt-1 w-full" data-testid="voice-reason" value={reason}
          onChange={(e) => setReason(e.target.value)} /></label>
      {result && <p className="text-sm" data-testid="voice-result">{result}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" data-testid="voice-test" disabled={test.isPending}
          onClick={() => test.mutate(body, { onSuccess: (r) => setResult(r.detail), onError: err })}>
          {t('activation.test')}</button>
        <button type="button" className="btn btn-accent" data-testid="voice-save"
          disabled={save.isPending || reason.trim().length < 3}
          onClick={() => save.mutate({ ...body, enabled: fl.enabled, reason, version: cur.version },
            { onSuccess: () => { setForm(null); setFlags(null); setReason(''); toast(t('activation.saved')); },
              onError: err })}>{t('activation.save')}</button>
        <button type="button" className="btn" data-testid="voice-wipe"
          disabled={save.isPending || reason.trim().length < 3}
          onClick={() => save.mutate({ ...body, enabled: false, secret: undefined,
              clear_secret: true, reason, version: cur.version },
            { onSuccess: () => { setForm(null); setFlags(null); setReason(''); toast(t('activation.wiped')); },
              onError: err })}>{t('activation.wipe')}</button>
      </div>
    </div>
  );
}

function LanguageSection() {
  const { t } = useTranslation(); const toast = useToast();
  const q = useLanguages(); const test = useTestLanguage(); const save = useSaveLanguage();
  const toggle = useSetLanguageEnabled(); const wipe = useWipeLanguage();
  const [text, setText] = useState(''); const [reason, setReason] = useState(''); const [result, setResult] = useState<string | null>(null);
  const pack = () => { try { return JSON.parse(text) as unknown; } catch { setResult(t('activation.lang_bad_json')); return null; } };
  const err = (e: { problem?: { detail?: string; code?: string } }) => setResult(e.problem?.detail ?? e.problem?.code ?? 'error');
  const apply = async (code: string, dir: 'ltr' | 'rtl') => {
    const generation = nextLanguageGeneration();
    const data = await api.get<{ translations: Record<string, string> }>(`/settings/languages/${code}`);
    forgetMarketplacePackage();
    await applyLanguagePack(code, dir, data.translations, generation);
    toast(t('activation.lang_applied'));
  };
  const returned = (code: string) => {
    const back = forgetLanguagePack(code);
    if (back) toast(t('activation.lang_returned', { name: back === 'ar' ? 'العربية' : 'English' }));
  };
  return (
    <div className="space-y-3 rounded-md border border-line p-3" data-testid="activation-languages">
      <UnsavedGuard scope="settings" dirty={text !== '' || reason !== ''} label={t('activation.lang_title')} />
      <div><h3 className="font-semibold">{t('activation.lang_title')}</h3>
      <p className="text-sm text-mute">{t('activation.lang_note')}</p></div>
      <label className="block text-sm">{t('activation.lang_file')}
        <input className="input mt-1 w-full" type="file" accept=".json,application/json" data-testid="lang-file"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void f.text().then(setText); }} /></label>
      <label className="block text-sm">{t('activation.lang_json')}
        <textarea className="input mt-1 w-full font-mono" dir="ltr" rows={5} data-testid="lang-json" value={text}
          onChange={(e) => setText(e.target.value)} /></label>
      <label className="block text-sm">{t('activation.reason')}
        <input className="input mt-1 w-full" data-testid="lang-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      {result && <p className="text-sm" data-testid="lang-result">{result}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" data-testid="lang-test" disabled={!text || test.isPending}
          onClick={() => { const p = pack(); if (p) test.mutate({ pack: p }, { onSuccess: (r) => setResult(r.detail), onError: err }); }}>
          {t('activation.test')}</button>
        <button type="button" className="btn btn-accent" data-testid="lang-save"
          disabled={!text || save.isPending || reason.trim().length < 3}
          onClick={() => { const p = pack(); if (p) save.mutate({ pack: p, enabled: false, reason },
            { onSuccess: (r) => { setText(''); setReason('');
              toast(t(r.completeness.complete ? 'activation.saved' : 'activation.lang_saved_draft')); }, onError: err }); }}>
          {t('activation.lang_add')}</button>
      </div>
      {(q.data?.items ?? []).map((lang) => (
        <div key={lang.code} className="flex flex-wrap items-center gap-2 rounded-md bg-card2 p-2 text-sm" data-testid={`lang-${lang.code}`}>
          <span className="font-semibold">{lang.name}</span>
          <span className="font-mono text-xs">{lang.code} · {lang.dir} · {lang.keys}</span>
          <span className="chip bg-card2 text-mute">{t(lang.enabled ? 'activation.on' : 'activation.off')}</span>
          <span className="chip bg-card2 text-mute" data-testid={`lang-completeness-${lang.code}`}>
            {t(lang.completeness.complete ? 'activation.lang_complete' : 'activation.lang_draft')}
            {' · '}{t('activation.lang_completeness', { percent: lang.completeness.percent,
              missing: lang.completeness.missing_count, errors: lang.completeness.error_count,
              extra: lang.completeness.extra_count })}
            {lang.completeness.stale ? ` · ${t('activation.lang_stale')}` : ''}
          </span>
          <button type="button" className="btn px-2 py-1 text-xs" data-testid={`lang-apply-${lang.code}`}
            disabled={!lang.enabled || !lang.completeness.complete}
            onClick={() => void apply(lang.code, lang.dir)}>{t('activation.lang_apply')}</button>
          <button type="button" className="btn px-2 py-1 text-xs" data-testid={`lang-toggle-${lang.code}`}
            disabled={toggle.isPending || reason.trim().length < 3}
            onClick={() => toggle.mutate({ code: lang.code, enabled: !lang.enabled, reason }, { onError: err, onSuccess: () => { if (lang.enabled) returned(lang.code); } })}>
            {t(lang.enabled ? 'activation.turn_off' : 'activation.turn_on')}</button>
          <button type="button" className="btn px-2 py-1 text-xs" data-testid={`lang-wipe-${lang.code}`}
            disabled={wipe.isPending || reason.trim().length < 3}
            onClick={() => wipe.mutate({ code: lang.code, reason }, { onError: err, onSuccess: () => returned(lang.code) })}>{t('activation.wipe')}</button>
        </div>
      ))}
    </div>
  );
}
