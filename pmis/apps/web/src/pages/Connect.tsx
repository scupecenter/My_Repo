import { CalendarDays, Mail, MessagesSquare, Phone, UserCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { NavLink, useParams } from 'react-router-dom';
import { Messages } from './Messages';

/**
 * Connect (the 2026-12-02 communication program): one home for internal communication.
 * A tab shows only when its module is enabled; M1 brings Chat (open messaging), the rest join with their modules.
 */
export function Connect() {
  const { t } = useTranslation();
  const { threadId } = useParams();
  const tabs = [
    { key: 'chat', to: '/connect/chat', icon: MessagesSquare, on: true },
    { key: 'mail', to: '/connect/mail', icon: Mail, on: false },
    { key: 'meetings', to: '/connect/meetings', icon: CalendarDays, on: false },
    { key: 'calls', to: '/connect/calls', icon: Phone, on: false },
    { key: 'attendance', to: '/connect/attendance', icon: UserCheck, on: false },
  ] as const;
  return (
    <div data-testid="page-connect">
      <nav className="mb-3 flex flex-wrap gap-1 border-b border-line" aria-label={t('connect.title')} data-testid="connect-tabs">
        {tabs.filter((x) => x.on).map((x) => (
          <NavLink key={x.key} to={threadId && x.key === 'chat' ? `/connect/chat/${threadId}` : x.to} end={x.key === 'chat'} data-testid={`connect-tab-${x.key}`}
            className={({ isActive }) => `flex items-center gap-1 border-b-2 px-3 py-2 text-sm font-semibold ${isActive ? 'border-accent text-ink' : 'border-transparent text-mute hover:text-ink'}`}>
            <x.icon size={14} />{t(`connect.${x.key}`)}
          </NavLink>
        ))}
      </nav>
      <Messages />
    </div>
  );
}
