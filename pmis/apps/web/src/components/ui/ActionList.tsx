import type { ReactNode } from 'react';

/** Adapted Primer foundation: the one action list (Primer ActionList). Rows are real buttons
 *  or links with an optional leading/trailing visual and a description line; groups carry a
 *  heading and dividers separate sections. Menus, navigation and pickers compose this instead
 *  of inventing row markup. Choosing a row only calls the caller's handler or follows its href;
 *  permissions and data stay with the caller. Logical sides mirror the row in Arabic RTL. */
export interface ActionListItem {
  id: string;
  label: ReactNode;
  description?: ReactNode;
  leadingVisual?: ReactNode;
  trailingVisual?: ReactNode;
  href?: string;
  onSelect?: () => void;
  disabled?: boolean;
  danger?: boolean;
  /** Marks the current row (navigation / selected value). */
  current?: boolean;
}
export interface ActionListGroup { id: string; heading?: ReactNode; items: ActionListItem[] }
export interface ActionListProps {
  label: string;
  items?: ActionListItem[];
  groups?: ActionListGroup[];
  className?: string;
}
function Row({ item }: { item: ActionListItem }) {
  const body = (
    <>
      {item.leadingVisual !== undefined && <span aria-hidden="true" className="ui-action-list-visual">{item.leadingVisual}</span>}
      <span className="ui-action-list-text">
        <span className="ui-action-list-label">{item.label}</span>
        {item.description !== undefined && <span className="ui-action-list-description">{item.description}</span>}
      </span>
      {item.trailingVisual !== undefined && <span aria-hidden="true" className="ui-action-list-visual ui-action-list-trailing">{item.trailingVisual}</span>}
    </>
  );
  const cls = ['ui-action-list-item', item.danger ? 'ui-action-list-item-danger' : ''].filter(Boolean).join(' ');
  return (
    <li>
      {item.href !== undefined && !item.disabled ? (
        <a href={item.href} aria-current={item.current ? 'page' : undefined} data-testid={`action-list-${item.id}`} className={cls}>{body}</a>
      ) : (
        <button type="button" disabled={item.disabled} aria-current={item.current ? 'true' : undefined} data-testid={`action-list-${item.id}`} className={cls} onClick={item.onSelect}>{body}</button>
      )}
    </li>
  );
}
export function ActionList({ label, items, groups, className = '' }: ActionListProps) {
  const sections: ActionListGroup[] = groups ?? [{ id: 'all', items: items ?? [] }];
  return (
    <div role="group" aria-label={label} className={['ui-action-list', className].filter(Boolean).join(' ')}>
      {sections.map((group, gi) => (
        <div key={group.id} className="ui-action-list-group">
          {gi > 0 && <hr aria-hidden="true" className="ui-action-list-divider" />}
          {group.heading !== undefined && <div className="ui-action-list-heading">{group.heading}</div>}
          <ul className="ui-action-list-items">
            {group.items.map((item) => <Row key={item.id} item={item} />)}
          </ul>
        </div>
      ))}
    </div>
  );
}
