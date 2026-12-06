import { useTranslation } from 'react-i18next';
import { useRegisterComments, useSubTasks } from '@/api/x';
import { fmtDate } from '@/lib/time';

const MAX_COMMENTS = 3;

/**
 * The inline expansion of a register row (Tables): the sub-tasks of the record with their state, and its last comments, read only. A line
 * opens nothing here; the record drawer stays the place to edit. A global record (no region) takes no sub-tasks, so only comments show.
 */
export function RowPeek({ registerKey, recordId, entityId, hasRegion }: { registerKey: string; recordId: string; entityId?: string; hasRegion: boolean }) {
  const { t, i18n } = useTranslation();
  const subs = useSubTasks('record', entityId ?? '', hasRegion && !!entityId);
  const comments = useRegisterComments(registerKey, recordId);
  const items = subs.data?.items ?? [];
  const last = [...(comments.data?.items ?? [])].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, MAX_COMMENTS);
  return (
    <div role="region" aria-label={t('peek.label')} data-testid={`row-peek-${recordId}`} className="grid gap-3 border-b border-line bg-card2 px-4 py-2 text-sm sm:grid-cols-2">
      <section data-testid={`row-peek-subtasks-${recordId}`}>
        <h4 className="mb-1 font-semibold">{t('peek.subtasks')}</h4>
        {!hasRegion || !entityId ? <p className="text-mute">{t('subtasks.global')}</p>
          : subs.isLoading ? <p className="text-mute">{t('common.loading')}</p>
          : items.length === 0 ? <p className="text-mute">{t('subtasks.empty')}</p>
          : <ul className="grid gap-0.5">{items.map((s) => <li key={s.id} className="flex items-center gap-2"><span className="chip bg-card text-xs">{t(`subtasks.state_${s.state}`)}</span><span className="truncate">{s.title}</span><span className="ms-auto text-mute">{s.progress}%</span></li>)}</ul>}
      </section>
      <section data-testid={`row-peek-comments-${recordId}`}>
        <h4 className="mb-1 font-semibold">{t('peek.comments')}</h4>
        {comments.isLoading ? <p className="text-mute">{t('common.loading')}</p>
          : last.length === 0 ? <p className="text-mute">{t('peek.no_comments')}</p>
          : <ul className="grid gap-0.5">{last.map((c) => <li key={c.id} className="truncate"><b>{c.author.display_name}</b> <span className="text-mute">{fmtDate(c.created_at, i18n.language)}</span>: {c.body}</li>)}</ul>}
      </section>
    </div>
  );
}
