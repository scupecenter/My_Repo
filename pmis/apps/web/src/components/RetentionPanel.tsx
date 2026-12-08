import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Archive, DatabaseBackup, Play, Plus, ShieldCheck } from 'lucide-react';
import { ApiError } from '@/api/client';
import { useRegisterDefs } from '@/api/registers';
import {
  useRetentionConfirm,
  useRetentionDryRun,
  useRetentionRules,
  useRetentionRuns,
  useRetentionSettings,
  useSaveRetentionRule,
  useSaveRetentionSettings,
} from '@/api/retention';

/**
 * GAP2-18 (migration 8931): record retention, prepare-only, on Settings > Data > Data reset.
 * Rules per register, a dry-run that counts what a purge WOULD touch, a recent-backup check and a
 * typed PREPARE confirmation. The system never deletes: there is no delete action anywhere here.
 * Off by default behind the `retention` switch.
 */
export function RetentionPanel() {
  const { t, i18n } = useTranslation();
  const settings = useRetentionSettings();
  const enabled = !!settings.data?.config.enabled;
  const canEdit = !!settings.data?.can_edit;
  const rules = useRetentionRules(enabled);
  const runs = useRetentionRuns(enabled);
  const defs = useRegisterDefs();
  const saveSettings = useSaveRetentionSettings();
  const saveRule = useSaveRetentionRule();
  const dryRun = useRetentionDryRun();
  const confirm = useRetentionConfirm();

  const [switchReason, setSwitchReason] = useState('');
  const [regKey, setRegKey] = useState('');
  const [days, setDays] = useState('365');
  const [nameEn, setNameEn] = useState('');
  const [nameAr, setNameAr] = useState('');
  const [ruleReason, setRuleReason] = useState('');
  const [runReason, setRunReason] = useState('');
  const [runNote, setRunNote] = useState('');
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [confirmReason, setConfirmReason] = useState('');

  const err = settings.error ?? saveSettings.error ?? saveRule.error ?? dryRun.error ?? confirm.error;
  const errText = err instanceof ApiError ? err.message : err ? String(err) : '';
  const ar = i18n.language === 'ar';
  const latest = runs.data?.[0] ?? null;

  const toggle = (on: boolean) => {
    if (!settings.data) return;
    saveSettings.mutate({ enabled: on, reason: switchReason, version: settings.data.version });
  };
  const addRule = () => {
    const n = parseInt(days, 10);
    if (!regKey || !nameEn.trim() || !nameAr.trim() || !Number.isFinite(n)) return;
    saveRule.mutate({ register_key: regKey, retain_days: n, name_en: nameEn.trim(), name_ar: nameAr.trim(), reason: ruleReason || undefined });
  };
  const run = () => dryRun.mutate({ reason: runReason, note: runNote || undefined });
  const confirmRun = () => {
    if (!confirmId) return;
    confirm.mutate({ run_id: confirmId, confirm_text: typed, reason: confirmReason });
  };

  return (
    <section className="mt-4 rounded-md border border-line p-3 text-sm" data-testid="retention-panel" aria-label={t('retention.title')}>
      <div className="mb-2 flex flex-wrap items-center gap-2 font-semibold">
        <Archive size={14} />{t('retention.title')}
        <span className="text-xs font-normal text-mute">{t('retention.never_deletes')}</span>
        {canEdit && (
          <span className="ms-auto flex items-center gap-2 font-normal">
            <input className="input" data-testid="retention-switch-reason" placeholder={t('retention.reason')} value={switchReason} onChange={(e) => setSwitchReason(e.target.value)} />
            <button type="button" className="btn" data-testid="retention-toggle" disabled={switchReason.trim().length < 3 || saveSettings.isPending} onClick={() => toggle(!enabled)}>
              {enabled ? t('retention.turn_off') : t('retention.turn_on')}
            </button>
          </span>
        )}
      </div>
      {!enabled && <p className="text-mute" data-testid="retention-off">{t('retention.off_hint')}</p>}
      {enabled && (
        <div className="space-y-3">
          <div>
            <div className="mb-1 font-semibold">{t('retention.rules')}</div>
            {(rules.data ?? []).length === 0 && <p className="text-mute" data-testid="retention-rules-empty">{t('retention.rules_empty')}</p>}
            <ul className="space-y-1">
              {(rules.data ?? []).map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2 rounded-md bg-card2 p-2" data-testid={`retention-rule-${r.register_key}`}>
                  <span className="font-semibold">{ar ? r.name_ar : r.name_en}</span>
                  <span className="chip">{r.register_key}</span>
                  <span className="text-mute">{t('retention.keep_days', { days: r.retain_days })}</span>
                  {!r.active && <span className="chip bg-lateBg text-lateInk">{t('retention.inactive')}</span>}
                </li>
              ))}
            </ul>
            {canEdit && (
              <div className="mt-2 flex flex-wrap items-center gap-2" data-testid="retention-rule-form">
                <select className="input" data-testid="retention-rule-key" value={regKey} onChange={(e) => setRegKey(e.target.value)} aria-label={t('retention.register')}>
                  <option value="">{t('retention.register')}</option>
                  {(defs.data ?? []).map((d) => <option key={d.register_key} value={d.register_key}>{d.register_key}</option>)}
                </select>
                <input className="input w-24" data-testid="retention-rule-days" type="number" min={30} value={days} onChange={(e) => setDays(e.target.value)} aria-label={t('retention.days')} />
                <input className="input min-w-32 flex-1" data-testid="retention-rule-en" placeholder={t('retention.name_en')} value={nameEn} onChange={(e) => setNameEn(e.target.value)} />
                <input className="input min-w-32 flex-1" data-testid="retention-rule-ar" placeholder={t('retention.name_ar')} dir="rtl" value={nameAr} onChange={(e) => setNameAr(e.target.value)} />
                <input className="input min-w-32 flex-1" data-testid="retention-rule-reason" placeholder={t('retention.reason')} value={ruleReason} onChange={(e) => setRuleReason(e.target.value)} />
                <button type="button" className="btn" data-testid="retention-rule-add" disabled={!regKey || !nameEn.trim() || !nameAr.trim() || saveRule.isPending} onClick={addRule}><Plus size={14} />{t('retention.rule_add')}</button>
              </div>
            )}
          </div>
          <div>
            <div className="mb-1 font-semibold">{t('retention.dry_runs')}</div>
            {canEdit && (
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <input className="input min-w-32 flex-1" data-testid="retention-run-reason" placeholder={t('retention.reason')} value={runReason} onChange={(e) => setRunReason(e.target.value)} />
                <input className="input min-w-32 flex-1" data-testid="retention-run-note" placeholder={t('retention.note')} value={runNote} onChange={(e) => setRunNote(e.target.value)} />
                <button type="button" className="btn btn-primary" data-testid="retention-dry-run" disabled={runReason.trim().length < 3 || dryRun.isPending} onClick={run}><Play size={14} />{t('retention.dry_run')}</button>
              </div>
            )}
            {latest && (
              <div className="rounded-md bg-card2 p-2" data-testid="retention-latest">
                <div className="mb-1 flex flex-wrap items-center gap-2">
                  <DatabaseBackup size={14} className={latest.backup.ok ? 'text-doneInk' : 'text-lateInk'} />
                  <span data-testid="retention-backup-ok">{latest.backup.ok ? t('retention.backup_ok', { hours: latest.backup.max_age_hours }) : t('retention.backup_missing')}</span>
                  <span className="chip" data-testid="retention-latest-status">{t(`retention.status_${latest.status}`)}</span>
                </div>
                <table className="w-full text-start" data-testid="retention-counts">
                  <thead><tr className="text-mute"><th className="text-start">{t('retention.register')}</th><th className="text-start">{t('retention.keep_days_short')}</th><th className="text-start">{t('retention.matched')}</th><th className="text-start">{t('retention.oldest')}</th></tr></thead>
                  <tbody>
                    {latest.counts.map((c) => (
                      <tr key={c.register_key} data-testid={`retention-count-${c.register_key}`}>
                        <td>{c.register_key}</td><td>{c.retain_days}</td><td>{c.matched}</td>
                        <td>{c.oldest_updated_at ? c.oldest_updated_at.slice(0, 10) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {canEdit && latest.status === 'computed' && (
                  <div className="mt-2">
                    {confirmId === latest.id ? (
                      <div className="flex flex-wrap items-center gap-2" data-testid="retention-confirm-form">
                        <input className="input" data-testid="retention-confirm-typed" placeholder={t('retention.type_prepare')} value={typed} onChange={(e) => setTyped(e.target.value)} />
                        <input className="input min-w-32 flex-1" data-testid="retention-confirm-reason" placeholder={t('retention.reason')} value={confirmReason} onChange={(e) => setConfirmReason(e.target.value)} />
                        <button type="button" className="btn btn-primary" data-testid="retention-confirm-go" disabled={typed !== 'PREPARE' || confirmReason.trim().length < 3 || confirm.isPending} onClick={confirmRun}><ShieldCheck size={14} />{t('retention.confirm')}</button>
                      </div>
                    ) : (
                      <button type="button" className="btn" data-testid="retention-confirm-open" disabled={!latest.backup.ok} onClick={() => setConfirmId(latest.id)}>{t('retention.confirm_open')}</button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
      {errText && <p className="mt-2 text-lateInk" data-testid="retention-error">{errText}</p>}
    </section>
  );
}
