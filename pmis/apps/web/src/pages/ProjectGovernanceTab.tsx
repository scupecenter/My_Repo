import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';

interface Effective {
  project_board_mode: string | null;
  ccb_mode: string | null;
  fallback_authority: string | null;
  hide_disabled_modules_in_ui: boolean | null;
  source_map: Record<string, string>;
}
interface Decision { id: string; origin_kind: string; decision: string; reason: string | null; decided_at: string }

/**
 * Project governance tab (97032): hides the Project Board when the
 * effective policy turns it off, shows the unified Project Board / CCB
 * badge when the board acts as CCB, marks inherited vs customized
 * values, and lists the unified decisions inbox. It does not rebuild
 * PmoControl / pmoFeatureBoards (owned by #4543).
 */
export function ProjectGovernanceTab({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const q = useQuery({
    queryKey: ['project-governance', projectId],
    queryFn: () => api.get<Effective>(`/projects/${projectId}/governance/effective`),
  });
  const decisions = useQuery({
    queryKey: ['governance-decisions', projectId],
    queryFn: () => api.get<Decision[]>(`/governance/decisions/unified?project_id=${projectId}`),
  });
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="project-governance-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="project-governance-loading" />;
  const off = q.data.project_board_mode === 'off';
  if (off && q.data.hide_disabled_modules_in_ui) {
    return (
      <section className="card space-y-2 p-4" data-testid="project-governance-hidden">
        <p className="text-sm">{t('governanceTailoring.board_hidden')}</p>
        <Link className="text-sm underline" to="/admin/settings/alerts/governance-tailoring">
          {t('governanceTailoring.reenable')}
        </Link>
      </section>
    );
  }
  return (
    <section className="card space-y-3 p-4" data-testid="project-governance-tab">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-bold">{t('governanceTailoring.title')}</h2>
        {q.data.ccb_mode === 'project_board' && (
          <span className="rounded border border-line px-2 py-0.5 text-xs" data-testid="project-governance-acting-as-ccb">
            {t('governanceTailoring.acting_as_ccb')}
          </span>
        )}
        <span className="rounded border border-line px-2 py-0.5 text-xs" data-testid="project-governance-source">
          {q.data.source_map?.project_board_mode === 'project'
            ? t('governanceTailoring.customized')
            : `${t('governanceTailoring.inherited')} (${q.data.source_map?.project_board_mode ?? 'org'})`}
        </span>
      </div>
      <p className="text-sm" data-testid="project-governance-summary">
        {t('governanceTailoring.project_board_mode')}: {q.data.project_board_mode ?? '—'} ·{' '}
        {t('governanceTailoring.ccb_mode')}: {q.data.ccb_mode ?? '—'} ·{' '}
        {t('governanceTailoring.fallback')}: {q.data.fallback_authority ?? '—'}
      </p>
      <h3 className="font-semibold">{t('governanceTailoring.decisions')}</h3>
      <ul className="space-y-1 text-sm" data-testid="project-governance-decisions">
        {(decisions.data ?? []).map((d) => (
          <li key={d.id}>{d.origin_kind} · {d.decision} · {d.decided_at}{d.reason ? ` — ${d.reason}` : ''}</li>
        ))}
      </ul>
    </section>
  );
}
