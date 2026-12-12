import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { DRIVING_DOORS, ENGINE_DOOR_ROUTES, orchestrationCountsReconcile, useEngineCatalogue } from '@/api/enginesCatalogue';
import { useMe } from '@/api/hooks';
import { QueryFallback } from '@/components/States';
import { fmtDateTime } from '@/lib/time';
import { useJobRuns } from '@/api/logs';

/**
 * Settings > Alerts > Orchestration (admin.settings view only): the ONE registry of every engine over
 * GET /engines/catalogue — layer (PMIS/PMO/both), triggers, links, the complete-settings door, scheduler
 * codes and live health, with the driving doors (event intake, flows, scheduler, PMO ticks) linked.
 * Read-only by design: nothing is activated here. Activation stays in each engine's own settings door
 * (full settings, OFF defaults, admin only chooses/activates/adds data) and in `job_registry`.
 * The server omits the orchestration section without `view` on admin.settings; this screen mirrors that gate.
 */
export function Orchestration() {
  const { t, i18n } = useTranslation();
  const me = useMe(true);
  const allowed = !!me.data && (me.data.is_system_admin || me.data.effective.nav.includes('admin.settings'));
  const catalogue = useEngineCatalogue(allowed);
  const [q, setQ] = useState('');
  if (!me.data) return <section className="card p-4" data-testid="page-orchestration"><QueryFallback queries={[me]} testid="orch-loading" /></section>;
  if (!allowed) return <p className="card p-4 text-mute" data-testid="orch-blocked">{t('engines.orchestration.blocked')}</p>;
  if (!catalogue.data) return <section className="card p-4" data-testid="page-orchestration"><QueryFallback queries={[catalogue]} testid="orch-loading" /></section>;
  const o = catalogue.data.orchestration;
  if (!o) return <p className="card p-4 text-mute" data-testid="orch-blocked">{t('engines.orchestration.blocked')}</p>;
  const needle = q.trim().toLowerCase();
  const rows = o.engines.filter((e) => !needle || [e.key, e.layer, e.health, e.carrier, ...e.triggers, ...e.links, ...e.job_codes].join(' ').toLowerCase().includes(needle));
  const settings = o.automation_settings && typeof o.automation_settings === 'object'
    ? Object.entries(o.automation_settings as Record<string, unknown>).filter(([, v]) => v === null || ['string', 'number', 'boolean'].includes(typeof v))
    : [];
  return (
    <section className="space-y-4" data-testid="page-orchestration">
      <header className="card space-y-1 p-4">
        <h2 className="text-lg font-bold">{t('engines.orchestration.title')}</h2>
        <p className="text-sm text-mute">{t('engines.orchestration.note')}</p>
        <p className="text-sm" data-testid="orch-counts">
          {t('engines.orchestration.total', { count: o.engine_count })}
          {' · '}{t('engines.orchestration.layer_both')}: {o.layers.both}
          {' · '}{t('engines.orchestration.layer_pmo')}: {o.layers.pmo}
          {' · '}{t('engines.orchestration.layer_pmis')}: {o.layers.pmis}
          {Object.entries(o.health_counts).map(([h, n]) => <span key={h}>{' · '}{t(`engines.orchestration.health_${h}`, { defaultValue: h })}: {n}</span>)}
        </p>
        {orchestrationCountsReconcile(o)
          ? <p className="text-xs text-mute" data-testid="orch-counts-ok">{t('engines.orchestration.counts_ok')}</p>
          : <p className="text-xs text-danger" role="alert" data-testid="orch-counts-mismatch">{t('engines.orchestration.counts_mismatch')}</p>}
        {o.registry_errors.length > 0 && <p className="text-xs text-danger" role="alert" data-testid="orch-registry-errors">{o.registry_errors.join(', ')}</p>}
      </header>

      <div className="card space-y-3 p-4">
        <h3 className="font-semibold">{t('engines.orchestration.driving')}</h3>
        <ul className="grid gap-3 md:grid-cols-2">
          {DRIVING_DOORS.map((d) => (
            <li key={d.key} className="rounded-lg border border-line p-3" data-testid={`orch-driving-${d.key}`}>
              <p className="text-sm font-semibold">{t(`engines.orchestration.driving_${d.key}`)}</p>
              <p className="mt-1 text-xs text-mute">{o.driving[d.key] ?? ''}</p>
              {d.key === 'flows' && <p className="mt-1 text-xs" data-testid="orch-flows-present">{t(o.automation_flows_present ? 'engines.orchestration.present' : 'engines.orchestration.absent')}</p>}
              {d.key === 'pmo_ticks' && <p className="mt-1 text-xs" data-testid="orch-ticks-present">{t(o.pmo_ticks_present ? 'engines.orchestration.present' : 'engines.orchestration.absent')}</p>}
              <Link className="btn mt-2 px-2 py-1 text-xs" to={d.to} data-testid={`orch-driving-open-${d.key}`}>{t('engines.orchestration.open_door')}</Link>
            </li>
          ))}
          <li className="rounded-lg border border-dashed border-line p-3" data-testid="orch-driving-activation">
            <p className="text-sm font-semibold">{t('engines.orchestration.driving_activation')}</p>
            <p className="mt-1 text-xs text-mute">{o.driving.activation ?? t('engines.orchestration.activation_note')}</p>
            {settings.length > 0 && (
              <p className="mt-1 text-xs" data-testid="orch-automation-settings">
                {t('engines.orchestration.automation_settings')}: {settings.map(([k, v]) => `${k}=${String(v)}`).join(' · ')}
              </p>
            )}
          </li>
        </ul>
      </div>

      <div className="card space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">{t('engines.orchestration.engines')}</h3>
          <input className="input max-w-xs" type="search" value={q} onChange={(e) => setQ(e.target.value)}
            placeholder={t('engines.orchestration.search')} aria-label={t('engines.orchestration.search')} data-testid="orch-search" />
        </div>
        {rows.length === 0 && <p className="text-sm text-mute" data-testid="orch-no-match">{t('engines.orchestration.no_match')}</p>}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-mute">
              <th className="p-1 text-start">{t('engines.orchestration.col_engine')}</th>
              <th className="p-1 text-start">{t('engines.orchestration.col_layer')}</th>
              <th className="p-1 text-start">{t('engines.orchestration.col_health')}</th>
              <th className="p-1 text-start">{t('engines.orchestration.col_triggers')}</th>
              <th className="p-1 text-start">{t('engines.orchestration.col_links')}</th>
              <th className="p-1 text-start">{t('engines.orchestration.col_door')}</th>
              <th className="p-1 text-start">{t('engines.orchestration.col_jobs')}</th>
            </tr></thead>
            <tbody>
              {rows.map((e) => {
                const door = ENGINE_DOOR_ROUTES[e.key];
                return (
                  <tr key={e.key} className="border-t border-line align-top" data-testid={`orch-engine-${e.key}`}>
                    <td className="p-1"><span className="font-mono text-xs">{e.key}</span><span className="block text-xs text-mute">{e.carrier}</span></td>
                    <td className="p-1">{t(`engines.orchestration.layer_${e.layer}`)}</td>
                    <td className="p-1"><span className={`rounded px-1.5 py-0.5 text-xs ${e.health === 'ok' ? 'bg-accent/10 text-accent' : e.health === 'error' ? 'bg-danger/10 text-danger' : 'bg-card2 text-mute'}`}>{t(`engines.orchestration.health_${e.health}`, { defaultValue: e.health })}</span></td>
                    <td className="p-1 font-mono text-xs">{e.triggers.join(', ')}</td>
                    <td className="p-1 font-mono text-xs">{e.links.join(', ')}</td>
                    <td className="p-1 text-xs">{e.settings_door}{door && <> <Link className="underline" to={door} data-testid={`orch-door-${e.key}`}>{t('engines.orchestration.open_door')}</Link></>}</td>
                    <td className="p-1 text-xs">
                      {e.jobs.length === 0 ? <span className="text-mute">{t('engines.orchestration.no_jobs')}</span> : e.jobs.map((j) => (
                        <span key={j.code} className="block" data-testid={`orch-job-${e.key}-${j.code}`}>
                          <span className="font-mono">{j.code}</span>
                          {' · '}{j.registered === false ? t('engines.orchestration.job_not_registered') : j.is_active ? t('engines.orchestration.job_active') : t('engines.orchestration.job_off')}
                          {j.cadence ? ` · ${j.cadence}` : ''}
                          {' · '}{j.last_run_at ? t('engines.orchestration.last_run', { at: fmtDateTime(j.last_run_at, i18n.language) }) : t('engines.orchestration.never_run')}
                          {j.last_error ? ` · ${t('engines.orchestration.last_error')}` : ''}
                        </span>
                      ))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
          <OrchestrationHistory />
    </section>
  );
}

/**
 * Orchestration run history + dead-letter view: the latest scheduler runs (job_runs) with
 * failed runs grouped as the dead-letter list, so an admin sees what failed, when and why,
 * and can open the full job-runs page to retry through the scheduler registry. Read-only here;
 * replay goes through the owning engine door with its dedupe key, never a blind re-run.
 */
function OrchestrationHistory() {
  const { t, i18n } = useTranslation();
  const q = useJobRuns();
  const items = q.items ?? [];
  const failed = items.filter((j) => j.outcome === 'failed');
  return (
    <div className="card space-y-3 p-4" data-testid="orch-history">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{t('orchHistorySet.title')}</h3>
        <Link className="btn px-2 py-1 text-xs" to="/admin/logs/job-runs" data-testid="orch-history-open">{t('orchHistorySet.open_full')}</Link>
      </div>
      <p className="text-sm text-mute">{t('orchHistorySet.note')}</p>
      <p className="text-sm" data-testid="orch-history-counts">
        {t('orchHistorySet.counts', { total: items.length, failed: failed.length })}
      </p>
      {failed.length > 0 && (
        <div data-testid="orch-dead-letter">
          <h4 className="font-semibold">{t('orchHistorySet.dead_letter')}</h4>
          <ul className="mt-1 space-y-1 text-sm">
            {failed.slice(0, 20).map((j) => (
              <li key={j.id} className="rounded border border-line p-2" data-testid={`orch-dead-${j.id}`}>
                <span className="mono text-xs" dir="ltr">{j.name}</span>
                {' · '}{fmtDateTime(j.started_at, i18n.language)}
                {j.error ? <span className="block text-xs text-danger">{j.error}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      )}
      <ul className="space-y-1 text-sm" data-testid="orch-history-list">
        {items.slice(0, 20).map((j) => (
          <li key={j.id} className="flex flex-wrap gap-2" data-testid={`orch-run-${j.id}`}>
            <span className="mono text-xs" dir="ltr">{j.name}</span>
            <span>{t(`orchHistorySet.outcome_${j.outcome}`, { defaultValue: j.outcome })}</span>
            <span className="text-mute">{fmtDateTime(j.started_at, i18n.language)}</span>
          </li>
        ))}
      </ul>
      {q.hasNextPage && (
        <button type="button" className="btn px-2 py-1 text-xs" data-testid="orch-history-more" onClick={() => void q.fetchNextPage()}>
          {t('orchHistorySet.more')}
        </button>
      )}
    </div>
  );
}
