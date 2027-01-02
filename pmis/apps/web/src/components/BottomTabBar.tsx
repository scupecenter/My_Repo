import { Menu } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router-dom';
import { ICONS, type Concept } from '@/lib/icons';
import type { NavItem } from './navItems';

/** One bottom tab, whether it came from the menu or from a role interface. */
export interface BottomTab { key: string; to: string; icon: Concept; labelKey?: string }

/** The screens the bar offers, in order. Only the ones the person's menu already shows are used, so no screen becomes reachable that was not. */
const TAB_KEYS = ['my_work', 'approvals', 'inbox', 'sites'] as const;

/**
 * UX-5: on a phone, the main screens in a bar at the bottom, in reach of a thumb, and a "More" button that opens the usual menu. With `middle` (the one-hand option)
 * the "+" shortcuts sit in the middle of the bar. Layout only: the items come from the menu the person already has.
 */
export function BottomTabBar({ items, tabs: roleTabs, onMore, middle, ask }: { items: NavItem[]; tabs?: BottomTab[]; onMore: () => void; middle?: ReactNode; ask?: ReactNode }) {
  const { t } = useTranslation();
  // A resolved role interface supplies its own ordered tabs (already filtered
  // by role, permission and settings); otherwise the legacy fixed set applies.
  const tabs: BottomTab[] = roleTabs?.length
    ? roleTabs
    : TAB_KEYS.map((k) => items.find((i) => i.key === k)).filter((x): x is NavItem => !!x);
  if (!tabs.length) return null;
  const half = Math.ceil(tabs.length / 2);
  const cell = (n: BottomTab) => {
    const Icon = ICONS[n.icon];
    return (
      <NavLink key={n.key} to={n.to} data-testid={`tabbar-${n.key}`} className={({ isActive }) => `flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs ${isActive ? 'font-bold text-accent' : 'text-mute'}`}>
        <Icon size={20} aria-hidden /><span className="truncate">{t(n.labelKey ?? `nav.${n.key}`)}</span>
      </NavLink>
    );
  };
  return (
    <nav className="fixed inset-x-0 bottom-0 z-30 flex items-stretch border-t border-line bg-card/95 pb-[env(safe-area-inset-bottom)] ps-[env(safe-area-inset-left)] pe-[env(safe-area-inset-right)] backdrop-blur md:hidden" aria-label={t('tabbar.label')} data-testid="tabbar">
      {tabs.slice(0, half).map(cell)}
      {middle && <div className="flex flex-1 items-center justify-center" data-testid="tabbar-middle">{middle}</div>}
      {tabs.slice(half).map(cell)}
      {ask}
      <button type="button" className="flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs text-mute" data-testid="tabbar-more" aria-label={t('tabbar.more')} onClick={onMore}>
        <Menu size={20} aria-hidden /><span>{t('tabbar.more')}</span>
      </button>
    </nav>
  );
}
