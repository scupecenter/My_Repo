import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ICONS, ICON_PROPS, type Concept } from '@/lib/icons';

/** The test ids of one hub's widgets (each hub keeps its own, so its tests and links do not change). */
export interface HubIds { card: string; more: string; title: string; badge?: string }
export const DATA_HUB_IDS: HubIds = { card: 'hub-widget', more: 'hub-more', title: 'hub-w', badge: 'hub-badge' };
export const FINANCE_HUB_IDS: HubIds = { card: 'fh-card', more: 'fh-more', title: 'fh-c' };

/** LH-8: one widget of a hub, the same card for every hub: icon, title, an optional count badge, an optional "open" link, the content. */
export function HubWidget({ ids, id, icon, title, badge, link, children }: { ids: HubIds; id: string; icon: Concept; title: string; badge?: number; link?: { to: string; label: string }; children: ReactNode }) {
  const Icon = ICONS[icon];
  return (
    <section className="card flex flex-col gap-2 p-4" data-testid={`${ids.card}-${id}`} aria-labelledby={`${ids.title}-${id}`}>
      <div className="flex items-center gap-2">
        <Icon {...ICON_PROPS} size={18} className="shrink-0" />
        <h2 id={`${ids.title}-${id}`} className="min-w-0 flex-1 truncate text-base font-bold">{title}</h2>
        {ids.badge && badge !== undefined && badge > 0 && <span className="rounded-full bg-lateBg px-2 text-xs font-bold text-lateInk" data-testid={`${ids.badge}-${id}`}>{badge}</span>}
        {link && <Link to={link.to} className="text-xs text-link" data-testid={`${ids.more}-${id}`}>{link.label}</Link>}
      </div>
      {children}
    </section>
  );
}

/** One entry of a hub definition: the widget id, whether Settings (and the caller's access) show it, and how it draws. */
export interface HubWidgetDef { id: string; enabled: boolean; render: () => ReactNode }

/** True when the definition has at least one visible widget (the page shows its "all hidden" message otherwise). */
export const anyHubWidget = (defs: HubWidgetDef[]): boolean => defs.some((d) => d.enabled);

/** A hub's widgets, from its definition: the visible ones in order, in the grid every hub uses. */
export function HubGrid({ defs, className = 'grid gap-4 md:grid-cols-2' }: { defs: HubWidgetDef[]; className?: string }) {
  return <div className={className}>{defs.filter((d) => d.enabled).map((d) => <div key={d.id} className="contents">{d.render()}</div>)}</div>;
}
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ICONS, ICON_PROPS, type Concept } from '@/lib/icons';

/** The test ids of one hub's widgets (each hub keeps its own, so its tests and links do not change). */
export interface HubIds { card: string; more: string; title: string; badge?: string }
export const DATA_HUB_IDS: HubIds = { card: 'hub-widget', more: 'hub-more', title: 'hub-w', badge: 'hub-badge' };
export const CONTRACTOR_HUB_IDS: HubIds = { card: 'ch-card', more: 'ch-more', title: 'ch-c', badge: 'ch-badge' };
export const FINANCE_HUB_IDS: HubIds = { card: 'fh-card', more: 'fh-more', title: 'fh-c' };

/** LH-8: one widget of a hub, the same card for every hub: icon, title, an optional count badge, an optional "open" link, the content. */
export function HubWidget({ ids, id, icon, title, badge, link, children }: { ids: HubIds; id: string; icon: Concept; title: string; badge?: number; link?: { to: string; label: string }; children: ReactNode }) {
  const Icon = ICONS[icon];
  return (
    <section className="card flex flex-col gap-2 p-4" data-testid={`${ids.card}-${id}`} aria-labelledby={`${ids.title}-${id}`}>
      <div className="flex items-center gap-2">
        <Icon {...ICON_PROPS} size={18} className="shrink-0" />
        <h2 id={`${ids.title}-${id}`} className="min-w-0 flex-1 truncate text-base font-bold">{title}</h2>
        {ids.badge && badge !== undefined && badge > 0 && <span className="rounded-full bg-lateBg px-2 text-xs font-bold text-lateInk" data-testid={`${ids.badge}-${id}`}>{badge}</span>}
        {link && <Link to={link.to} className="text-xs text-link" data-testid={`${ids.more}-${id}`}>{link.label}</Link>}
      </div>
      {children}
    </section>
  );
}

/** One entry of a hub definition: the widget id, whether Settings (and the caller's access) show it, and how it draws. */
export interface HubWidgetDef { id: string; enabled: boolean; render: () => ReactNode }

/** True when the definition has at least one visible widget (the page shows its "all hidden" message otherwise). */
export const anyHubWidget = (defs: HubWidgetDef[]): boolean => defs.some((d) => d.enabled);

/** A hub's widgets, from its definition: the visible ones in order, in the grid every hub uses. */
export function HubGrid({ defs, className = 'grid gap-4 md:grid-cols-2' }: { defs: HubWidgetDef[]; className?: string }) {
  return <div className={className}>{defs.filter((d) => d.enabled).map((d) => <div key={d.id} className="contents">{d.render()}</div>)}</div>;
}
