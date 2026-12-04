import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useAutomationOverview } from '@/api/automationOverview';
import { QueryFallback } from '@/components/States';
import { fmtDateTime } from '@/lib/time';

/**
 * Settings, Alerts, Automation overview (WH-29, contract 0.15.1514): the read-only, derived list of every automatic
 * switch — the scheduler ticks, the export timer and its skip notices, the dashboard snapshot, the pm draft timer and
 * its notices, and the daily-plan copy option. Each row shows the state, the last run and a link to the screen that
 * owns the switch. Nothing here switches anything.
 */
export function AutomationOverview() {
  const { t } = useTranslation();
  const q = useAutomationOverview();
  if (!q.data) return <section className="card p-4" data-testid="page-automation-overview"><QueryFallback queries={[q]} testid="ao-loading" /></section>;
  return (
    <section className="card space-y-3 p-4" data-testid="page-automation-overview">
      <h2 className="text-lg font-bold">{t('settings.section_alerts_automation_overview')}</h2>
      <p className="text-sm text-mute">{t('autoOverview.hint')}</p>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-line text-start text-mute">
            <th className="py-1 text-start font-medium">{t('autoOverview.col_switch')}</th>
            <th className="py-1 text-start font-medium">{t('autoOverview.col_state')}</th>
            <th className="py-1 text-start font-medium">{t('autoOverview.col_detail')}</th>
            <th className="py-1 text-start font-medium">{t('autoOverview.col_last')}</th>
            <th className="py-1 text-start font-medium">{t('autoOverview.col_screen')}</th>
          </tr>
        </thead>
        <tbody>
          {q.data.items.map((it) => (
            <tr key={it.key} className="border-b border-line" data-testid={`ao-row-${it.key}`}>
              <td className="py-1 font-medium">{it.name_en}{it.name_ar ? ` / ${it.name_ar}` : ''}</td>
              <td className="py-1"><span className={`chip ${it.state === 'on' ? 'border border-okInk text-okInk' : 'border border-line text-mute'}`} data-testid={`ao-state-${it.key}`}>{t(`autoOverview.state_${it.state}`)}</span></td>
              <td className="py-1 text-mute">{it.detail}{it.last_result ? ` — ${it.last_result}` : ''}</td>
              <td className="py-1 text-mute">{it.last_run_at ? fmtDateTime(it.last_run_at) : t('autoOverview.never')}</td>
              <td className="py-1"><Link className="text-accentInk underline" to={it.link} data-testid={`ao-link-${it.key}`}>{t('autoOverview.open')}</Link></td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
