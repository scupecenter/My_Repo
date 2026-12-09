import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Flag } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { api } from '@/api/client';
import { useMilestones, type MilestoneItem } from '@/api/milestones';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';

/**
 * FT-12: the milestone rollup — every user-flagged task and register record,
 * soonest first, outside the site workflow. A row can be unmarked here when
 * the caller may edit it; marking happens in the task and record drawers.
 */
export function Milestones() {
  const { t } = useTranslation();
  const q = useMilestones();
  const qc = useQueryClient();
  const unmark = useMutation({
    mutationFn: (m: MilestoneItem) => m.kind === 'task'
      ? api.patch(`/tasks/${m.id}/milestone`, { body: { is_milestone: false } })
      : api.patch(`/registers/${m.code}/records/${m.entity_id}/milestone`, { body: { is_milestone: false } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['milestones'] }),
  });
  if (q.isLoading) return <LoadingSkeleton testid="milestones-loading" />;
  if (q.isError || !q.data) return <ErrorState onRetry={() => void q.refetch()} testid="milestones-error" />;
  const items = q.data;
  return (
    <div className="space-y-4">
      <PageHeader title={t('milestones.title')} subtitle={t('milestones.subtitle')} />
      {!items.length ? <EmptyState testid="milestones-empty" title={t('milestones.empty')} /> : (
        <table className="card w-full text-sm" data-testid="milestones-table">
          <thead><tr className="text-start text-mute"><th className="p-2 text-start font-semibold">{t('milestones.item')}</th><th className="text-start font-semibold">{t('milestones.site')}</th><th className="text-start font-semibold">{t('milestones.date')}</th><th className="text-start font-semibold">{t('common.state')}</th><th /></tr></thead>
          <tbody>
            {items.map((m) => (
              <tr key={`${m.kind}-${m.id}`} data-testid={`milestone-row-${m.id}`} className="border-t border-line">
                <td className="p-2"><Link to={m.link} className="font-semibold underline"><span className="chip bg-card2">{m.kind === 'task' ? t('milestones.task') : t('milestones.record')}</span> {m.title}</Link><div className="mono text-xs text-mute">{m.code}</div></td>
                <td>{m.site_name ?? '—'}</td>
                <td className="mono">{m.date ?? '—'}</td>
                <td>{m.state}</td>
                <td className="p-2 text-end">{m.can_edit && <button className="btn px-2 py-1 text-xs" data-testid={`milestone-unmark-${m.id}`} disabled={unmark.isPending} onClick={() => unmark.mutate(m)}><Flag size={14} aria-hidden />{t('milestones.unmark')}</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
