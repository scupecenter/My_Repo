import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { getAlertRuleDryRun, getAlertRuleLog, useAlertRuleRuns, useAlertRules, useCreateAlertRule } from '@/api/settings';
import type { AlertRuleDryRun, AlertRuleLog } from '@/api/settings';
import type { AlertRule, AlertRuleTemplate } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { alertRuleTargetHref } from '@/lib/alertRuleTargets';
import { AutomationControlTower } from '@/components/AutomationControlTower';
import { MeetingHandoverChainSettings } from '@/components/MeetingHandoverChainSettings';
import { fmtDateTime } from '@/lib/time';
import {
  useAutomationReliability, useDecideConflict, useDeleteConflictPolicy, useDryRun,
  useSaveConflictPolicy, useSaveJobOwnership, useSaveReliabilitySettings,
  useSaveServiceIdentity, useTransferOwnership,
  type DryRunReport, type ReliabilityData, type ReliabilitySettings,
} from '@/api/automationReliability';
import { useMe } from '@/api/hooks';

/** Preview (dry run) and log of one rule: read only, nothing is sent. */
function RuleProbe({ rule }: { rule: AlertRule }) {
  const { id, code } = rule;
  const { t, i18n } = useTranslation();
  const [dry, setDry] = useState<AlertRuleDryRun | null>(null);
  const [log, setLog] = useState<AlertRuleLog | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(false);
  const go = async (what: 'dry' | 'log') => {
    setBusy(true); setErr(false);
    try { if (what === 'dry') setDry(await getAlertRuleDryRun(id)); else setLog(await getAlertRuleLog(id)); } catch { setErr(true); } finally { setBusy(false); }
  };
  return (
    <div className="mt-2 space-y-1">
      <div className="flex flex-wrap gap-2">
        <button className="btn" disabled={busy} title={t('automation.dry_tip')} data-testid={`au-dry-${code}`} onClick={() => void go('dry')}>{t('automation.dry')}</button>
        <button className="btn" disabled={busy} title={t('automation.log_tip')} data-testid={`au-log-${code}`} onClick={() => void go('log')}>{t('automation.log')}</button>
      </div>
      {err && <p className="text-xs text-danger" role="alert">{t('automation.probe_failed')}</p>}
      {dry && <p className="text-xs" data-testid={`au-dry-out-${code}`}>{t('automation.dry_result', { count: dry.would_fire, n: dry.notifications })}{dry.targets.length > 0 ? ` ${dry.targets.map((x) => x.target).join(', ')}` : ''}</p>}
      {log && (
        <div className="text-xs" data-testid={`au-log-out-${code}`}>
          {log.fires.length === 0 ? <p className="text-mute">{t('automation.log_empty')}</p> : (
            <ul className="list-disc ps-4">{log.fires.slice(0, 8).map((f) => {
              const href = alertRuleTargetHref(rule, f.target);
              return <li key={`${f.period_key}-${f.target}`}>{fmtDateTime(f.fired_at, i18n.language)} · {href ? <Link className="underline" to={href}>{f.target}</Link> : f.target}</li>;
            })}</ul>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Settings, Alerts, Automation (admin only): the "when ... do" view over the alert rules (contract 0.15.473, migration 0614). It adds no engine: a
 * rule is an alert rule (0.15.242), the only action is a notification, and a template only creates a normal alert rule through the same call as the
 * Rules screen, with a reason. Runs are done by the system (no actor) and show here and in the Audit Log as `alert_rule_run`.
 * The Automation Control Tower (99962) is a section of this same screen, not a new settings page (decision 520
 * guardrail 2); its component registers UnsavedGuard with onSave for the tower settings draft.
 */
export function AutomationCentre() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const rules = useAlertRules();
  const runs = useAlertRuleRuns();
  const create = useCreateAlertRule();
  const [pick, setPick] = useState<AlertRuleTemplate | null>(null);
  if (!rules.data) return (
    <div className="space-y-4">
      <section className="card p-4" data-testid="page-automation">
        <p><Link className="underline" to="/ai/design48/automation">AI automation and operations manager</Link></p>
        <QueryFallback queries={[rules]} testid="au-loading" />
      </section>
      <AutomationControlTower />
    </div>
  );
  const { rules: list, catalogue } = rules.data;
  const ar = i18n.language === 'ar';
  const lastRun = (id: string) => runs.data?.runs.find((r) => r.rule_id === id);
  const regName = (key: string) => { const r = catalogue.registers.find((x) => x.register_key === key); return r ? (ar && r.name_ar ? r.name_ar : r.name_en) : key; };
  const kpiName = (code: string) => { const k = catalogue.kpis.find((x) => x.code === code); return k ? (ar ? k.label_ar : k.label_en) : code; };
  const when = (r: AlertRule) => {
    const p = r.params as Record<string, unknown>;
    return t(`automation.when_${r.kind}`, {
      register: regName(String(p.register_key ?? '')), state: String(p.state ?? ''), days: String(p.days ?? ''), kpi: kpiName(String(p.kpi ?? '')),
      op: t(`alertRules.op_${String(p.op ?? 'above')}`), value: String(p.value ?? ''), min: String(p.min_rows ?? 1), defaultValue: t(`alertRules.kind_${r.kind}`),
    });
  };
  const then = (r: AlertRule) => r.audience.type === 'module'
    ? t('automation.then_module', { module: catalogue.modules.find((m) => m.key === r.audience.module)?.name_en ?? String(r.audience.module ?? '') })
    : t('automation.then_admins');
  const freeCode = (id: string) => { let c = `tpl-${id}`; let i = 2; while (list.some((x) => x.code === c)) { c = `tpl-${id}-${i}`; i += 1; } return c; };
  const add = (reason: string) => {
    if (!pick) return;
    create.mutate({
      code: freeCode(pick.id), kind: pick.kind as never, params: pick.params, audience: pick.audience,
      title_en: pick.title_en, title_ar: pick.title_ar, body_en: pick.body_en, body_ar: pick.body_ar, link: pick.link, enabled: true, reason,
    }, { onSuccess: () => { toast(t('automation.added')); setPick(null); } });
  };
  return (
    <section className="space-y-4" data-testid="page-automation">
      <header className="card space-y-1 p-4">
        <h2 className="text-lg font-bold">{t('automation.title')}</h2>
        <p className="text-sm text-mute">{t('automation.note')}</p>
      </header>

      <div className="card space-y-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-semibold">{t('automation.active')}</h3>
          <Link className="btn" to="/admin/settings/alerts/rules" data-testid="au-manage">{t('automation.manage')}</Link>
        </div>
        {list.length === 0 && <p className="text-sm text-mute" data-testid="au-empty">{t('automation.empty')}</p>}
        <ul className="grid gap-3 md:grid-cols-2">
          {list.map((r) => {
            const run = lastRun(r.id);
            return (
              <li key={r.id} className="rounded-lg border border-line p-3" data-testid={`au-rule-${r.code}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs text-mute">{r.code}</span>
                  <span className={`rounded px-1.5 py-0.5 text-xs ${r.enabled ? 'bg-accent/10 text-accent' : 'bg-card2 text-mute'}`}>{r.enabled ? t('automation.on') : t('automation.off')}{r.locked ? ` · ${t('automation.locked')}` : ''}</span>
                </div>
                <p className="mt-2 text-sm"><span className="font-semibold">{t('automation.when')}</span> {when(r)}</p>
                <p className="text-sm"><span className="font-semibold">{t('automation.then')}</span> {then(r)}</p>
                <p className="mt-2 text-xs text-mute" data-testid={`au-last-${r.code}`}>
                  {run ? t('automation.last_run', { at: fmtDateTime(run.run_at, i18n.language), count: run.fired }) : t('automation.never_run')}
                </p>
                <RuleProbe rule={r} />
              </li>
            );
          })}
        </ul>
      </div>

      <div className="card space-y-3 p-4">
        <h3 className="font-semibold">{t('automation.templates')}</h3>
        <p className="text-xs text-mute">{t('automation.templates_note')}</p>
        <ul className="grid gap-3 md:grid-cols-2">
          {catalogue.templates.map((x) => (
            <li key={x.id} className="flex flex-col justify-between gap-2 rounded-lg border border-dashed border-line p-3" data-testid={`au-tpl-${x.id}`}>
              <div>
                <p className="text-sm font-semibold">{ar ? x.title_ar : x.title_en}</p>
                <p className="text-sm"><span className="font-semibold">{t('automation.when')}</span> {t(`alertRules.kind_${x.kind}`)}</p>
                <p className="text-xs text-mute">{ar ? x.body_ar : x.body_en}</p>
              </div>
              <button className="btn btn-accent self-start" data-testid={`au-use-${x.id}`} onClick={() => setPick(x)}>{t('automation.use')}</button>
            </li>
          ))}
        </ul>
      </div>

      <div className="card space-y-2 p-4">
        <h3 className="font-semibold">{t('automation.runs')}</h3>
        <p className="text-xs text-mute">{t('automation.runs_note')}</p>
        <table className="w-full text-sm">
          <caption className="sr-only">{t('automation.runs')}</caption>
          <thead><tr className="text-mute">
            <th className="p-1 text-start">{t('automation.col_time')}</th><th className="p-1 text-start">{t('alertRules.col_code')}</th>
            <th className="p-1 text-start">{t('automation.col_fired')}</th><th className="p-1 text-start">{t('automation.col_actor')}</th>
          </tr></thead>
          <tbody>
            {(runs.data?.runs ?? []).map((r) => (
              <tr key={r.id} className="border-t border-line" data-testid={`au-run-${r.id}`}>
                <td className="p-1">{fmtDateTime(r.run_at, i18n.language)}</td>
                <td className="p-1 font-mono text-xs">{r.rule_code}</td>
                <td className="p-1">{r.fired}</td>
                <td className="p-1">{t('automation.system')}</td>
              </tr>
            ))}
            {runs.data && runs.data.runs.length === 0 && <tr><td colSpan={4} className="p-2 text-center text-mute" data-testid="au-no-runs">{t('automation.no_runs')}</td></tr>}
          </tbody>
        </table>
        <Link className="text-xs underline" to="/audit" data-testid="au-audit-link">{t('automation.audit_link')}</Link>
      </div>

      <MeetingHandoverChainSettings />

      <AutomationControlTower />

      {pick && (
        <FormDialog open onClose={() => setPick(null)} testid="au-dialog" title={t('automation.use_title', { name: ar ? pick.title_ar : pick.title_en })} busy={create.isPending}
          error={create.isError ? errText(create.error, t) : null} onSubmit={add}>
          <p className="text-sm text-mute">{t('automation.use_note', { code: freeCode(pick.id) })}</p>
        </FormDialog>
      )}
    </section>
  );
}

/**
 * Settings > Alerts > Automation reliability (OPS-01..OPS-05, migration
 * 99958): echo/ping-pong journal, field-conflict policies with the manual
 * review queue, saga/compensation ledger, scoped service identities with
 * job ownership, and dry-run before activation. Complete settings from
 * this screen; every write takes a reason and is audited server-side.
 * Lives in this AutomationCentre screen file (decision 520 guardrail 2:
 * no new settings page file); the route and UI are unchanged.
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
