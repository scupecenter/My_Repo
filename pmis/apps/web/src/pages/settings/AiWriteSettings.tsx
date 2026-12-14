import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAiWriteState, useSetAiWrite, useSetAiWriteKey, WRITE_SCOPES, type AiWriteConfig, type AiWriteScope } from '@/api/ai';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Settings > AI > Write (migration 2020). Everything is off by default and approval is required for every scope. Admin only
 * (the AI settings right, with a reason and a step-up). A scope writes only while the mode above is read and write, the write
 * switch is on, the scope is on and it holds its own write token. A status move always needs the person's approval.
 * Who may ask the AI to write is the right ai.write in the permission grants (no role holds it by default).
 */
export function AiWriteSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useAiWriteState(), set = useSetAiWrite(), setKey = useSetAiWriteKey();
  const [draft, setDraft] = useState<AiWriteConfig | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [keyScope, setKeyScope] = useState<AiWriteScope | null>(null);
  const [key, setKeyText] = useState('');
  const cur = q.data;
  if (!cur?.can_edit || !cur.write) return null;
  const cfg = draft ?? cur.write;
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(cur.write);
  const setC = (p: Partial<AiWriteConfig>) => setDraft({ ...cfg, ...p });
  const setS = (s: AiWriteScope, p: Partial<AiWriteConfig['scopes'][AiWriteScope]>) => setC({ scopes: { ...cfg.scopes, [s]: { ...cfg.scopes[s], ...p } } });
  const ok = cfg.per_user_daily_writes >= 1 && cfg.per_user_daily_writes <= 500 && cfg.global_daily_writes >= 1 && cfg.global_daily_writes <= 50000 && (cfg.proposal_ttl_hours ?? 24) >= 1 && (cfg.proposal_ttl_hours ?? 24) <= 168;
  return (
    <div className="card space-y-3 p-3" data-testid="aiwset">
      <UnsavedGuard scope="settings" dirty={dirty} label={t('ui.guard_settings')} />
      <h3 className="font-medium">{t('aiwrite.set_title')}</h3>
      <p className="text-sm text-mute">{t('aiwrite.set_note')}</p>
      {cur.access !== 'read_write' && <p className="text-sm" data-testid="aiwset-mode">{t('aiwrite.set_mode')}</p>}
      <label className="flex items-center gap-2"><input type="checkbox" data-testid="aiwset-enabled" checked={cfg.enabled} onChange={(e) => setC({ enabled: e.target.checked })} />{t('aiwrite.set_enabled')}</label>
      <ul className="space-y-2">
        {WRITE_SCOPES.map((s) => (
          <li key={s} className="flex flex-wrap items-center gap-3" data-testid={`aiwset-scope-${s}`}>
            <span className="min-w-40 font-medium">{t(`aiwrite.scope_${s}`)}</span>
            <label className="flex items-center gap-1"><input type="checkbox" data-testid={`aiwset-on-${s}`} checked={cfg.scopes[s].enabled} onChange={(e) => setS(s, { enabled: e.target.checked })} />{t('aiwrite.set_on')}</label>
            <label className="flex items-center gap-1"><input type="checkbox" data-testid={`aiwset-appr-${s}`} checked={s === 'status_moves' || cfg.scopes[s].approval_required} disabled={s === 'status_moves'} onChange={(e) => setS(s, { approval_required: e.target.checked })} />{t('aiwrite.set_appr')}</label>
            <span className="text-sm text-mute" data-testid={`aiwset-key-${s}`}>{cur.has_key?.[s] ? t('aiwrite.set_has_key') : t('aiwrite.set_no_key')}</span>
            <button className="btn" data-testid={`aiwset-keybtn-${s}`} onClick={() => setKeyScope(s)}>{t('aiwrite.set_key')}</button>
          </li>
        ))}
      </ul>
      <label className="flex items-center gap-2"><input type="checkbox" data-testid="aiwset-second" checked={cfg.second_approver === true} onChange={(e) => setC({ second_approver: e.target.checked })} />{t('aiwrite.set_second')}</label>
      <label className="flex items-center gap-2"><input type="checkbox" data-testid="aiwset-require-reason" checked={cfg.require_reason === true} onChange={(e) => setC({ require_reason: e.target.checked })} />{t('aiwrite.set_require_reason')}</label>
      <label>{t('aiwrite.set_proposal_ttl')} <input className="input w-24" type="number" min={1} max={168} data-testid="aiwset-proposal-ttl" value={cfg.proposal_ttl_hours ?? 24} onChange={(e) => setC({ proposal_ttl_hours: Number(e.target.value) })} /></label>
      <div className="flex flex-wrap gap-3">
        <span>{t('aiwrite.set_maker_checker')}</span>
        {WRITE_SCOPES.map((s) => (
          <label key={s} className="flex items-center gap-1"><input type="checkbox" data-testid={`aiwset-maker-${s}`} checked={(cfg.maker_checker_scopes ?? ['status_moves', 'documents']).includes(s)} onChange={(e) => setC({ maker_checker_scopes: e.target.checked ? [...(cfg.maker_checker_scopes ?? ['status_moves', 'documents']), s] : (cfg.maker_checker_scopes ?? ['status_moves', 'documents']).filter((x) => x !== s) })} />{t(`aiwrite.scope_${s}`)}</label>
        ))}
      </div>
      <label className="flex items-center gap-2"><input type="checkbox" data-testid="aiwset-qc" checked={cfg.qc?.enabled === true} onChange={(e) => setC({ qc: { ...cfg.qc, enabled: e.target.checked } })} />{t('aiwrite.set_qc')}</label>
      <label className="flex items-center gap-2"><input type="checkbox" data-testid="aiwset-emergency" checked={cfg.emergency_stop === true} onChange={(e) => setC({ emergency_stop: e.target.checked })} />{t('aiwrite.set_emergency')}</label>
      <p className="text-sm text-mute">{t('aiwrite.set_second_note')}</p>
      <div className="flex flex-wrap gap-4">
        <label>{t('aiwrite.set_user_cap')} <input className="input w-24" type="number" min={1} max={500} data-testid="aiwset-user-cap" value={cfg.per_user_daily_writes} onChange={(e) => setC({ per_user_daily_writes: Number(e.target.value) })} /></label>
        <label>{t('aiwrite.set_global_cap')} <input className="input w-28" type="number" min={1} max={50000} data-testid="aiwset-global-cap" value={cfg.global_daily_writes} onChange={(e) => setC({ global_daily_writes: Number(e.target.value) })} /></label>
      </div>
      <button className="btn btn-primary" data-testid="aiwset-save" disabled={!dirty || !ok} onClick={() => setSaveOpen(true)}>{t('aiwrite.set_save')}</button>
      <FormDialog open={saveOpen} onClose={() => setSaveOpen(false)} title={t('aiwrite.set_title')} testid="aiwset-dialog" busy={set.isPending} error={set.isError ? errText(set.error, t) : null} submitLabel={t('aiwrite.set_save')}
        onSubmit={(reason) => set.mutate({ version: cur.version ?? 0, config: cfg, reason }, { onSuccess: () => { toast(t('settings.audited')); setSaveOpen(false); setDraft(null); } })} />
      <FormDialog open={keyScope !== null} onClose={() => { setKeyScope(null); setKeyText(''); }} title={t('aiwrite.set_key')} testid="aiwset-key-dialog" busy={setKey.isPending} error={setKey.isError ? errText(setKey.error, t) : null} submitLabel={t('aiwrite.set_key')}
        onSubmit={(reason) => keyScope && setKey.mutate({ scope: keyScope, key, reason }, { onSuccess: () => { toast(t('settings.audited')); setKeyScope(null); setKeyText(''); } })}>
        <p className="text-sm font-medium">{keyScope ? t(`aiwrite.scope_${keyScope}`) : ''}</p>
        <input className="input" dir="ltr" type="password" autoComplete="off" maxLength={500} aria-label={t('aiwrite.set_key')} data-testid="aiwset-key-input" value={key} onChange={(e) => setKeyText(e.target.value)} />
        <p className="text-sm text-mute">{t('aiwrite.set_key_note')}</p>
      </FormDialog>
    </div>
  );
}
