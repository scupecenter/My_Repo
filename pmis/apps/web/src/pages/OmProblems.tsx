import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';

interface OmProblem {
  id: string; code: string; title: string; state: string;
  known_error: boolean; workaround: string | null; tickets: string[];
}
interface OmMajor {
  id: string; ticket_ref: string; state: string; declared_at: string;
  bridge_link: string | null;
  updates: { id: string; body: string; created_at: string }[];
}
interface NetworkChange {
  id: string; code: string; title: string; kind: string; risk: string;
  state: string; window_start: string; window_end: string;
  rollback: string | null;
}
interface OmProblemsData {
  problems: OmProblem[]; major_incidents: OmMajor[]; changes: NetworkChange[];
}

/**
 * FEAT-15 O&M screen: Problems (repeated cause, known error, workaround),
 * Major incidents with their live timeline, and network Changes with
 * their windows and rollback. Data comes from the definer doors of
 * 202612312351; thresholds and the on-call list live in Settings
 * (om.problem_change). Arabic/English through the omProblems namespace.
 */
export function OmProblems() {
  const { t } = useTranslation();
  const q = useQuery({
    queryKey: ['om', 'problems'],
    queryFn: () => api.get<OmProblemsData>('/om/problems'),
  });
  if (q.isLoading) return <LoadingSkeleton testid="om-problems-loading" />;
  if (q.isError || !q.data) {
    return <ErrorState onRetry={() => void q.refetch()} testid="om-problems-error" />;
  }
  const d = q.data;
  return (
    <div className="space-y-4">
      <PageHeader title={t('omProblems.title')} subtitle={t('omProblems.subtitle')} />
      <section className="card p-3.5" data-testid="om-problems-list">
        <h2 className="text-base font-semibold">{t('omProblems.problems')}</h2>
        {d.problems.length === 0
          ? <EmptyState title={t('omProblems.none')} testid="om-problems-empty" />
          : d.problems.map((p) => (
            <article key={p.id} className="mt-2" data-testid={`problem-${p.code}`}>
              <h3 className="font-semibold">{p.code} — {p.title}</h3>
              <p className="text-sm">
                {t('omProblems.state')}: {p.state}
                {p.known_error ? ` · ${t('omProblems.known_error')}` : ''}
                {' · '}{t('omProblems.tickets')}: {p.tickets.join(', ') || '—'}
              </p>
              {p.workaround && (
                <p className="text-sm">{t('omProblems.workaround')}: {p.workaround}</p>
              )}
            </article>
          ))}
      </section>
      <section className="card p-3.5" data-testid="om-major-list">
        <h2 className="text-base font-semibold">{t('omProblems.major')}</h2>
        {d.major_incidents.length === 0
          ? <EmptyState title={t('omProblems.none')} testid="om-major-empty" />
          : d.major_incidents.map((m) => (
            <article key={m.id} className="mt-2" data-testid={`major-${m.ticket_ref}`}>
              <h3 className="font-semibold">{m.ticket_ref} — {m.state}</h3>
              <ol className="text-sm">
                {m.updates.map((u) => (
                  <li key={u.id}>{new Date(u.created_at).toLocaleString()} — {u.body}</li>
                ))}
              </ol>
            </article>
          ))}
      </section>
      <section className="card p-3.5" data-testid="om-changes-list">
        <h2 className="text-base font-semibold">{t('omProblems.changes')}</h2>
        {d.changes.length === 0
          ? <EmptyState title={t('omProblems.none')} testid="om-changes-empty" />
          : d.changes.map((c) => (
            <article key={c.id} className="mt-2" data-testid={`change-${c.code}`}>
              <h3 className="font-semibold">{c.code} — {c.title}</h3>
              <p className="text-sm">
                {c.kind} · {t('omProblems.risk')}: {c.risk} · {c.state} ·{' '}
                {new Date(c.window_start).toLocaleString()} →{' '}
                {new Date(c.window_end).toLocaleString()}
              </p>
              <p className="text-sm">
                {t('omProblems.rollback')}: {c.rollback ?? t('omProblems.no_rollback')}
              </p>
            </article>
          ))}
      </section>
    </div>
  );
}
