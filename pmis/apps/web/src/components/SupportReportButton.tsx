import { useContext } from 'react';
import { QueryClientContext } from '@tanstack/react-query';
import { LifeBuoy } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useSupportConfig } from '@/api/supportCentre';

/**
 * Report-to-support button (items 124-129): shown in the top bar and on error
 * screens only when ticketing is enabled and this caller's role may open a
 * ticket (the API/database decide; 403 otherwise). Carries the current path
 * so the ticket starts with where the problem happened.
 */
export function SupportReportButton({ testid = 'support-report' }: { testid?: string }) {
  // Error screens can render outside the QueryClientProvider (a lazy chunk
  // failure before the shell mounts); the report button is optional there and
  // must never take the error state down with it.
  const qc = useContext(QueryClientContext);
  if (!qc) return null;
  return <SupportReportButtonInner testid={testid} />;
}

function SupportReportButtonInner({ testid }: { testid: string }) {
  const { t } = useTranslation();
  const q = useSupportConfig();
  if (!q.data?.ticketing_enabled || !q.data.can_open_ticket) return null;
  const where = typeof window === 'undefined' ? '' : window.location.pathname;
  return (
    <Link className="btn" data-testid={testid} to={`/admin/settings/security/support-centre?from=${encodeURIComponent(where)}`}
      aria-label={t('supportcentre.report')} title={t('supportcentre.report')}>
      <LifeBuoy size={16} aria-hidden />{t('supportcentre.report')}
    </Link>
  );
}
