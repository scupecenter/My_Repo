import { useTranslation } from 'react-i18next';
import { useUiFeatures } from '@/api/uiFeatures';
import { useSubTasks, type SubTaskKind } from '@/api/x';

/** Derived child progress only. It never writes or substitutes for approval state. */
export function ParentProgress({ kind, parentId, onOpen }: { kind: SubTaskKind; parentId: string; onOpen: () => void }) {
  const { t } = useTranslation();
  const cfg = useUiFeatures().parent_progress;
  const enabled = cfg.enabled && (kind === 'task' ? cfg.tasks : cfg.records) && !!parentId;
  const q = useSubTasks(kind, parentId, enabled);
  if (!enabled) return null;
  if (q.isLoading) return <p role="status" className="text-xs text-mute" data-testid="parent-progress-loading">{t('common.loading')}</p>;
  if (q.isError || !q.data) return <button type="button" className="text-xs underline text-lateInk" data-testid="parent-progress-error" onClick={() => void q.refetch()}>{t('parentProgress.error')}</button>;
  const r = q.data.rollup;
  if (r.total === 0) return <p className="text-xs text-mute" data-testid="parent-progress-empty">{t('parentProgress.empty')}</p>;
  return <button type="button" className="mt-1 flex flex-wrap items-center gap-2 text-xs text-mute" onClick={onOpen} title={t('parentProgress.hint')} data-testid="parent-progress">
    <span>{t('parentProgress.label')}</span><progress max={100} value={r.progress} aria-label={t('parentProgress.label')} className="h-2 w-24" />
    <span>{r.progress}%</span><span>{t('parentProgress.done', { done: r.done, total: r.total })}</span>
  </button>;
}
