import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useAsk } from '@/api/ask';
import { useAutomationTower } from '@/api/automationTower';
import { pmoInsightCounts, usePmoInsight, usePmoInsightSettings, usePmoPortfolioSettings } from '@/api/pmo';
import { useControlTower, usePredictive, usePredictiveSettings } from '@/api/pmoPredictive';
import { useSteeringCommittee } from '@/api/steeringCommittee';
import { PageHeader } from '@/components/PageHeader';
import { QueryFallback } from '@/components/States';
import { PMO_COPILOT_TEMPLATES, assistantPrompt, type AssistantTemplate } from '@/lib/pmoCommandCenter';
import { usePmoCoreList } from '@/api/pmoCore';

function Metric({ label, value, source, action, testid }: {
  label: string; value: string | number; source: string; action: string; testid: string;
}) {
  const { t } = useTranslation();
  return (
    <li className="rounded border border-line p-3" data-testid={testid}>
      <div className="text-sm text-mute">{label}</div>
      <div className="text-xl font-bold">{value}</div>
      <div className="mt-2 flex flex-wrap gap-2 text-sm">
        <Link className="btn" to={source}>{t('pmoCommandCenter.source_record')}</Link>
        <Link className="btn btn-accent" to={action}>{t('pmoCommandCenter.ready_action')}</Link>
      </div>
    </li>
  );
}

/**
 * One PMO operations screen over the existing portfolio-insight,
 * pmo-predictive, steering-committee and automation-tower read models.
 * It creates no register or second source: every figure links back to its
 * owning screen/record and to the ready operational action there.
 */
export function PmoCommandCenter() {
  const { t, i18n } = useTranslation();
  const portfolioSettings = usePmoPortfolioSettings();
  const insightSettings = usePmoInsightSettings(portfolioSettings.data?.enabled === true);
  const insightOn = portfolioSettings.data?.enabled === true && insightSettings.data?.settings.enabled === true;
  const insight = usePmoInsight(insightOn);
  const pendingExec = usePmoCoreList('/pmo/gate-executions?state=pending_manual');
  const predictiveSettings = usePredictiveSettings();
  const predictiveOn = predictiveSettings.data?.settings?.enabled === true;
  const predictive = usePredictive(predictiveOn);
  const controlTower = useControlTower(predictiveOn);
  const steering = useSteeringCommittee();
  const automation = useAutomationTower();
  const ask = useAsk();
  const [focus, setFocus] = useState('');
  const [active, setActive] = useState<AssistantTemplate['key'] | null>(null);
  const counts = pmoInsightCounts(insight.overview.data);
  const report = steering.data?.report;
  const run = (template: AssistantTemplate) => {
    setActive(template.key);
    ask.mutate({
      question: assistantPrompt(template, i18n.language, focus),
      context: {
        surface: 'dashboard', selection: [], locale: i18n.language.startsWith('ar') ? 'ar' : 'en',
        filters: { pmo_assistant_template: template.key, pmo_assistant_mode: template.mode, proposal_only: true },
      },
    });
  };
  const answer = ask.data?.narrative ?? ask.data?.text;
  return (
    <main className="space-y-4 p-4" data-testid="page-pmo-command-center">
      <PageHeader title={t('pmoCommandCenter.title')} subtitle={t('pmoCommandCenter.note')} />
      <section className="card space-y-3 p-4" data-testid="pmo-command-portfolio">
        <h2 className="font-bold">{t('pmoCommandCenter.portfolio_insight')}</h2>
        {!insightOn ? <p className="text-sm text-mute">{t('pmoCommandCenter.insight_off')}</p> : counts ? (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Metric label={t('pmoCommandCenter.stakeholders')} value={counts.stakeholder} source="/pmo" action="/pmo" testid="pmo-command-stakeholders" />
            <Metric label={t('pmoCommandCenter.benchmarking')} value={counts.benchmarking} source="/pmo" action="/pmo/dashboards" testid="pmo-command-benchmarking" />
            <Metric label={t('pmoCommandCenter.capability')} value={counts.capability} source="/pmo" action="/pmo" testid="pmo-command-capability" />
            <Metric label={t('pmoCommandCenter.coverage')} value={counts.coverage} source="/pmo" action="/sites" testid="pmo-command-coverage" />
            <Metric label={t('pmoCommandCenter.lessons')} value={counts.lessons} source="/registers/lessons_learned" action="/registers/lessons_learned" testid="pmo-command-lessons" />
          </ul>
        ) : <QueryFallback queries={[insight.overview]} testid="pmo-command-insight-loading" />}
        {insight.engagement.data && (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Metric label={t('pmoCommandCenter.overdue_engagement')} value={insight.engagement.data.overdue_actions} source="/pmo" action="/pmo" testid="pmo-command-overdue-engagement" />
          </ul>
        )}
      </section>
      <section className="card space-y-3 p-4" data-testid="pmo-command-predictive">
        <h2 className="font-bold">{t('pmoCommandCenter.predictive')}</h2>
        {!predictiveOn ? <p className="text-sm text-mute">{t('pmoCommandCenter.predictive_off')}</p> : (
          <ul className="grid gap-3 sm:grid-cols-3">
            <Metric label={t('pmoCommandCenter.health')} value={predictive.data?.health.index ?? '—'} source="/pmo/risks" action="/pmo/risks" testid="pmo-command-health" />
            <Metric label={t('pmoCommandCenter.warning')} value={predictive.data?.forecast.warning ?? '—'} source="/pmo/risks" action="/pmo/risks" testid="pmo-command-warning" />
            <Metric label={t('pmoCommandCenter.sla_breaches')} value={controlTower.data?.sla_breaches ?? '—'} source="/pmo/risks" action="/pmo/risks" testid="pmo-command-sla" />
          </ul>
        )}
      </section>
      <section className="card space-y-3 p-4" data-testid="pmo-command-steering">
        <h2 className="font-bold">{t('pmoCommandCenter.steering')}</h2>
        {report ? (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Metric label={t('pmoCommandCenter.submissions')} value={report.submissions_total} source="/steering-committee" action="/steering-committee" testid="pmo-command-submissions" />
            <Metric label={t('pmoCommandCenter.decisions')} value={report.decisions_total} source="/steering-committee" action="/steering-committee" testid="pmo-command-decisions" />
            <Metric label={t('pmoCommandCenter.actions_overdue')} value={report.actions_overdue} source="/steering-committee" action="/steering-committee" testid="pmo-command-actions-overdue" />
            <Metric label={t('pmoCommandCenter.risk_escalations')} value={report.risk_escalations.length} source="/steering-committee" action="/steering-committee" testid="pmo-command-risk-escalations" />
          </ul>
        ) : <QueryFallback queries={[steering]} testid="pmo-command-steering-loading" />}
      </section>
      <section className="card space-y-3 p-4" data-testid="pmo-command-automation">
        <h2 className="font-bold">{t('pmoCommandCenter.automation_tower')}</h2>
        {automation.data ? (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Metric label={t('pmoCommandCenter.automation_health')} value={automation.data.health} source="/admin/settings/alerts/automation" action="/admin/settings/alerts/automation" testid="pmo-command-automation-health" />
            <Metric label={t('pmoCommandCenter.open_alerts')} value={automation.data.silent_alerts.open} source="/admin/settings/alerts/automation" action="/admin/settings/alerts/automation" testid="pmo-command-open-alerts" />
            <Metric label={t('pmoCommandCenter.jobs')} value={`${automation.data.summary.jobs_active ?? 0}/${automation.data.summary.jobs_total ?? 0}`} source="/admin/settings/alerts/automation" action="/admin/settings/alerts/automation" testid="pmo-command-jobs" />
            <Metric label={t('pmoCommandCenter.rules')} value={`${automation.data.summary.rules_effective ?? 0}/${automation.data.summary.rules_total ?? 0}`} source="/admin/settings/alerts/automation" action="/admin/settings/alerts/automation" testid="pmo-command-rules" />
          </ul>
        ) : <QueryFallback queries={[automation]} testid="pmo-command-automation-loading" />}
      </section>
      <section className="card space-y-3 p-4" data-testid="pmo-assistant-templates">
        <h2 className="font-bold">{t('pmoCommandCenter.assistant')}</h2>
        <p className="text-sm text-mute">{t('pmoCommandCenter.assistant_note')}</p>
        <label className="block text-sm font-semibold" htmlFor="pmo-assistant-focus">{t('pmoCommandCenter.focus')}
          <input id="pmo-assistant-focus" className="input mt-1 block w-full" value={focus} onChange={(e) => setFocus(e.target.value)} data-testid="pmo-assistant-focus" />
        </label>
        <ul className="grid gap-3 md:grid-cols-2">
          {PMO_COPILOT_TEMPLATES.map((template) => (
            <li key={template.key} className="rounded border border-line p-3" data-testid={`pmo-assistant-${template.key}`}>
              <div className="font-semibold">{t(`pmoCommandCenter.template_${template.key}`)}</div>
              <div className="text-sm text-mute">{t(`pmoCommandCenter.mode_${template.mode}`)}</div>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" className="btn btn-accent" disabled={ask.isPending} onClick={() => run(template)} data-testid={`pmo-assistant-run-${template.key}`}>
                  {ask.isPending && active === template.key ? t('pmoCommandCenter.running') : t('pmoCommandCenter.run')}
                </button>
                <Link className="btn" to={template.sourceRoute}>{t('pmoCommandCenter.source_record')}</Link>
                <Link className="btn" to={template.actionRoute}>{t('pmoCommandCenter.ready_action')}</Link>
              </div>
            </li>
          ))}
        </ul>
        {ask.isError && <p className="text-sm text-danger" data-testid="pmo-assistant-error">{t('pmoCommandCenter.failed')}</p>}
        {answer && (
          <article className="whitespace-pre-wrap rounded border border-line p-3 text-sm" data-testid="pmo-assistant-answer">
            {answer}
            {!!ask.data?.sources?.length && (
              <ul className="mt-3 space-y-1">
                {ask.data.sources.map((s) => <li key={`${s.entity}-${s.id}`}><Link className="text-accent hover:underline" to={s.href}>{s.display}</Link> · {s.entity} · {s.id}</li>)}
              </ul>
            )}
          </article>
        )}
      </section>
      <section className="card space-y-2 p-4" data-testid="pmo-command-pending-executions">
        <h2 className="font-bold">{t('pmoCore.pending_executions')}: {(pendingExec.data ?? []).length}</h2>
        <Link className="btn" to="/pmo/gates">{t('pmoCore.open_gates')}</Link>
      </section>
    </main>
  );
}
