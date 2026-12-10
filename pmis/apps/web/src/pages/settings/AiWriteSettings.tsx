import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAiReaderState, useAiWriteState, useSetAiReader, useSetAiWrite, useSetAiWriteKey, WRITE_SCOPES, type AiWriteConfig, type AiWriteScope } from '@/api/ai';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';

/**
 * Settings > AI > Reader (migration 9587): the per-call record cap of the AI multi-record path, kept in Settings
 * (ai.reader.max_records, 1 to 10000). Admin only (the AI settings right, with a reason and a step-up); a change takes
 * effect on the next reader call, no deploy.
 */
export function AiReaderSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useAiReaderState(), set = useSetAiReader();
  const [draft, setDraft] = useState<number | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const cur = q.data;
  if (!cur?.can_edit) return null;
  const val = draft ?? cur.max_records ?? 20;
  const ok = val >= 1 && val <= 10000;
  const dirty = draft !== null && draft !== cur.max_records;
  return (
    <div className="card space-y-3 p-3" data-testid="airset">
      <h3 className="font-medium">{t('aireader.set_title')}</h3>
      <p className="text-sm text-mute">{t('aireader.set_note')}</p>
      <label>{t('aireader.set_cap')} <input className="input w-24" type="number" min={1} max={10000} data-testid="airset-cap" value={val} onChange={(e) => setDraft(Number(e.target.value))} /></label>
      <div><button className="btn btn-primary" data-testid="airset-save" disabled={!dirty || !ok} onClick={() => setSaveOpen(true)}>{t('aiwrite.set_save')}</button></div>
      <FormDialog open={saveOpen} onClose={() => setSaveOpen(false)} title={t('aireader.set_title')} testid="airset-dialog" busy={set.isPending} error={set.isError ? errText(set.error, t) : null} submitLabel={t('aiwrite.set_save')}
        onSubmit={(reason) => set.mutate({ version: cur.version ?? 0, max_records: val, reason }, { onSuccess: () => { toast(t('settings.audited')); setSaveOpen(false); setDraft(null); } })} />
    </div>
  );
}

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
  const ok = cfg.per_user_daily_writes >= 1 && cfg.per_user_daily_writes <= 500 && cfg.global_daily_writes >= 1 && cfg.global_daily_writes <= 50000;
  return (
    <div className="card space-y-3 p-3" data-testid="aiwset">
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
