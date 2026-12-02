import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useConversationsUnread } from '@/api/msg';

/**
 * U-16: one unread line over the conversation parts that stay separate (messages, announcements, mentions). Shown only when something is unread.
 * Messages and mentions link to their own lists; an announcement is answered in its pop-up, so it is a plain chip.
 */
export function ConversationsStrip() {
  const { t } = useTranslation();
  const q = useConversationsUnread();
  const c = q.data;
  if (!c || c.total === 0) return null;
  return (
    <div role="status" className="mb-2 flex flex-wrap items-center gap-2 text-sm" data-testid="conversations-unread" aria-label={t('conversations.title')}>
      <span className="text-mute">{t('conversations.title')}</span>
      {c.messages > 0 && <Link className="chip bg-card2" data-testid="conversations-messages" to="/messages">{t('conversations.messages', { count: c.messages })}</Link>}
      {c.mentions > 0 && <Link className="chip bg-card2" data-testid="conversations-mentions" to="/inbox?kind=mention">{t('conversations.mentions', { count: c.mentions })}</Link>}
      {c.announcements > 0 && <span className="chip bg-card2" data-testid="conversations-announcements">{t('conversations.announcements', { count: c.announcements })}</span>}
    </div>
  );
}
