import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useAutomationReliability, useDecideConflict, useDeleteConflictPolicy, useDryRun,
  useSaveConflictPolicy, useSaveJobOwnership, useSaveReliabilitySettings,
  useSaveServiceIdentity, useTransferOwnership,
  type DryRunReport, type ReliabilityData, type ReliabilitySettings,
} from '@/api/automationReliability';
import { useMe } from '@/api/hooks';
import { QueryFallback } from '@/components/States';
import { fmtDateTime } from '@/lib/time';

/**
 * Settings > Alerts > Automation reliability (OPS-01..OPS-05, migration
 * 99980): echo/ping-pong journal, field-conflict policies with the manual
 * review queue, saga/compensation ledger, scoped service identities with
 * job ownership, and dry-run before activation. Complete settings from
 * this screen; every write takes a reason and is audited server-side.
 */
export function AutomationReliability() {
  const { t } = useTranslation();
  const me = useMe(true);
  const allowed = !!me.data && (me.data.is_system_admin || me.data.effective.nav.includes('admin.settings'));
  const data = useAutomationReliability(allowed);
  if (!me.data) return <section className="card p-4" data-testid="page-automation-reliability"><QueryFallback queries={[me]} testid="rel-loading" /></section>;
  if (!allowed) return <p className="card p-4 text-mute" data-testid="rel-blocked">{t('automationReliability.blocked')}</p>;
  if (!data.data) return <section className="card p-4" data-testid="page-automation-reliability"><QueryFallback queries={[data]} testid="rel-loading" /></section>;
  return <ReliabilityBody data={data.data} />;
}

function ReliabilityBody({ data }: { data: ReliabilityData }) {
  const { t, i18n } = useTranslation();
  const [reason, setReason] = useState('');
  const [cfg, setCfg] = useState<ReliabilitySettings>(data.settings);
  const [policy, setPolicy] = useState({ connector_key: '', record_type: '*', field_key: '', strategy: 'manual_review', enabled: true });
  const [identity, setIdentity] = useState({ code: '', name_en: '', name_ar: '', scopes: [] as string[], enabled: false, owner_user_id: '', fallback_owner_user_id: '' });
  const [ownership, setOwnership] = useState({ job_code: '', owner_user_id: '', fallback_owner_user_id: '', service_identity_id: '' });
  const [dryRule, setDryRule] = useState('');
  const [report, setReport] = useState<DryRunReport | null>(null);
  const saveSettings = useSaveReliabilitySettings();
  const savePolicy = useSaveConflictPolicy();
  const deletePolicy = useDeleteConflictPolicy();
  const decide = useDecideConflict();
  const saveIdentity = useSaveServiceIdentity();
  const saveOwnership = useSaveJobOwnership();
  const transfer = useTransferOwnership();
  const dryRun = useDryRun();
  const when = (v: string | null) => (v ? fmtDateTime(v, i18n.language) : '—');
  const bool = (key: keyof ReliabilitySettings, label: string) => (
    <label className="flex items-center gap-2 text-sm" key={key}>
      <input type="checkbox" checked={Boolean(cfg[key])}
        onChange={(e) => setCfg({ ...cfg, [key]: e.target.checked })} />
      {label}
    </label>
  );
  const num = (key: keyof ReliabilitySettings, label: string) => (
    <label className="block text-sm" key={key}>{label}
      <input type="number" className="input mt-1 w-full" value={Number(cfg[key])}
        onChange={(e) => setCfg({ ...cfg, [key]: Number(e.target.value) })} />
    </label>
  );

  return (
    <section className="space-y-4" data-testid="page-automation-reliability">
      <header className="card space-y-1 p-4">
        <h2 className="text-lg font-bold">{t('automationReliability.title')}</h2>
        <p className="text-sm text-mute">{t('automationReliability.note')}</p>
        <p className="text-sm" data-testid="rel-counts">
          {t('automationReliability.count_suppressed')}: {data.counts.journal_suppressed ?? 0}
          {' · '}{t('automationReliability.count_review')}: {data.counts.conflict_pending ?? 0}
          {' · '}{t('automationReliability.count_sagas')}: {data.counts.sagas_running ?? 0}
          {' · '}{t('automationReliability.count_compensating')}: {data.counts.sagas_compensating ?? 0}
          {' · '}{t('automationReliability.count_failed')}: {data.counts.sagas_failed ?? 0}
        </p>
        <label className="block text-sm">{t('automationReliability.reason')}
          <input className="input mt-1 w-full" value={reason} onChange={(e) => setReason(e.target.value)}
            placeholder={t('automationReliability.reason_hint')} data-testid="rel-reason" />
        </label>
      </header>

      <div className="card space-y-3 p-4" data-testid="rel-settings">
        <h3 className="font-semibold">{t('automationReliability.settings')}</h3>
        <div className="grid gap-3 md:grid-cols-3">
          {bool('enabled', t('automationReliability.enabled'))}
          {bool('echo_guard_enabled', t('automationReliability.echo_guard'))}
          {bool('saga_compensation_alert', t('automationReliability.saga_alert'))}
          {bool('ownership_transfer_enabled', t('automationReliability.ownership_transfer'))}
          {bool('dry_run_required_before_activation', t('automationReliability.dry_run_required'))}
          {num('default_max_hop_depth', t('automationReliability.default_max_hop'))}
          {num('max_hop_depth_ceiling', t('automationReliability.max_hop_ceiling'))}
          {num('conflict_review_sla_hours', t('automationReliability.review_sla'))}
          {num('saga_max_attempts_default', t('automationReliability.saga_attempts'))}
          {num('saga_retry_minutes', t('automationReliability.saga_retry'))}
          {num('dry_run_max_targets', t('automationReliability.dry_run_targets'))}
          {num('dry_run_valid_hours', t('automationReliability.dry_run_valid'))}
          <label className="block text-sm">{t('automationReliability.conflict_default')}
            <select className="input mt-1 w-full" value={cfg.conflict_default_strategy}
              onChange={(e) => setCfg({ ...cfg, conflict_default_strategy: e.target.value as ReliabilitySettings['conflict_default_strategy'] })}>
              {data.catalogue.strategies.map((s) => <option key={s} value={s}>{t(`automationReliability.strategy_${s}`)}</option>)}
            </select>
          </label>
        </div>
        <button type="button" className="btn" disabled={reason.trim().length < 3 || saveSettings.isPending}
          onClick={() => { const { version: _v, ...rest } = cfg; void _v; saveSettings.mutate({ ...rest, reason }); }}>
          {t('automationReliability.save_settings')}
        </button>
      </div>

      <div className="card space-y-3 p-4" data-testid="rel-journal">
        <h3 className="font-semibold">{t('automationReliability.journal')}</h3>
        {data.journal.length === 0 ? <p className="text-sm text-mute">{t('automationReliability.empty')}</p> : (
          <ul className="space-y-1 text-sm">
            {data.journal.map((j, i) => (
              <li key={`${j.correlation_id}-${i}`} className="flex flex-wrap gap-2">
                <span className="font-mono text-xs">{j.source}/{j.event}</span>
                <span>{j.origin_actor} → {j.actor}</span>
                <span>{t('automationReliability.hop')} {j.hop_depth}/{j.max_hop_depth}</span>
                <span className={j.decision.startsWith('suppressed') ? 'text-danger' : 'text-mute'}>{j.decision}</span>
                <span className="text-mute">{when(j.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card space-y-3 p-4" data-testid="rel-policies">
        <h3 className="font-semibold">{t('automationReliability.policies')}</h3>
        <ul className="space-y-1 text-sm">
          {data.policies.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs">{p.connector_key} · {p.record_type} · {p.field_key ?? '*'}</span>
              <span>{t(`automationReliability.strategy_${p.strategy}`)}</span>
              <span className="text-mute">{p.enabled ? t('automationReliability.on') : t('automationReliability.off')}</span>
              <button type="button" className="btn px-2 py-1 text-xs" disabled={reason.trim().length < 3}
                onClick={() => deletePolicy.mutate({ id: p.id, reason })}>{t('automationReliability.delete')}</button>
            </li>
          ))}
        </ul>
        <div className="grid gap-3 md:grid-cols-4">
          <input className="input" placeholder={t('automationReliability.connector')} value={policy.connector_key}
            onChange={(e) => setPolicy({ ...policy, connector_key: e.target.value })} />
          <input className="input" placeholder={t('automationReliability.record_type')} value={policy.record_type}
            onChange={(e) => setPolicy({ ...policy, record_type: e.target.value })} />
          <input className="input" placeholder={t('automationReliability.field')} value={policy.field_key}
            onChange={(e) => setPolicy({ ...policy, field_key: e.target.value })} />
          <select className="input" value={policy.strategy} onChange={(e) => setPolicy({ ...policy, strategy: e.target.value })}>
            {data.catalogue.strategies.map((s) => <option key={s} value={s}>{t(`automationReliability.strategy_${s}`)}</option>)}
          </select>
        </div>
        <button type="button" className="btn" disabled={reason.trim().length < 3 || !policy.connector_key}
          onClick={() => savePolicy.mutate({ body: { ...policy, field_key: policy.field_key || null, reason } })}>
          {t('automationReliability.add_policy')}
        </button>
      </div>

      <div className="card space-y-3 p-4" data-testid="rel-review">
        <h3 className="font-semibold">{t('automationReliability.review_queue')}</h3>
        {data.review_queue.length === 0 ? <p className="text-sm text-mute">{t('automationReliability.empty')}</p> : (
          <ul className="space-y-2 text-sm">
            {data.review_queue.map((q) => (
              <li key={q.id} className="rounded-lg border border-line p-3">
                <p className="font-mono text-xs">{q.connector_key} · {q.record_type} · {q.record_id} · {q.field_key}</p>
                <p>{t('automationReliability.pmis_value')}: <span className="font-mono text-xs">{JSON.stringify(q.pmis_value)}</span></p>
                <p>{t('automationReliability.external_value')}: <span className="font-mono text-xs">{JSON.stringify(q.external_value)}</span></p>
                <p className="text-mute">{when(q.created_at)}</p>
                <div className="mt-2 flex gap-2">
                  <button type="button" className="btn px-2 py-1 text-xs" disabled={reason.trim().length < 3}
                    onClick={() => decide.mutate({ id: q.id, choice: 'pmis', reason })}>{t('automationReliability.keep_pmis')}</button>
                  <button type="button" className="btn px-2 py-1 text-xs" disabled={reason.trim().length < 3}
                    onClick={() => decide.mutate({ id: q.id, choice: 'external', reason })}>{t('automationReliability.take_external')}</button>
                  <button type="button" className="btn px-2 py-1 text-xs" disabled={reason.trim().length < 3}
                    onClick={() => decide.mutate({ id: q.id, choice: 'reject', reason })}>{t('automationReliability.reject')}</button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card space-y-3 p-4" data-testid="rel-sagas">
        <h3 className="font-semibold">{t('automationReliability.sagas')}</h3>
        {data.sagas.length === 0 ? <p className="text-sm text-mute">{t('automationReliability.empty')}</p> : (
          <ul className="space-y-2 text-sm">
            {data.sagas.map((s) => (
              <li key={s.id} className="rounded-lg border border-line p-3">
                <p><span className="font-mono text-xs">{s.code}</span> · {s.status} · {when(s.created_at)}</p>
                <ol className="mt-1 space-y-0.5">
                  {s.steps.map((st) => (
                    <li key={st.id} className="text-xs">
                      {st.seq}. {st.step_key} — {st.status} ({st.attempts}/{st.max_attempts})
                      {st.compensation_key ? ` · ${t('automationReliability.compensation')}: ${st.compensation_key}` : ''}
                      {st.last_error ? ` · ${st.last_error}` : ''}
                    </li>
                  ))}
                </ol>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card space-y-3 p-4" data-testid="rel-identities">
        <h3 className="font-semibold">{t('automationReliability.identities')}</h3>
        <ul className="space-y-1 text-sm">
          {data.identities.map((i) => (
            <li key={i.id}><span className="font-mono text-xs">{i.code}</span> · {i.enabled ? t('automationReliability.on') : t('automationReliability.off')}
              {' · '}{i.scopes.join(', ') || '—'}{i.expires_at ? ` · ${when(i.expires_at)}` : ''}</li>
          ))}
        </ul>
        <div className="grid gap-3 md:grid-cols-3">
          <input className="input" placeholder={t('automationReliability.identity_code')} value={identity.code}
            onChange={(e) => setIdentity({ ...identity, code: e.target.value })} />
          <input className="input" placeholder={t('automationReliability.name_en')} value={identity.name_en}
            onChange={(e) => setIdentity({ ...identity, name_en: e.target.value })} />
          <input className="input" placeholder={t('automationReliability.name_ar')} value={identity.name_ar}
            onChange={(e) => setIdentity({ ...identity, name_ar: e.target.value })} />
        </div>
        <div className="flex flex-wrap gap-3">
          {data.catalogue.identity_scopes.map((scope) => (
            <label key={scope} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={identity.scopes.includes(scope)}
                onChange={(e) => setIdentity({
                  ...identity,
                  scopes: e.target.checked ? [...identity.scopes, scope] : identity.scopes.filter((x) => x !== scope),
                })} />
              <span className="font-mono text-xs">{scope}</span>
            </label>
          ))}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={identity.enabled}
              onChange={(e) => setIdentity({ ...identity, enabled: e.target.checked })} />
            {t('automationReliability.enabled')}
          </label>
        </div>
        <button type="button" className="btn" disabled={reason.trim().length < 3 || !identity.code}
          onClick={() => saveIdentity.mutate({ body: {
            ...identity,
            name_en: identity.name_en || identity.code,
            name_ar: identity.name_ar || identity.code,
            owner_user_id: identity.owner_user_id || null,
            fallback_owner_user_id: identity.fallback_owner_user_id || null,
            reason,
          } })}>
          {t('automationReliability.add_identity')}
        </button>

        <h4 className="font-semibold">{t('automationReliability.job_ownership')}</h4>
        <ul className="space-y-1 text-sm">
          {data.job_ownership.map((o) => (
            <li key={o.job_code}><span className="font-mono text-xs">{o.job_code}</span>
              {' · '}{o.owner_user_id ?? t('automationReliability.admin_pool')}</li>
          ))}
        </ul>
        <div className="grid gap-3 md:grid-cols-3">
          <select className="input" value={ownership.job_code} onChange={(e) => setOwnership({ ...ownership, job_code: e.target.value })}>
            <option value="">{t('automationReliability.job')}</option>
            {data.catalogue.jobs.map((j) => <option key={j.code} value={j.code}>{j.code}</option>)}
          </select>
          <select className="input" value={ownership.owner_user_id} onChange={(e) => setOwnership({ ...ownership, owner_user_id: e.target.value })}>
            <option value="">{t('automationReliability.owner')}</option>
            {data.catalogue.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
          <select className="input" value={ownership.fallback_owner_user_id} onChange={(e) => setOwnership({ ...ownership, fallback_owner_user_id: e.target.value })}>
            <option value="">{t('automationReliability.fallback_owner')}</option>
            {data.catalogue.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </div>
        <div className="flex gap-2">
          <button type="button" className="btn" disabled={reason.trim().length < 3 || !ownership.job_code}
            onClick={() => saveOwnership.mutate({
              job_code: ownership.job_code,
              owner_user_id: ownership.owner_user_id || null,
              fallback_owner_user_id: ownership.fallback_owner_user_id || null,
              service_identity_id: ownership.service_identity_id || null,
              reason,
            })}>
            {t('automationReliability.save_ownership')}
          </button>
          <button type="button" className="btn" disabled={reason.trim().length < 3 || !ownership.owner_user_id}
            onClick={() => transfer.mutate({ user_id: ownership.owner_user_id, reason })}>
            {t('automationReliability.transfer_now')}
          </button>
        </div>
        {data.transfers.length > 0 && (
          <ul className="space-y-1 text-sm">
            {data.transfers.map((tr) => (
              <li key={tr.id}>{tr.subject_kind} <span className="font-mono text-xs">{tr.subject_key}</span>
                {' → '}{tr.to_user_id ?? t('automationReliability.admin_pool')} · {tr.reason} · {when(tr.created_at)}</li>
            ))}
          </ul>
        )}
      </div>

      <div className="card space-y-3 p-4" data-testid="rel-dry-run">
        <h3 className="font-semibold">{t('automationReliability.dry_run')}</h3>
        <p className="text-sm text-mute">{t('automationReliability.dry_run_note')}</p>
        <div className="flex gap-2">
          <select className="input" value={dryRule} onChange={(e) => setDryRule(e.target.value)}>
            <option value="">{t('automationReliability.rule')}</option>
            {data.catalogue.rules.map((r) => <option key={r.id} value={r.id}>{r.code}{r.enabled ? '' : ` (${t('automationReliability.off')})`}</option>)}
          </select>
          <button type="button" className="btn" disabled={!dryRule || dryRun.isPending}
            onClick={() => dryRun.mutate({ rule_id: dryRule }, { onSuccess: (r) => setReport(r) })}>
            {t('automationReliability.run_dry_run')}
          </button>
        </div>
        {report && (
          <div data-testid="rel-dry-run-report" className="text-sm">
            <p>{t('automationReliability.dry_run_result', { targets: report.target_count, notices: report.notification_count })}</p>
            <ul className="mt-1 space-y-0.5">
              {report.targets.slice(0, 50).map((x) => (
                <li key={`${x.period_key}-${x.target}`} className="font-mono text-xs">{x.target_kind} · {x.target} · {x.period_key}</li>
              ))}
            </ul>
          </div>
        )}
        {data.dry_runs.length > 0 && (
          <ul className="space-y-1 text-sm">
            {data.dry_runs.map((d) => (
              <li key={d.id}>{d.rule_code ?? '—'} · {d.target_count} · {d.notification_count} · {when(d.created_at)}</li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
