import * as RadixTabs from '@radix-ui/react-tabs';
import { Badge } from './Badge';
import type { ChoiceItem } from './ChoiceGroup';
import { uiDir } from './dir';

/** DS-4: the one tab strip, on Radix Tabs. Controlled or uncontrolled; the caller
 *  keeps owning what each tab shows (there is no panel here). Arrow keys follow the
 *  reading direction (RTL aware via `dir`), Home/End jump to the ends, activation is
 *  automatic and only the selected tab is in the tab order — all from the primitive. */
type TabItem = ChoiceItem;
interface TabsProps {
  label: string;
  items: TabItem[];
  value?: string;
  defaultValue?: string;
  onChange?: (id: string) => void;
  className?: string;
}
export function Tabs({ label, items, value, defaultValue, onChange, className = '' }: TabsProps) {
  const first = items.find((i) => !i.disabled)?.id;
  return (
    <RadixTabs.Root dir={uiDir()} value={value} defaultValue={value === undefined ? (defaultValue ?? first) : undefined}
      onValueChange={onChange} activationMode="automatic">
      <RadixTabs.List aria-label={label} className={['ui-tabs', className].filter(Boolean).join(' ')}>
        {items.map((item) => (
          <RadixTabs.Trigger key={item.id} value={item.id} disabled={item.disabled}
            data-testid={`tab-${item.id}`} className="ui-tab">
            <span>{item.label}</span>
            {item.badge !== undefined && <Badge>{item.badge}</Badge>}
          </RadixTabs.Trigger>
        ))}
      </RadixTabs.List>
    </RadixTabs.Root>
  );
}
