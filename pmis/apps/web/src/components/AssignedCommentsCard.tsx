import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAssignedComments, useAssignmentDone } from '@/api/x';

/**
 * FT-38 (0.15.4286): my assigned comments (action items) on My Work, and the ones I assigned. Open by default, soonest due date first, overdue marked. Shown only
 * when there is something to show. Marking done is the same door as in the comment thread.
 */
export function AssignedCommentsCard() {
  const { t } = useTranslation();
  const [scope, setScope] = useState<'mine' | 'by_me'>('mine');
  const [status, setStatus] = useState<'open' | 'done' | 'all'>('open');
  const mine = useAssignedComments('mine', 'open');
  const q = useAssignedComments(scope, status);
  const done = useAssignmentDone();
  const items = q.data?.items ?? [];
  if (!(mine.data?.items.length || items.length || scope !== 'mine' || status !== 'open')) return null;
  return (
    <section className="card mb-3 space-y-2 p-3" data-testid="assigned-comments-card" aria-label={t('assignedc.card_title')}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold">{t('assignedc.card_title')}</h2>
        <select className="input w-auto py-1 text-xs" data-testid="assigned-scope" aria-label={t('assignedc.card_title')} value={scope} onChange={(e) => setScope(e.target.value as 'mine' | 'by_me')}>
          <option value="mine">{t('assignedc.scope_mine')}</option><option value="by_me">{t('assignedc.scope_by_me')}</option>
        </select>
        <select className="input w-auto py-1 text-xs" data-testid="assigned-status" aria-label={t('assignedc.status_open')} value={status} onChange={(e) => setStatus(e.target.value as 'open' | 'done' | 'all')}>
          <option value="open">{t('assignedc.status_open')}</option><option value="done">{t('assignedc.status_done')}</option><option value="all">{t('assignedc.status_all')}</option>
        </select>
      </div>
      {!items.length && <p className="text-sm text-mute" data-testid="assigned-empty">{t('assignedc.none')}</p>}
      <ul className="space-y-1 text-sm">
        {items.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-2 rounded-md bg-card2 p-2" data-testid={`assigned-item-${c.id}`}>
            <span className="min-w-0 flex-1 truncate">{c.body}</span>
            {c.due_on && <span className="chip bg-openBg text-openInk">{t('assignedc.due_on', { date: c.due_on })}</span>}
            {c.overdue && <span className="chip bg-lateBg text-lateInk" data-testid={`assigned-overdue-${c.id}`}>{t('assignedc.overdue')}</span>}
            <button type="button" className="btn text-xs" data-testid={`assigned-done-${c.id}`} disabled={done.isPending}
              onClick={() => done.mutate({ commentId: c.id, done: !c.done_at, reason: t(c.done_at ? 'comment.assignment_reason_reopen' : 'comment.assignment_reason_done') })}>
              {c.done_at ? t('comment.assignment_reopen') : t('comment.assignment_mark_done')}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
