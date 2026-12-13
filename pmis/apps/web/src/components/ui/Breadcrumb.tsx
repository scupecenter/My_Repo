import type { ReactNode } from 'react';

/** Adapted Primer foundation: breadcrumbs. The last item is the current page
 *  (aria-current="page", never a link); earlier items link or report to the caller.
 *  Order follows the reading direction, so Arabic RTL mirrors with no second rule. */
export interface BreadcrumbItem { label: ReactNode; href?: string; onClick?: () => void }
export interface BreadcrumbProps { label: string; items: BreadcrumbItem[]; className?: string }

export function Breadcrumb({ label, items, className = '' }: BreadcrumbProps) {
  return (
    <nav aria-label={label} className={className}>
      <ol className="ui-breadcrumb">
        {items.map((item, i) => {
          const last = i === items.length - 1;
          return (
            <li key={i} className="ui-breadcrumb-item">
              {i > 0 && <span aria-hidden="true" className="ui-breadcrumb-sep">/</span>}
              {last ? (
                <span aria-current="page" className="font-bold text-ink">{item.label}</span>
              ) : item.href ? (
                <a href={item.href} className="ui-breadcrumb-link">{item.label}</a>
              ) : (
                <button type="button" className="ui-breadcrumb-link" onClick={item.onClick}>{item.label}</button>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
