import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AUDITOR_DEFAULT_SETTINGS, AUDITOR_RULE_KEYS, AUDITOR_THRESHOLD_KEYS,
  useAuditorAiExplain, useAuditorFindingAction, useIntegrationAuditor, useRunAuditor, useSaveAuditorSettings,
  type AuditorSettings,
} from '@/api/integrations';
import { ErrorState, LoadingSkeleton } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Settings > Integration > Execution auditor (INT-EXEC-AUDITOR): every
 * rule switch, threshold, interval, batch size, alert severity and
 * retention of integrations.auditor, plus the deduplicated findings
 * with acknowledge / resolve / suppress / reopen and a run-now door.
 * One save of the whole document, with a reason and the settings
 * version (admin_save_integration_auditor_settings).
 */
const SEVERITIES = ['info', 'low', 'medium', 'high', 'critical'];
const STATES = ['', 'open', 'acknowledged', 'resolved', 'suppressed'];

export function IntegrationAuditorSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const [state, setState] = useState('open');
  const q = useIntegrationAuditor(state);
  const save = useSaveAuditorSettings();
  const act = useAuditorFindingAction();
  const run = useRunAuditor();
  const aiExplain = useAuditorAiExplain();
  const [draft, setDraft] = useState<AuditorSettings | null>(null);
  const [reason, setReason] = useState('');

  if (q.isLoading) return <LoadingSkeleton />;
  if (q.isError || !q.data) return <ErrorState onRetry={() => void q.refetch()} />;

  const cur = draft ?? q.data.settings;
  const dirty = JSON.stringify({ ...cur, version: 0 })
    !== JSON.stringify({ ...q.data.settings, version: 0 });
  const patch = (p: Partial<AuditorSettings>) => setDraft({ ...structuredClone(cur), ...p });
  const doSave = (why: string) => save.mutate(
    { settings: cur, version: q.data.settings.version, reason: why },
    {
      onSuccess: () => { setDraft(null); setReason(''); toast(t('integration.done')); },
      onError: (e) => toast(e.message),
    });

  return (
    <section className="card space-y-4 p-4" data-testid="integration-auditor-settings">
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('integration.auditor_title')}
        onSave={async (why) => { await save.mutateAsync({ settings: cur, version: q.data.settings.version, reason: why }); setDraft(null); setReason(''); toast(t('integration.done')); return true; }} />
      <div>
        <h2 className="text-base font-semibold">{t('integration.auditor_title')}</h2>
        <p className="text-sm text-mute">{t('integration.auditor_hint')}</p>
        {q.data.last_run && (
          <p className="text-sm text-mute" data-testid="integration-auditor-last-run">
            {t('integration.auditor_last_run')}: {new Date(q.data.last_run.started_at).toLocaleString()}
            {' · '}{t(`integration.auditor_trigger_${q.data.last_run.trigger}`, q.data.last_run.trigger)}
            {' · '}{t('integration.auditor_new')}: {String(q.data.last_run.summary.new ?? 0)}
            {' · '}{t('integration.auditor_resolved_count')}: {String(q.data.last_run.summary.resolved ?? 0)}
          </p>
        )}
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        {(['enabled', 'notify_admins', 'auto_resolve'] as const).map((k) => (
          <label key={k} className="flex items-center justify-between gap-2 text-sm" data-testid={`integration-auditor-${k}`}>
            <span>{t(`integration.auditor_${k}`)}</span>
            <input type="checkbox" className="h-4 w-4" checked={cur[k]}
              onChange={(e) => patch({ [k]: e.target.checked })} />
          </label>
        ))}
        <label className="flex items-center justify-between gap-2 text-sm" data-testid="integration-auditor-notify_min_severity">
          <span>{t('integration.auditor_notify_min_severity')}</span>
          <select className="input w-40" value={cur.notify_min_severity}
            onChange={(e) => patch({ notify_min_severity: e.target.value })}>
            {SEVERITIES.map((s) => <option key={s} value={s}>{t(`integration.auditor_severity_${s}`, s)}</option>)}
          </select>
        </label>
        {(['interval_minutes', 'batch_size', 'retention_days'] as const).map((k) => (
          <label key={k} className="flex items-center justify-between gap-2 text-sm" data-testid={`integration-auditor-${k}`}>
            <span>{t(`integration.auditor_${k}`)}</span>
            <input type="number" className="input w-28" value={cur[k]}
              onChange={(e) => patch({ [k]: Number(e.target.value) })} />
          </label>
        ))}
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">{t('integration.auditor_rules')}</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {AUDITOR_RULE_KEYS.map((k) => (
            <label key={k} className="flex items-center justify-between gap-2 text-sm" data-testid={`integration-auditor-rule-${k}`}>
              <span>{t(`integration.auditor_rule_${k}`, k)}</span>
              <input type="checkbox" className="h-4 w-4" checked={!!cur.rules[k]}
                onChange={(e) => patch({ rules: { ...cur.rules, [k]: e.target.checked } })} />
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">{t('integration.auditor_thresholds')}</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {AUDITOR_THRESHOLD_KEYS.map((k) => (
            <label key={k} className="flex items-center justify-between gap-2 text-sm" data-testid={`integration-auditor-threshold-${k}`}>
              <span>{t(`integration.auditor_threshold_${k}`, k)}</span>
              <input type="number" className="input w-28" value={cur.thresholds[k] ?? 0}
                onChange={(e) => patch({ thresholds: { ...cur.thresholds, [k]: Number(e.target.value) } })} />
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="space-y-2 border-t border-line pt-3" data-testid="integration-auditor-ai">
        <legend className="text-sm font-semibold">{t('integration.auditor_ai_title')}</legend>
        <p className="text-sm text-mute">{t('integration.auditor_ai_hint')}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="flex items-center justify-between gap-2 text-sm" data-testid="integration-auditor-ai-enabled">
            <span>{t('integration.auditor_ai_enabled')}</span>
            <input type="checkbox" className="h-4 w-4" checked={!!cur.ai?.enabled}
              onChange={(e) => patch({ ai: { ...cur.ai, enabled: e.target.checked } })} />
          </label>
          <label className="flex items-center justify-between gap-2 text-sm" data-testid="integration-auditor-ai-language">
            <span>{t('integration.auditor_ai_language')}</span>
            <select className="input w-40" value={cur.ai?.language ?? 'auto'}
              onChange={(e) => patch({ ai: { ...cur.ai, language: e.target.value } })}>
              {['auto', 'ar', 'en'].map((l) => <option key={l} value={l}>{t(`integration.auditor_ai_language_${l}`, l)}</option>)}
            </select>
          </label>
          {(['max_findings', 'max_advice_chars'] as const).map((k) => (
            <label key={k} className="flex items-center justify-between gap-2 text-sm" data-testid={`integration-auditor-ai-${k}`}>
              <span>{t(`integration.auditor_ai_${k}`)}</span>
              <input type="number" className="input w-28" value={cur.ai?.[k] ?? 0}
                onChange={(e) => patch({ ai: { ...cur.ai, [k]: Number(e.target.value) } })} />
            </label>
          ))}
        </div>
        <button type="button" className="btn" data-testid="integration-auditor-ai-explain"
          disabled={!cur.ai?.enabled || aiExplain.isPending}
          onClick={() => aiExplain.mutate({}, { onError: (e) => toast(e.message) })}>
          {t('integration.auditor_ai_explain')}
        </button>
        {aiExplain.data && (
          <div className="rounded border border-line p-3 text-sm" data-testid="integration-auditor-ai-advice">
            <p className="font-semibold">{t('integration.auditor_ai_hitl')}</p>
            <p className="whitespace-pre-wrap">{aiExplain.data.advice}</p>
          </div>
        )}
      </fieldset>

      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
        <input className="input min-w-64 flex-1" data-testid="integration-auditor-reason" value={reason}
          onChange={(e) => setReason(e.target.value)} placeholder={t('integration.reason')}
          aria-label={t('integration.reason')} />
        <button type="button" className="btn btn-accent" data-testid="integration-auditor-save"
          disabled={!dirty || !reason.trim() || save.isPending} onClick={() => doSave(reason.trim())}>
          {t('common.save')}
        </button>
        <button type="button" className="btn" data-testid="integration-auditor-restore"
          onClick={() => setDraft({ ...structuredClone(AUDITOR_DEFAULT_SETTINGS), version: cur.version })}>
          {t('integration.auditor_restore_defaults')}
        </button>
        <button type="button" className="btn" data-testid="integration-auditor-run"
          disabled={!reason.trim() || run.isPending}
          onClick={() => run.mutate({ reason: reason.trim() }, {
            onSuccess: () => { setReason(''); toast(t('integration.done')); },
            onError: (e) => toast(e.message),
          })}>
          {t('integration.auditor_run_now')}
        </button>
      </div>

      <div className="space-y-2 border-t border-line pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold">{t('integration.auditor_findings')}</h3>
          <select className="input w-44" data-testid="integration-auditor-state-filter" value={state}
            aria-label={t('integration.auditor_findings')} onChange={(e) => setState(e.target.value)}>
            {STATES.map((s) => (
              <option key={s || 'all'} value={s}>
                {s ? t(`integration.auditor_state_${s}`, s) : t('integration.auditor_state_all')}
                {s && q.data.counts[s] !== undefined ? ` (${q.data.counts[s]})` : ''}
              </option>
            ))}
          </select>
        </div>
        {q.data.findings.length === 0 ? (
          <p className="text-sm text-mute" data-testid="integration-auditor-empty">{t('integration.auditor_empty')}</p>
        ) : (
          <ul className="space-y-2">
            {q.data.findings.map((f) => (
              <li key={f.id} className="rounded border border-line p-3 text-sm" data-testid={`integration-auditor-finding-${f.id}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <strong>{t(`integration.auditor_rule_${f.rule}`, f.rule)}</strong>
                  <span>{t(`integration.auditor_severity_${f.severity}`, f.severity)}</span>
                  <span className="text-mute">{f.subject_label || f.subject_id}</span>
                  <span className="text-mute">{t(`integration.auditor_state_${f.state}`, f.state)}</span>
                  <span className="text-mute">×{f.occurrences}</span>
                  <span className="text-mute">{new Date(f.last_seen_at).toLocaleString()}</span>
                </div>
                <code className="mt-1 block break-all text-xs text-mute">{JSON.stringify(f.evidence)}</code>
                <div className="mt-2 flex flex-wrap gap-2">
                  {(['acknowledge', 'resolve', 'suppress', 'reopen'] as const).map((a) => (
                    <button key={a} type="button" className="btn btn-sm"
                      data-testid={`integration-auditor-finding-${a}-${f.id}`}
                      disabled={!reason.trim() || act.isPending}
                      onClick={() => act.mutate(
                        { id: f.id, action: a, suppress_days: a === 'suppress' ? 7 : undefined, reason: reason.trim() },
                        { onSuccess: () => toast(t('integration.done')), onError: (e) => toast(e.message) })}>
                      {t(`integration.auditor_action_${a}`, a)}
                    </button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
