import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProgramDashboard, useProgramsPortfolio } from '@/api/programs';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';

/**
 * MRG-05 leadership portfolio screen (dashboard scope of #4484 on the
 * #4546 core): the caller's programmes beside their projects, totals
 * counting every project once (double_count 0 from the door). Opening a
 * programme shows only its projects, status mix, target benefits and
 * steering escalations; a programme outside the caller's scope is never
 * listed. Arabic/English through the programs i18n namespace.
 */
export function ProgramsPortfolio() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar');
  const q = useProgramsPortfolio();
  const [openId, setOpenId] = useState<string | null>(null);
  const detail = useProgramDashboard(openId);
  if (q.isLoading) return <LoadingSkeleton testid="programs-portfolio-loading" />;
  if (q.isError || !q.data) return <ErrorState onRetry={() => void q.refetch()} testid="programs-portfolio-error" />;
  const d = q.data;
  const name = (n: { name_en: string; name_ar: string | null }) => (ar && n.name_ar) || n.name_en;
  return (
    <div className="space-y-4">
      <PageHeader title={t('programs.portfolio_title')} subtitle={t('programs.portfolio_subtitle')} />
      <section className="card p-3.5" data-testid="programs-totals">
        <h2 className="text-base font-semibold">{t('programs.totals')}</h2>
        <p>{t('programs.totals_line', {
          programmes: d.totals.programme_count,
          projects: d.totals.project_count,
          double: d.totals.double_count,
        })}</p>
      </section>
      {d.programmes.length === 0
        ? <EmptyState title={t('programs.none')} testid="programs-portfolio-empty" />
        : (
          <div className="grid gap-3.5 lg:grid-cols-2 xl:grid-cols-3" data-testid="programs-grid">
            {d.programmes.map((p) => (
              <article key={p.id} className="card p-3.5" data-testid={`program-${p.code}`}>
                <h3 className="font-semibold">{p.code} — {name(p)}</h3>
                <p className="text-sm">{t('programs.status')}: {p.status}</p>
                <p className="text-sm">{t('programs.my_role')}: {p.my_role ?? '—'}</p>
                <p className="text-sm">{t('programs.projects')}: {
                  d.links.filter((l) => l.programme_id === p.id).length}</p>
                <button type="button" className="btn mt-2"
                  onClick={() => setOpenId(openId === p.id ? null : p.id)}>
                  {t('programs.open_dashboard')}
                </button>
                {openId === p.id && detail.data && (
                  <div className="mt-2 text-sm" data-testid="program-dashboard-detail">
                    <p>{t('programs.target_benefits')}: {detail.data.target_benefit_count}</p>
                    <p>{t('programs.escalations')}: {detail.data.escalations.length}</p>
                    <ul>
                      {Object.entries(detail.data.projects_by_status).map(([s, n]) => (
                        <li key={s}>{s}: {n}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
    </div>
  );
}
