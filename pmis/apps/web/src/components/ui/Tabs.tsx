import { useId } from 'react';
import { ChoiceGroup, type ChoiceItem } from './ChoiceGroup';

/** Adapted Primer foundation: simple, clear tabs. Controlled or uncontrolled; the caller
 *  keeps owning what each tab shows. Arrow keys follow the reading direction (RTL aware),
 *  Home/End jump to the ends, and only the selected tab is in the tab order. */
export type TabItem = ChoiceItem;
export interface TabsProps {
  label: string;
  items: TabItem[];
  value?: string;
  defaultValue?: string;
  onChange?: (id: string) => void;
  className?: string;
}
export function Tabs(props: TabsProps) {
  const uid = useId();
  return <ChoiceGroup {...props} groupRole="tablist" groupClass="ui-tabs"
    itemClass="ui-tab" testIdPrefix="tab" itemRole="tab" selectedAttr="aria-selected"
    itemId={(id) => `${uid}-${id}`} />;
}
