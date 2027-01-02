import * as RadixMenu from '@radix-ui/react-dropdown-menu';
import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { Button, type ButtonPriority, type ButtonSize } from './Button';
import { uiDir } from './dir';

/** DS-4: the one dropdown menu, on Radix DropdownMenu. The trigger is the one Button;
 *  the panel uses the floating-panel tokens (.ui-menu) and logical alignment, so it
 *  opens from the inline start (or end) and mirrors in RTL. Escape, an outside press
 *  and choosing an item close it; arrows/Home/End/typeahead move between items and
 *  focus returns to the trigger — all from the primitive. Choosing an item only calls
 *  the caller's handler. `Dropdown` is the same component under its Radix name. */
interface MenuItem { id: string; label: ReactNode; hint?: ReactNode; disabled?: boolean; danger?: boolean; onSelect: () => void }
interface MenuProps {
  label: ReactNode;
  items: MenuItem[];
  align?: 'start' | 'end';
  priority?: ButtonPriority;
  size?: ButtonSize;
  className?: string;
  testid?: string;
}
export function Menu({ label, items, align = 'start', priority = 'secondary', size = 'md', className = '', testid }: MenuProps) {
  return (
    <RadixMenu.Root dir={uiDir()}>
      <RadixMenu.Trigger asChild>
        <Button priority={priority} size={size} data-testid={testid} className={className}>
          <span>{label}</span><ChevronDown aria-hidden="true" size={14} />
        </Button>
      </RadixMenu.Trigger>
      <RadixMenu.Portal>
        <RadixMenu.Content align={align} sideOffset={4} collisionPadding={8} className="ui-menu pop">
          {items.map((item) => (
            <RadixMenu.Item key={item.id} disabled={item.disabled} onSelect={item.onSelect}
              data-testid={`menu-item-${item.id}`}
              className={item.danger ? 'ui-menu-item ui-menu-item-danger' : 'ui-menu-item'}>
              <span className="ui-menu-item-label">{item.label}</span>
              {item.hint !== undefined && <span className="ui-menu-item-hint">{item.hint}</span>}
            </RadixMenu.Item>
          ))}
        </RadixMenu.Content>
      </RadixMenu.Portal>
    </RadixMenu.Root>
  );
}
export { Menu as Dropdown };
