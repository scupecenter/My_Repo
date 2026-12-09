import { MessageSquareReply } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useCommentsNeedingReply } from '@/api/x';
import type { CommentNeedingReply } from '@/api/types';

const href = (c: CommentNeedingReply) =>
  c.task_id && c.site_id ? `/sites/${c.site_id}?task=${c.task_id}` : c.register_key && c.entity_id ? `/registers/${c.register_key}?record=${c.entity_id}` : null;

/**
 * R2-11: the comments that @mention the signed-in person and still wait for a reply. A comment leaves the list when the person replies in the thread,
 * reacts to it, or it is marked resolved. The window (days) is a Setting. Shows nothing when the list is empty.
 */
export function NeedsReplyCard() {
  const { t } = useTranslation();
  const q = useCommentsNeedingReply();
  const items = q.data ?? [];
  if (items.length === 0) return null;
  return (
    <section className="card space-y-1 p-3" data-testid="needs-reply-card" aria-label={t('comment.needs_reply_title')}>
      <h2 className="flex items-center gap-1 text-sm font-bold"><MessageSquareReply size={14} aria-hidden />{t('comment.needs_reply_title')}<span className="chip bg-lateBg text-lateInk" data-testid="needs-reply-count">{items.length}</span></h2>
      <ul className="divide-y divide-line text-sm">
        {items.slice(0, 10).map((c) => {
          const to = href(c);
          return (
            <li key={c.comment_id} className="flex items-center gap-2 py-1" data-testid={`needs-reply-${c.comment_id}`}>
              <b className="shrink-0">{c.author.display_name}</b>
              <span className="min-w-0 flex-1 truncate text-mute">{c.body}</span>
              {to && <Link to={to} className="shrink-0 underline">{t('comment.needs_reply_open')}</Link>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
