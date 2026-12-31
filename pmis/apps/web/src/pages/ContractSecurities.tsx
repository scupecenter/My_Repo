import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';

interface ExpiringSecurity {
  id: string; contract_ref: string; kind: string; issuer: string | null;
  number: string | null; amount: number; currency: string;
  valid_to: string; days_to_expiry: number; letter_due: number; state: string;
}

/**
 * FEAT-14 contract securities screen: the "Expiring securities" card
 * (60/30-day extension letters) over every contract; per-contract tab
 * data comes from GET /contracts/:id/securities and the advance gate
 * from POST /contracts/:id/securities/check. Required kinds and cover
 * percent live in Settings (contracts.securities). Arabic/English
 * through the contractSecurities namespace.
 */
export function ContractSecurities() {
  const { t } = useTranslation();
  const q = useQuery({
    queryKey: ['contracts', 'securities', 'expiring'],
    queryFn: () => api.get<{ within_days: number; items: ExpiringSecurity[] }>(
      '/contracts/securities/expiring?days=60'),
  });
  if (q.isLoading) return <LoadingSkeleton testid="contract-securities-loading" />;
  if (q.isError || !q.data) {
    return <ErrorState onRetry={() => void q.refetch()} testid="contract-securities-error" />;
  }
  const items = q.data.items;
  return (
    <div className="space-y-4">
      <PageHeader title={t('contractSecurities.title')}
        subtitle={t('contractSecurities.subtitle')} />
      <section className="card p-3.5" data-testid="expiring-securities">
        <h2 className="text-base font-semibold">{t('contractSecurities.expiring')}</h2>
        {items.length === 0
          ? <EmptyState title={t('contractSecurities.none')} testid="expiring-empty" />
          : items.map((s) => (
            <article key={s.id} className="mt-2" data-testid={`security-${s.id}`}>
              <h3 className="font-semibold">
                {s.contract_ref} — {t(`contractSecurities.kind_${s.kind}`)}
              </h3>
              <p className="text-sm">
                {s.issuer ?? '—'} · {s.number ?? '—'} ·{' '}
                {Number(s.amount).toLocaleString()} {s.currency} · {s.state}
              </p>
              <p className="text-sm">
                {t('contractSecurities.expires')}: {s.valid_to} ({s.days_to_expiry}{' '}
                {t('contractSecurities.days')}) ·{' '}
                {t('contractSecurities.letter', { days: s.letter_due })}
              </p>
            </article>
          ))}
      </section>
    </div>
  );
}
