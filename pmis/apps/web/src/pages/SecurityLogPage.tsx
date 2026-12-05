import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { isAdmin } from '@/lib/perm';
import { SecurityLog } from '@/pages/SecurityLog';
import { SecurityAlerts } from '@/pages/logs/SecurityAlerts';

/**
 * FINAL-N2a item 2: the Security log and the security alerts are one page with two tabs (`?tab=alerts`). Each tab is the screen it was before, with the same
 * rights: the log for whoever could open it, the alerts tab only where the alerts entry was shown (System Admin). `/admin/logs/alerts` redirects here.
 */
export function SecurityLogPage() {
  const { t } = useTranslation();
  const me = useMe(true);
  const [sp, setSp] = useSearchParams();
  const canAlerts = isAdmin(me.data);
  const tab = sp.get('tab') === 'alerts' && canAlerts ? 'alerts' : 'log';
  const pick = (k: 'log' | 'alerts') => setSp(k === 'alerts' ? { tab: 'alerts' } : {}, { replace: true });
  return (
    <div className="space-y-3" data-testid="page-security-tabs">
      {canAlerts && (
        <div role="tablist" aria-label={t('securityTabs.label')} className="flex gap-1 border-b border-line">
          {(['log', 'alerts'] as const).map((k) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} data-testid={`security-tab-${k}`} onClick={() => pick(k)}
              className={`px-3 py-1.5 text-sm ${tab === k ? 'border-b-2 border-accent font-semibold' : 'text-mute'}`}>{t(k === 'log' ? 'nav.admin.security_log' : 'nav.logs.alerts')}</button>
          ))}
        </div>
      )}
      {tab === 'alerts' ? <SecurityAlerts /> : <SecurityLog />}
    </div>
  );
}
