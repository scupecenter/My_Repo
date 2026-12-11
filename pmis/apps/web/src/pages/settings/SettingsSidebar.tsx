import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * C2-9: the collapsible settings group card and the mobile nav drawer. A collapsed group keeps its header and
 * the search match count (C2-2 fills the slot; until then no badge is shown), so folding never hides results.
 */
export function ReadMark({ label }: { label: string }) {
  return (
    <span
      className="inline-block h-2 w-2 rounded-full bg-accent align-middle"
      role="img"
      aria-label={label}
      title={label}
      data-testid="settings-read-mark"
    />
  );
}

export function CollapsibleGroupCard({
  id, title, description, value, matchCount, collapsed, onToggle, children, testIdPrefix = 'settings-group',
}: {
  id: string;
  title: string;
  description: string;
  value?: string | null;
  matchCount?: number;
  collapsed: boolean;
  onToggle: () => void;
  children: ReactNode;
  testIdPrefix?: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="card space-y-2 p-4" data-testid={`${testIdPrefix}-${id}`}>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={!collapsed}
          aria-controls={`${testIdPrefix}-body-${id}`}
          data-testid={`${testIdPrefix}-toggle-${id}`}
          className="flex min-w-0 flex-1 items-center gap-2 text-start font-bold hover:underline"
        >
          <span aria-hidden="true">{collapsed ? '▸' : '▾'}</span>
          <span className="min-w-0 truncate">{title}</span>
        </button>
        {collapsed && matchCount !== undefined && matchCount > 0 && (
          <span className="rounded-full bg-accent px-2 py-0.5 text-xs font-bold text-on-accent" data-testid={`${testIdPrefix}-matches-${id}`}>
            {t('settingsSidebar.matches', { count: matchCount })}
          </span>
        )}
      </div>
      {collapsed ? (
        value ? <p className="text-xs font-semibold" data-testid={`${testIdPrefix}-${id}-value`}>{value}</p> : null
      ) : (
        <div id={`${testIdPrefix}-body-${id}`}>
          <p className="text-xs text-mute">{description}</p>
          {children}
        </div>
      )}
    </div>
  );
}

/** The settings nav as a drawer on mobile (a button opens it; it closes on navigation). Desktop keeps the row. */
export function MobileNavDrawer({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 md:hidden" data-testid="settings-mobile-drawer">
      <button type="button" aria-label={title} className="absolute inset-0 bg-black/50" onClick={onClose} data-testid="settings-mobile-drawer-backdrop" />
      <div className="absolute inset-y-0 start-0 flex w-72 max-w-[85vw] flex-col gap-1 overflow-y-auto bg-surface p-3 shadow-lg">
        <div className="flex items-center justify-between">
          <h2 className="font-bold">{title}</h2>
          <button type="button" onClick={onClose} aria-label={title} data-testid="settings-mobile-drawer-close" className="btn px-2 py-1 text-xs">✕</button>
        </div>
        <div className="flex flex-col gap-1" onClick={onClose}>{children}</div>
      </div>
    </div>
  );
}
