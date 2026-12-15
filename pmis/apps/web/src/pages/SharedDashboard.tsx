import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams, useSearchParams } from 'react-router-dom';
import { Link2 } from 'lucide-react';
import { useResolveShareLink } from '@/api/dashboardShares';
import { LoadingSkeleton } from '@/components/States';
import { Dashboard } from './Dashboard';

/** /dashboard/shared/:token — opens the envelope, then renders the normal dashboard with the shared query (the opener's own rights and regions apply). */
export function SharedDashboard() {
  const { t } = useTranslation();
  const { token = '' } = useParams();
  const [, setSp] = useSearchParams();
  const q = useResolveShareLink(token);
  const seeded = useRef(false);
  useEffect(() => {
    if (q.data && !seeded.current) {
      seeded.current = true;
      setSp(new URLSearchParams(q.data.params as Record<string, string>), { replace: true });
    }
  }, [q.data, setSp]);

  if (q.isLoading) return <LoadingSkeleton rows={3} testid="shared-loading" />;
  if (q.isError) {
    const status = (q.error as { status?: number })?.status;
    return (
      <section className="card m-4 max-w-lg p-6 text-center" data-testid="shared-unavailable">
        <Link2 size={28} className="mx-auto text-mute" />
        <h1 className="mt-2 text-lg font-semibold">{status === 410 ? t('dashshare.gone_title') : t('dashshare.missing_title')}</h1>
        <p className="mt-1 text-sm text-mute">{status === 410 ? t('dashshare.gone_body') : t('dashshare.missing_body')}</p>
      </section>
    );
  }
  return (
    <div>
      <div className="mx-4 mt-3 rounded-md border border-line bg-hover px-3 py-2 text-sm" role="note" data-testid="shared-banner">
        {t('dashshare.banner', { label: q.data!.label || t('dashshare.untitled'), name: q.data!.created_by ?? '' })}
      </div>
      <Dashboard />
    </div>
  );
}

