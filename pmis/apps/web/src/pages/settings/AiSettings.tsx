import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAiCalls, useAiPlatform, useSetAiPlatform, useAiPlatformSimulate, useAiState, useSetAiConfig, useSetAiKey, useSetAiSemantic } from '@/api/ai';
import type { AiConfig, AiProviderKind, AiSemanticSettings, AiSemanticState } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { AiWriteSettings } from './AiWriteSettings';

const FEATURES = ['draft_text', 'summarize', 'nl_search', 'data_quality', 'doc_reading', 'ask', 'ask_memory', 'semantic_index'] as const;
const trimCfg = (c: AiConfig): AiConfig => ({
  ...c,
  providers: {
    local: { ...c.providers.local, endpoint_url: c.providers.local.endpoint_url.trim(), models: c.providers.local.models.map((m) => m.trim()).filter(Boolean) },
    external: { ...c.providers.external, endpoint_url: c.providers.external.endpoint_url.trim(), models: c.providers.external.models.map((m) => m.trim()).filter(Boolean) },
  },
  redact: c.redact.map((r) => r.trim()).filter(Boolean),
});
const pick = (s: AiConfig): AiConfig => trimCfg({ access: s.access, provider: s.provider, providers: { local: { ...s.providers.local, models: [...s.providers.local.models] }, external: { ...s.providers.external, models: [...s.providers.external.models] } }, external_allowed: s.external_allowed, fallback: s.fallback, features: { ...s.features }, per_user_daily: s.per_user_daily, global_daily: s.global_daily, keep_text: s.keep_text, redact: [...s.redact], retention_days: s.retention_days, memory: { session_ttl_hours: 24, max_turns: 50, max_sessions: 20, context_turns: 10, context_chars: 6000, emergency_stop: false, context_max_selection: 100, clarification_enabled: true, proposals_enabled: true, ...(s.memory ?? {}) } });

/**
 * Settings > AI (migration 1661, contract 0.15.1661): the one place that connects the workspace to a model. The admin
 * chooses the mode: off (no read, no write; the default), read only, or read and write (write needs read). A local model
 * on the internal server (any provider-compatible server) or an external provider, each with its own endpoint,
 * model list and timeout; nothing leaves the network while external_allowed is off. Provider keys write-only;
 * per-feature switches; daily limits; the per-use audit. A System Admin or an all-regions delegate of `ai` edit saves
 * with a reason and a step-up (audited). Switching the mode back to off is the instant kill switch.
 */

type PlatObj = Record<string, unknown>;
const asPlatObj = (v: unknown): PlatObj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as PlatObj) : {});
const platAt = (o: PlatObj, path: string[]): unknown => path.reduce<unknown>((acc, k) => asPlatObj(acc)[k], o);

export function AiSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useAiState(), set = useSetAiConfig(), setKey = useSetAiKey();
  const calls = useAiCalls(!!q.data?.can_edit);
  const platformQ = useAiPlatform(!!q.data?.can_edit), setPlatform = useSetAiPlatform(), simulatePlatform = useAiPlatformSimulate();
  const [platformText, setPlatformText] = useState<string | null>(null);
  const [platformDraft, setPlatformDraft] = useState<PlatObj | null>(null);
  const [platformOpen, setPlatformOpen] = useState(false);
  const [draft, setDraft] = useState<AiConfig | null>(null);
  const [keyProvider, setKeyProvider] = useState<AiProviderKind>('external');
  const [key, setKeyText] = useState('');
  const [open, setOpen] = useState(false);
  const [killOpen, setKillOpen] = useState(false);
  const [keyOpen, setKeyOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="aiset-loading" />;
  const cur = q.data;
  if (!cur.can_edit) return <p className="card p-4 text-mute" data-testid="aiset-blocked">{t('aiset.blocked')}</p>;
  const full = cur as AiConfig & typeof cur;
  const cfg = draft ?? pick(full);
  const dirty = draft !== null && JSON.stringify(trimCfg(cfg)) !== JSON.stringify(pick(full));
  const okProvider = (kind: AiProviderKind) => {
    const p = cfg.providers[kind];
    return (!p.endpoint_url || /^https?:\/\/\S+$/.test(p.endpoint_url)) && (kind === 'local' || !p.endpoint_url || p.endpoint_url.startsWith('https://'))
      && p.models.length <= 20 && p.models.every((m) => m.length >= 1 && m.length <= 120)
      && (!p.default_model || p.models.includes(p.default_model))
      && p.timeout_ms >= 3000 && p.timeout_ms <= 120000;
  };
  const ok = okProvider('local') && okProvider('external') && cfg.per_user_daily >= 1 && cfg.per_user_daily <= 1000 && cfg.global_daily >= 1 && cfg.global_daily <= 100000 && cfg.retention_days >= 7 && cfg.retention_days <= 3650;
  const setC = (p: Partial<AiConfig>) => setDraft({ ...cfg, ...p });
  const setP = (kind: AiProviderKind, p: Partial<AiConfig['providers']['local']>) => setDraft({ ...cfg, providers: { ...cfg.providers, [kind]: { ...cfg.providers[kind], ...p } } });
  const plat: PlatObj = platformDraft ?? asPlatObj(platformQ.data?.platform);
  const setPlat = (path: string[], value: unknown) => {
    const next = JSON.parse(JSON.stringify(plat)) as PlatObj;
    let cur: PlatObj = next;
    for (const k of path.slice(0, -1)) { cur[k] = { ...asPlatObj(cur[k]) }; cur = cur[k] as PlatObj; }
    cur[path[path.length - 1]!] = value;
    setPlatformDraft(next); setPlatformText(null);
  };
  const platCheck = (labelKey: string, path: string[], testid: string) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" data-testid={testid} checked={platAt(plat, path) === true}
        onChange={(e) => setPlat(path, e.target.checked)} />{t(labelKey)}
    </label>
  );
  const platNum = (labelKey: string, path: string[], testid: string, step = '1') => (
    <label className="space-y-1 text-sm"><span>{t(labelKey)}</span>
      <input className="input" dir="ltr" type="number" min={0} step={step} data-testid={testid}
        value={typeof platAt(plat, path) === 'number' ? (platAt(plat, path) as number) : 0}
        onChange={(e) => setPlat(path, Number(e.target.value))} />
    </label>
  );
  const platCost = asPlatObj(asPlatObj(platformQ.data?.status).cost);
  const save = (reason: string) => set.mutate({ version: cur.version, config: trimCfg(cfg), reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); setKeyText(''); } });
  const saveKey = (reason: string) => setKey.mutate({ provider: keyProvider, key, reason }, { onSuccess: () => { toast(t('settings.audited')); setKeyOpen(false); setKeyText(''); } });
  const kill = (reason: string) => set.mutate({ version: cur.version, config: trimCfg({ ...cfg, access: 'off' }), reason }, { onSuccess: () => { toast(t('settings.audited')); setKillOpen(false); setDraft(null); } });
  const providerBlock = (kind: AiProviderKind) => {
    const p = cfg.providers[kind];
    return (
      <fieldset className="space-y-2 rounded border border-line p-3" data-testid={`aiset-prov-${kind}`}>
        <legend className="px-1 text-sm font-medium">{t(`aiset.prov_${kind}`)}</legend>
        <label className="block space-y-1 text-sm"><span>{t('aiset.endpoint')}</span>
          <input className="input" dir="ltr" maxLength={200} placeholder={kind === 'local' ? 'http://gpu-box:11434/v1' : 'https://api.example.com/v1'} data-testid={`aiset-endpoint-${kind}`} value={p.endpoint_url} onChange={(e) => setP(kind, { endpoint_url: e.target.value })} />
        </label>
        <label className="block space-y-1 text-sm"><span>{t('aiset.models')}</span>
          <textarea className="input" dir="ltr" rows={2} data-testid={`aiset-models-${kind}`} value={p.models.join('\n')} onChange={(e) => setP(kind, { models: e.target.value.split('\n').map((m) => m.trim()).filter(Boolean), default_model: p.default_model })} />
        </label>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="space-y-1 text-sm"><span>{t('aiset.default_model')}</span>
            <input className="input" dir="ltr" maxLength={120} list={`aiset-models-list-${kind}`} data-testid={`aiset-defmodel-${kind}`} value={p.default_model} onChange={(e) => setP(kind, { default_model: e.target.value })} />
            <datalist id={`aiset-models-list-${kind}`}>{p.models.map((m) => <option key={m} value={m} />)}</datalist>
          </label>
          <label className="space-y-1 text-sm"><span>{t('aiset.timeout')}</span>
            <input className="input" dir="ltr" type="number" min={3000} max={120000} step={1000} data-testid={`aiset-timeout-${kind}`} value={p.timeout_ms} onChange={(e) => setP(kind, { timeout_ms: Number(e.target.value) })} />
          </label>
        </div>
        <label className="block space-y-1 text-sm" title={t('aiset.embeddings_model_tip')}><span>{t('aiset.embeddings_model')}</span>
          <input className="input" dir="ltr" maxLength={120} data-testid={`aiset-embeddings-${kind}`} value={p.embeddings_model} onChange={(e) => setP(kind, { embeddings_model: e.target.value })} />
        </label>
        <div className="flex items-center gap-2 text-sm text-mute">
          <button type="button" className="btn" data-testid={`aiset-key-open-${kind}`} onClick={() => { setKeyProvider(kind); setKeyOpen(true); }}>{cur.has_key?.[kind] ? t('aiset.key_replace') : t('aiset.key_set')}</button>
          {cur.has_key?.[kind] && <span data-testid={`aiset-key-state-${kind}`}>{t('aiset.key_saved')}</span>}
        </div>
      </fieldset>
    );
  };
  return (
    <section className="card space-y-4 p-4" data-testid="page-ai-settings">
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, config: trimCfg(cfg), reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      <div>
        <h2 className="font-bold">{t('aiset.title')}</h2>
        <p className="text-sm text-mute">{t('aiset.note')}</p>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="space-y-1 text-sm font-medium" title={t('aiset.access_tip')}><span>{t('aiset.access')}</span>
          <select className="input" data-testid="aiset-access" value={cfg.access} onChange={(e) => setC({ access: e.target.value as AiConfig['access'] })}>
            <option value="off">{t('aiset.access_off')}</option>
            <option value="read">{t('aiset.access_read')}</option>
            <option value="read_write">{t('aiset.access_read_write')}</option>
          </select>
        </label>
        <label className="space-y-1 text-sm"><span>{t('aiset.provider')}</span>
          <select className="input" data-testid="aiset-provider" value={cfg.provider} onChange={(e) => setC({ provider: e.target.value as AiProviderKind })}>
            <option value="local">{t('aiset.prov_local')}</option>
            <option value="external">{t('aiset.prov_external')}</option>
          </select>
        </label>
      </div>
      {cfg.access !== 'off' && <button type="button" className="btn btn-danger" data-testid="aiset-kill" onClick={() => setKillOpen(true)}>{t('aiset.kill')}</button>}
      {providerBlock('local')}
      {providerBlock('external')}
      <label className="flex items-center gap-2 text-sm" title={t('aiset.external_allowed_tip')}>
        <input type="checkbox" data-testid="aiset-external-allowed" checked={cfg.external_allowed} onChange={(e) => setC({ external_allowed: e.target.checked })} />{t('aiset.external_allowed')}
      </label>
      <label className="flex items-center gap-2 text-sm" title={t('aiset.fallback_tip')}>
        <input type="checkbox" data-testid="aiset-fallback" checked={cfg.fallback} onChange={(e) => setC({ fallback: e.target.checked })} />{t('aiset.fallback')}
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
      <label className="block space-y-1 text-sm" title={t('aiset.retention_tip')}><span>{t('aiset.retention')}</span>
        <input className="input w-40" dir="ltr" type="number" min={7} max={3650} data-testid="aiset-retention" value={cfg.retention_days} onChange={(e) => setC({ retention_days: Number(e.target.value) })} />
      </label>
      <fieldset className="space-y-2 rounded border border-line p-3" data-testid="aiset-memory">
        <legend className="px-1 text-sm font-medium">{t('aiset.memory')}</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {(['session_ttl_hours', 'max_turns', 'max_sessions', 'context_turns', 'context_chars', 'context_max_selection'] as const).map((k) => (
            <label key={k} className="space-y-1 text-sm"><span>{t(`aiset.memory_${k}`)}</span>
              <input className="input" dir="ltr" type="number" data-testid={`aiset-memory-${k}`} value={cfg.memory?.[k] ?? 0} onChange={(e) => setC({ memory: { session_ttl_hours: 24, max_turns: 50, max_sessions: 20, context_turns: 10, context_chars: 6000, emergency_stop: false, ...(cfg.memory ?? {}), [k]: Number(e.target.value) } })} />
            </label>
          ))}
        </div>
        {(['clarification_enabled', 'proposals_enabled'] as const).map((k) => (
          <label key={k} className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid={`aiset-memory-${k}`} checked={cfg.memory?.[k] !== false} onChange={(e) => setC({ memory: { session_ttl_hours: 24, max_turns: 50, max_sessions: 20, context_turns: 10, context_chars: 6000, emergency_stop: false, context_max_selection: 100, clarification_enabled: true, proposals_enabled: true, ...(cfg.memory ?? {}), [k]: e.target.checked } })} />{t(`aiset.memory_${k}`)}
          </label>
        ))}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid="aiset-memory-emergency-stop" checked={!!cfg.memory?.emergency_stop} onChange={(e) => setC({ memory: { session_ttl_hours: 24, max_turns: 50, max_sessions: 20, context_turns: 10, context_chars: 6000, ...(cfg.memory ?? {}), emergency_stop: e.target.checked } })} />{t('aiset.memory_emergency_stop')}
        </label>
      </fieldset>
      <label className="flex items-center gap-2 text-sm" title={t('aiset.keep_text_tip')}>
        <input type="checkbox" data-testid="aiset-keep-text" checked={cfg.keep_text} onChange={(e) => setC({ keep_text: e.target.checked })} />{t('aiset.keep_text')}
      </label>
      <label className="block space-y-1 text-sm"><span>{t('aiset.redact')}</span>
        <textarea className="input" rows={2} data-testid="aiset-redact" value={cfg.redact.join('\n')} onChange={(e) => setC({ redact: e.target.value.split('\n') })} />
      </label>
      <AiSemanticSection state={cur.semantic ?? null} enabled={cfg.features.semantic_index} />
      <fieldset className="space-y-2 rounded border p-3" data-testid="aiset-platform">
        <legend className="px-1 text-sm font-medium">{t('aiset.platform_title')}</legend>
        <p className="text-xs text-mute">{t('aiset.platform_note')}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {platCheck('aiset.platform_enabled', ['enabled'], 'aiset-platform-enabled')}
          {platCheck('aiset.platform_hierarchy', ['hierarchy', 'enabled'], 'aiset-platform-hierarchy')}
          {platCheck('aiset.platform_kill', ['kill_switch', 'enabled'], 'aiset-platform-kill')}
          {platCheck('aiset.platform_kill_global', ['kill_switch', 'global'], 'aiset-platform-kill-global')}
          {platCheck('aiset.platform_classification', ['classification', 'enabled'], 'aiset-platform-classification')}
          {platCheck('aiset.platform_no_training', ['classification', 'no_training'], 'aiset-platform-no-training')}
          {platCheck('aiset.platform_citations', ['citations', 'enabled'], 'aiset-platform-citations')}
          {platCheck('aiset.platform_cite_every_number', ['citations', 'require_every_number'], 'aiset-platform-cite-every')}
          {platCheck('aiset.platform_orchestrator', ['orchestrator', 'enabled'], 'aiset-platform-orchestrator')}
          {platCheck('aiset.platform_tools', ['tools', 'enabled'], 'aiset-platform-tools')}
          {platCheck('aiset.platform_semantic', ['semantic', 'enabled'], 'aiset-platform-semantic')}
          {platCheck('aiset.platform_security', ['security', 'enabled'], 'aiset-platform-security')}
        </div>
        <label className="block space-y-1 text-sm"><span>{t('aiset.platform_kill_reason')}</span>
          <input className="input" maxLength={500} data-testid="aiset-platform-kill-reason"
            value={typeof platAt(plat, ['kill_switch', 'reason']) === 'string' ? (platAt(plat, ['kill_switch', 'reason']) as string) : ''}
            onChange={(e) => setPlat(['kill_switch', 'reason'], e.target.value)} />
        </label>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="space-y-1 text-sm"><span>{t('aiset.platform_class_default')}</span>
            <select className="input" data-testid="aiset-platform-class-default"
              value={typeof platAt(plat, ['classification', 'default']) === 'string' ? (platAt(plat, ['classification', 'default']) as string) : 'internal'}
              onChange={(e) => setPlat(['classification', 'default'], e.target.value)}>
              {['public', 'internal', 'sensitive', 'restricted'].map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label className="space-y-1 text-sm"><span>{t('aiset.platform_class_max_external')}</span>
            <select className="input" data-testid="aiset-platform-class-max-external"
              value={typeof platAt(plat, ['classification', 'max_external']) === 'string' ? (platAt(plat, ['classification', 'max_external']) as string) : 'internal'}
              onChange={(e) => setPlat(['classification', 'max_external'], e.target.value)}>
              {['public', 'internal', 'sensitive'].map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          {platNum('aiset.platform_max_steps', ['orchestrator', 'max_steps'], 'aiset-platform-max-steps')}
          {platNum('aiset.platform_max_records', ['limits', 'max_records'], 'aiset-platform-max-records')}
          {platNum('aiset.platform_max_cost_day', ['limits', 'max_cost_per_day'], 'aiset-platform-max-cost-day', '0.01')}
          {platNum('aiset.platform_cost_per_1k', ['limits', 'estimated_cost_per_1k_tokens'], 'aiset-platform-cost-per-1k', '0.0001')}
          {platNum('aiset.platform_alert_pct', ['limits', 'alert_at_pct'], 'aiset-platform-alert-pct')}
        </div>
        <p className="text-sm text-mute" data-testid="aiset-platform-cost">
          {t('aiset.platform_cost_today', { spent: String(platCost.spent_today ?? 0), limit: String(platCost.limit ?? 0), state: String(platCost.state ?? 'unlimited') })}
        </p>
        <textarea className="input" dir="ltr" rows={6} data-testid="aiset-platform-json" aria-label={t('aiset.platform_advanced_json')}
          value={platformText ?? JSON.stringify(plat, null, 1)}
          onChange={(e) => setPlatformText(e.target.value)} />
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn" data-testid="aiset-platform-save" disabled={platformText === null && platformDraft === null}
            onClick={() => setPlatformOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="aiset-platform-simulate" disabled={simulatePlatform.isPending}
            onClick={() => simulatePlatform.mutate({ capability: 'ask' })}>{t('aiset.platform_simulate')}</button>
        </div>
        {simulatePlatform.isError && <p className="text-sm text-mute">{errText(simulatePlatform.error, t)}</p>}
        {simulatePlatform.data && (
          <pre className="overflow-auto text-xs" dir="ltr" data-testid="aiset-platform-simulate-result">
            {JSON.stringify(simulatePlatform.data, null, 1)}
          </pre>
        )}
      </fieldset>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-accent ms-auto" data-testid="aiset-save" disabled={!dirty || !ok} onClick={() => setOpen(true)}>{t('common.save')}</button>
      </div>
      <p className="text-sm text-mute" data-testid="aiset-usage">{t('aiset.usage', { today: cur.usage?.today ?? 0, limit: cfg.global_daily })}</p>
      <FormDialog open={platformOpen} onClose={() => setPlatformOpen(false)} title={t('aiset.platform_title')} testid="aiset-platform-dialog"
        onSubmit={(reason: string) => { try { setPlatform.mutate({ platform: platformText !== null ? JSON.parse(platformText) as Record<string, unknown> : plat, reason, version: platformQ.data?.version }, { onSuccess: () => { toast(t('settings.audited')); setPlatformOpen(false); setPlatformText(null); setPlatformDraft(null); } }); } catch { /* invalid JSON is not saved */ } }}
        busy={setPlatform.isPending} error={setPlatform.isError ? errText(setPlatform.error, t) : null} submitLabel={t('common.save')} />
      <FormDialog open={open} onClose={() => setOpen(false)} title={t('aiset.save_title')} testid="aiset-dialog" onSubmit={save} busy={set.isPending} error={set.isError ? errText(set.error, t) : null} disabled={!ok} submitLabel={t('common.save')} />
      <FormDialog open={killOpen} onClose={() => setKillOpen(false)} title={t('aiset.kill_title')} testid="aiset-kill-dialog" onSubmit={kill} busy={set.isPending} error={set.isError ? errText(set.error, t) : null} submitLabel={t('aiset.kill')} />
      <FormDialog open={keyOpen} onClose={() => { setKeyOpen(false); setKeyText(''); }} title={t('aiset.key_title')} testid="aiset-key-dialog" onSubmit={saveKey} busy={setKey.isPending} error={setKey.isError ? errText(setKey.error, t) : null} disabled={key.trim().length < 8} submitLabel={t('common.save')}>
        <p className="text-sm font-medium">{t(`aiset.prov_${keyProvider}`)}</p>
        <input className="input" dir="ltr" type="password" autoComplete="off" maxLength={500} placeholder={t('aiset.key_ph')} aria-label={t('aiset.key_ph')} data-testid="aiset-key-input" value={key} onChange={(e) => setKeyText(e.target.value)} />
        <p className="text-sm text-mute">{t('aiset.key_note')}</p>
      </FormDialog>
      <AiWriteSettings />
      {calls.data && (
        <div>
          <h3 className="font-medium">{t('aiset.calls_title')}</h3>
          <table className="w-full text-sm" data-testid="aiset-calls">
            <thead><tr><th>{t('aiset.c_when')}</th><th>{t('aiset.c_user')}</th><th>{t('aiset.c_feature')}</th><th>{t('aiset.c_provider')}</th><th>{t('aiset.c_status')}</th><th>{t('aiset.c_bytes')}</th></tr></thead>
            <tbody>
              {calls.data.items.map((c) => (
                <tr key={c.id}><td>{fmtDateTime(c.created_at, i18n.language)}</td><td>{c.user?.display_name ?? ''}</td><td>{t(`aiset.f_${c.feature}`, { defaultValue: c.feature })}</td><td>{t(`aiset.prov_${c.provider}`, { defaultValue: c.provider })}</td><td>{c.status}{c.error_code ? ` (${c.error_code})` : ''}</td><td dir="ltr">{c.request_bytes}/{c.response_bytes}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const SEM_SOURCES = ['documents', 'messages', 'mail', 'calendar', 'dashboards'] as const;

/**
 * 0.15.9735 (migration 9735): the semantic index block of Settings > AI - the five per-source doors (each off on its
 * own), the chunking knobs and the per-source ingestion state. Shown only while the semantic_index feature switch is
 * on; saved through its own door with a reason and a step-up, like the AI configuration. A dim change answers
 * reindex_required and the block says the next ticks rebuild the index.
 */
function AiSemanticSection({ state, enabled }: { state: AiSemanticState | null; enabled: boolean }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const setSem = useSetAiSemantic();
  const [draft, setDraft] = useState<AiSemanticSettings | null>(null);
  const [open, setOpen] = useState(false);
  if (!enabled || !state) return null;
  const cur = state.settings;
  const sem = draft ?? cur;
  const dirty = draft !== null && JSON.stringify(sem) !== JSON.stringify(cur);
  const ok = sem.embedding_dim >= 384 && sem.embedding_dim <= 3072 && sem.chunk_chars >= 500 && sem.chunk_chars <= 4000 && sem.chunk_overlap >= 0 && sem.chunk_overlap <= 400 && sem.chunk_overlap < sem.chunk_chars && sem.max_candidates >= 1 && sem.max_candidates <= 100 && (sem.min_score ?? 0) >= 0 && (sem.min_score ?? 0) <= 1;
  const save = (reason: string) => setSem.mutate({ version: state.version, settings: sem, reason }, {
    onSuccess: (r) => { toast(t('settings.audited')); setOpen(false); setDraft(null); if (r.reindex_required) toast(t('aiset.sem_reindex')); },
  });
  return (
    <fieldset className="space-y-2 rounded border border-line p-3" data-testid="aiset-semantic">
      <legend className="px-1 text-sm font-medium">{t('aiset.sem_title')}</legend>
      <div className="flex flex-wrap gap-4 text-sm">
        {SEM_SOURCES.map((s) => (
          <label key={s} className="flex items-center gap-2" title={t(`aiset.sem_src_${s}_tip`)}>
            <input type="checkbox" data-testid={`aiset-sem-src-${s}`} checked={sem.sources[s]} onChange={(e) => setDraft({ ...sem, sources: { ...sem.sources, [s]: e.target.checked } })} />{t(`aiset.sem_src_${s}`)}
          </label>
        ))}
      </div>
      <div className="grid gap-2 sm:grid-cols-4">
        <label className="space-y-1 text-sm" title={t('aiset.sem_dim_tip')}><span>{t('aiset.sem_dim')}</span>
          <input className="input" dir="ltr" type="number" min={384} max={3072} data-testid="aiset-sem-dim" value={sem.embedding_dim} onChange={(e) => setDraft({ ...sem, embedding_dim: Number(e.target.value) })} />
        </label>
        <label className="space-y-1 text-sm" title={t('aiset.sem_chars_tip')}><span>{t('aiset.sem_chars')}</span>
          <input className="input" dir="ltr" type="number" min={500} max={4000} data-testid="aiset-sem-chars" value={sem.chunk_chars} onChange={(e) => setDraft({ ...sem, chunk_chars: Number(e.target.value) })} />
        </label>
        <label className="space-y-1 text-sm" title={t('aiset.sem_overlap_tip')}><span>{t('aiset.sem_overlap')}</span>
          <input className="input" dir="ltr" type="number" min={0} max={400} data-testid="aiset-sem-overlap" value={sem.chunk_overlap} onChange={(e) => setDraft({ ...sem, chunk_overlap: Number(e.target.value) })} />
        </label>
        <label className="space-y-1 text-sm" title={t('aiset.sem_candidates_tip')}><span>{t('aiset.sem_candidates')}</span>
          <input className="input" dir="ltr" type="number" min={1} max={100} data-testid="aiset-sem-candidates" value={sem.max_candidates} onChange={(e) => setDraft({ ...sem, max_candidates: Number(e.target.value) })} />
        </label>
        <label className="space-y-1 text-sm"><span>{t('aiset.sem_min_score')}</span>
          <input className="input" dir="ltr" type="number" min={0} max={1} step={0.05} data-testid="aiset-sem-min-score" value={sem.min_score ?? 0} onChange={(e) => setDraft({ ...sem, min_score: Number(e.target.value) })} />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid="aiset-sem-emergency-stop" checked={!!sem.emergency_stop} onChange={(e) => setDraft({ ...sem, emergency_stop: e.target.checked })} />{t('aiset.sem_emergency_stop')}
        </label>
      </div>
      <div className="w-full text-sm" role="table" data-testid="aiset-sem-status">
        <div role="row" className="grid grid-cols-4 gap-2 font-medium"><span role="columnheader">{t('aiset.sem_st_source')}</span><span role="columnheader">{t('aiset.sem_st_indexed')}</span><span role="columnheader">{t('aiset.sem_st_run')}</span><span role="columnheader">{t('aiset.sem_st_status')}</span></div>
        {SEM_SOURCES.map((s) => {
          const st = state.sources[{ documents: 'document', messages: 'message', mail: 'mail', calendar: 'calendar', dashboards: 'dashboard' }[s]];
          return <div key={s} role="row" className="grid grid-cols-4 gap-2" data-testid={`aiset-sem-st-${s}`}><span role="cell">{t(`aiset.sem_src_${s}`)}</span><span role="cell" dir="ltr">{st?.indexed_count ?? 0}</span><span role="cell">{st?.last_run_at ? fmtDateTime(st.last_run_at, i18n.language) : '-'}</span><span role="cell">{st?.last_status ?? 'never'}</span></div>;
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-accent ms-auto" data-testid="aiset-sem-save" disabled={!dirty || !ok} onClick={() => setOpen(true)}>{t('common.save')}</button>
      </div>
      <FormDialog open={open} onClose={() => setOpen(false)} title={t('aiset.sem_save_title')} testid="aiset-sem-dialog" onSubmit={save} busy={setSem.isPending} error={setSem.isError ? errText(setSem.error, t) : null} disabled={!ok} submitLabel={t('common.save')} />
    </fieldset>
  );
}
