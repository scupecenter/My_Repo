import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAiCalls, useAiState, useSetAiConfig, useSetAiKey } from '@/api/ai';
import type { AiConfig } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

const FEATURES = ['draft_text', 'summarize', 'nl_search', 'data_quality', 'doc_reading'] as const;
const clean = (c: AiConfig): AiConfig => ({ ...c, endpoint_url: c.endpoint_url.trim(), model: c.model.trim(), redact: c.redact.map((r) => r.trim()).filter(Boolean) });

/**
 * Settings > AI (migration 1661, contract 0.15.1661): the one place that connects the workspace to a model: off by default; a local server or an external
 * provider; the provider key write-only; per-feature switches; daily limits; the per-use audit. A System Admin or an all-regions delegate of `ai` edit saves
 * with a reason and a step-up (audited). Switching `enabled` off is the instant kill switch.
 */
export function AiSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useAiState(), set = useSetAiConfig(), setKey = useSetAiKey();
  const calls = useAiCalls(!!q.data?.can_edit);
  const [draft, setDraft] = useState<AiConfig | null>(null);
  const [key, setKeyText] = useState('');
  const [open, setOpen] = useState(false);
  const [killOpen, setKillOpen] = useState(false);
  const [keyOpen, setKeyOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="aiset-loading" />;
  const cur = q.data;
  if (!cur.can_edit) return <p className="card p-4 text-mute" data-testid="aiset-blocked">{t('aiset.blocked')}</p>;
  const full = cur as AiConfig & typeof cur;
  const cfg = draft ?? clean({ enabled: full.enabled, mode: full.mode, endpoint_url: full.endpoint_url, model: full.model, features: { ...full.features }, per_user_daily: full.per_user_daily, global_daily: full.global_daily, keep_text: full.keep_text, redact: [...full.redact] });
  const dirty = draft !== null && JSON.stringify(clean(cfg)) !== JSON.stringify(clean({ enabled: full.enabled, mode: full.mode, endpoint_url: full.endpoint_url, model: full.model, features: { ...full.features }, per_user_daily: full.per_user_daily, global_daily: full.global_daily, keep_text: full.keep_text, redact: [...full.redact] }));
  const ok = (!cfg.endpoint_url || /^https?:\/\/\S+$/.test(cfg.endpoint_url)) && (cfg.mode === 'local' || cfg.endpoint_url.startsWith('https://'))
    && cfg.per_user_daily >= 1 && cfg.per_user_daily <= 1000 && cfg.global_daily >= 1 && cfg.global_daily <= 100000 && cfg.model.trim().length <= 120;
  const setC = (p: Partial<AiConfig>) => setDraft({ ...cfg, ...p });
  const save = (reason: string) => set.mutate({ version: cur.version, config: clean(cfg), reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); setKeyText(''); } });
  const saveKey = (reason: string) => setKey.mutate({ key, reason }, { onSuccess: () => { toast(t('settings.audited')); setKeyOpen(false); setKeyText(''); } });
  const kill = (reason: string) => set.mutate({ version: cur.version, config: clean({ ...cfg, enabled: false }), reason }, { onSuccess: () => { toast(t('settings.audited')); setKillOpen(false); setDraft(null); } });
  return (
    <section className="card space-y-4 p-4" data-testid="page-ai-settings">
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, config: clean(cfg), reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      <div>
        <h2 className="font-bold">{t('aiset.title')}</h2>
        <p className="text-sm text-mute">{t('aiset.note')}</p>
      </div>
      <label className="flex items-center gap-2 font-medium" title={t('aiset.enabled_tip')}>
        <input type="checkbox" data-testid="aiset-enabled" checked={cfg.enabled} onChange={(e) => setC({ enabled: e.target.checked })} />{t('aiset.enabled')}
      </label>
      {cfg.enabled && <button type="button" className="btn btn-danger" data-testid="aiset-kill" onClick={() => setKillOpen(true)}>{t('aiset.kill')}</button>}
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="space-y-1 text-sm"><span>{t('aiset.mode')}</span>
          <select className="input" data-testid="aiset-mode" value={cfg.mode} onChange={(e) => setC({ mode: e.target.value as AiConfig['mode'] })}>
            <option value="local">{t('aiset.mode_local')}</option>
            <option value="external">{t('aiset.mode_external')}</option>
          </select>
        </label>
        <label className="space-y-1 text-sm"><span>{t('aiset.model')}</span>
          <input className="input" dir="ltr" maxLength={120} data-testid="aiset-model" value={cfg.model} onChange={(e) => setC({ model: e.target.value })} />
        </label>
      </div>
      <label className="block space-y-1 text-sm"><span>{t('aiset.endpoint')}</span>
        <input className="input" dir="ltr" maxLength={200} placeholder={cfg.mode === 'local' ? 'http://gpu-box:11434/v1' : 'https://api.example.com/v1'} data-testid="aiset-endpoint" value={cfg.endpoint_url} onChange={(e) => setC({ endpoint_url: e.target.value })} />
      </label>
      <div className="space-y-1 text-sm">
        <span className="font-medium">{t('aiset.features')}</span>
        <div className="flex flex-wrap gap-4">
          {FEATURES.map((f) => (
            <label key={f} className="flex items-center gap-2" title={t(`aiset.f_${f}_tip`)}>
              <input type="checkbox" data-testid={`aiset-f-${f}`} checked={cfg.features[f]} onChange={(e) => setC({ features: { ...cfg.features, [f]: e.target.checked } })} />{t(`aiset.f_${f}`)}
            </label>
          ))}
        </div>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="space-y-1 text-sm"><span>{t('aiset.per_user_daily')}</span>
          <input className="input" dir="ltr" type="number" min={1} max={1000} data-testid="aiset-per-user" value={cfg.per_user_daily} onChange={(e) => setC({ per_user_daily: Number(e.target.value) })} />
        </label>
        <label className="space-y-1 text-sm"><span>{t('aiset.global_daily')}</span>
          <input className="input" dir="ltr" type="number" min={1} max={100000} data-testid="aiset-global" value={cfg.global_daily} onChange={(e) => setC({ global_daily: Number(e.target.value) })} />
        </label>
      </div>
      <label className="flex items-center gap-2 text-sm" title={t('aiset.keep_text_tip')}>
        <input type="checkbox" data-testid="aiset-keep-text" checked={cfg.keep_text} onChange={(e) => setC({ keep_text: e.target.checked })} />{t('aiset.keep_text')}
      </label>
      <label className="block space-y-1 text-sm"><span>{t('aiset.redact')}</span>
        <textarea className="input" rows={2} data-testid="aiset-redact" value={cfg.redact.join('\n')} onChange={(e) => setC({ redact: e.target.value.split('\n') })} />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn" data-testid="aiset-key-open" onClick={() => setKeyOpen(true)}>{cur.has_key ? t('aiset.key_replace') : t('aiset.key_set')}</button>
        {cur.has_key && <span className="text-sm text-mute" data-testid="aiset-key-state">{t('aiset.key_saved')}</span>}
        <button type="button" className="btn btn-accent ms-auto" data-testid="aiset-save" disabled={!dirty || !ok} onClick={() => setOpen(true)}>{t('common.save')}</button>
      </div>
      <p className="text-sm text-mute" data-testid="aiset-usage">{t('aiset.usage', { today: cur.usage?.today ?? 0, limit: cfg.global_daily })}</p>
      <FormDialog open={open} onClose={() => setOpen(false)} title={t('aiset.save_title')} testid="aiset-dialog" onSubmit={save} busy={set.isPending} error={set.isError ? errText(set.error, t) : null} disabled={!ok} submitLabel={t('common.save')} />
      <FormDialog open={killOpen} onClose={() => setKillOpen(false)} title={t('aiset.kill_title')} testid="aiset-kill-dialog" onSubmit={kill} busy={set.isPending} error={set.isError ? errText(set.error, t) : null} submitLabel={t('aiset.kill')} />
      <FormDialog open={keyOpen} onClose={() => { setKeyOpen(false); setKeyText(''); }} title={t('aiset.key_title')} testid="aiset-key-dialog" onSubmit={saveKey} busy={setKey.isPending} error={setKey.isError ? errText(setKey.error, t) : null} disabled={key.trim().length < 8} submitLabel={t('common.save')}>
        <input className="input" dir="ltr" type="password" autoComplete="off" maxLength={500} placeholder={t('aiset.key_ph')} aria-label={t('aiset.key_ph')} data-testid="aiset-key-input" value={key} onChange={(e) => setKeyText(e.target.value)} />
        <p className="text-sm text-mute">{t('aiset.key_note')}</p>
      </FormDialog>
      {calls.data && (
        <div>
          <h3 className="font-medium">{t('aiset.calls_title')}</h3>
          <table className="w-full text-sm" data-testid="aiset-calls">
            <thead><tr><th>{t('aiset.c_when')}</th><th>{t('aiset.c_user')}</th><th>{t('aiset.c_feature')}</th><th>{t('aiset.c_status')}</th><th>{t('aiset.c_bytes')}</th></tr></thead>
            <tbody>
              {calls.data.items.map((c) => (
                <tr key={c.id}><td>{fmtDateTime(c.created_at)}</td><td>{c.user?.display_name ?? ''}</td><td>{t(`aiset.f_${c.feature}`, { defaultValue: c.feature })}</td><td>{c.status}{c.error_code ? ` (${c.error_code})` : ''}</td><td dir="ltr">{c.request_bytes}/{c.response_bytes}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
