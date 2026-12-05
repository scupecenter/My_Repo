import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ICONS, ICON_PROPS, type Concept } from '@/lib/icons';
import { useWidgetRegistry, type WidgetSurface } from '@/api/widgetRegistry';
import { registryLabel, resolveWidgets } from '@/lib/widgetRegistry';

/** The test ids of one hub's widgets (each hub keeps its own, so its tests and links do not change). */
export interface HubIds { card: string; more: string; title: string; badge?: string; surface: 'data_hub' | 'finance_hub' }
export const DATA_HUB_IDS: HubIds = { card: 'hub-widget', more: 'hub-more', title: 'hub-w', badge: 'hub-badge', surface: 'data_hub' };
export const FINANCE_HUB_IDS: HubIds = { card: 'fh-card', more: 'fh-more', title: 'fh-c', surface: 'finance_hub' };

/** LH-8: one widget of a hub, the same card for every hub: icon, title, an optional count badge, an optional "open" link, the content. */
export function HubWidget({ ids, id, icon, title, badge, link, children }: { ids: HubIds; id: string; icon: Concept; title: string; badge?: number; link?: { to: string; label: string }; children: ReactNode }) {
  const Icon = ICONS[icon];
  const reg = useWidgetRegistry();
  const { i18n } = useTranslation();
  // ENG-26: the name comes from the shared registry when it is switched on; the screen's own name otherwise
  const name = registryLabel(reg.data, ids.surface, id, i18n.language, title);
  return (
    <section className="card flex flex-col gap-2 p-4" data-testid={`${ids.card}-${id}`} aria-labelledby={`${ids.title}-${id}`}>
      <div className="flex items-center gap-2">
        <Icon {...ICON_PROPS} size={18} className="shrink-0" />
        <h2 id={`${ids.title}-${id}`} className="min-w-0 flex-1 truncate text-base font-bold">{name}</h2>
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

/** A hub's widgets, from its definition: the visible ones in order, in the grid every hub uses. ENG-26: with the shared registry switched on the order comes from the registry (same widgets, never more). */
export function HubGrid({ defs, surface, className = 'grid gap-4 md:grid-cols-2' }: { defs: HubWidgetDef[]; surface: Extract<WidgetSurface, 'data_hub' | 'finance_hub'>; className?: string }) {
  const reg = useWidgetRegistry();
  const list = resolveWidgets(reg.data, surface, ['hub_widget'], defs, (d) => d.id);
  return <div className={className}>{list.filter((d) => d.enabled).map((d) => <div key={d.id} className="contents">{d.render()}</div>)}</div>;
}
