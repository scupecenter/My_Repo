import { ChoiceGroup, type ChoiceItem } from './ChoiceGroup';

/** Adapted Primer foundation: a segmented control for one-of-few view switches (Primer
 *  SegmentedControl). Controlled or uncontrolled; arrow keys follow the reading direction
 *  (RTL aware), Home/End jump to the ends, and only the selected segment is in the tab order.
 *  The caller owns what each segment shows; nothing is stored here. */
export type SegmentItem = ChoiceItem;
export interface SegmentedControlProps {
  label: string;
  items: SegmentItem[];
  value?: string;
  defaultValue?: string;
  onChange?: (id: string) => void;
  size?: 'md' | 'sm';
  className?: string;
}
export function SegmentedControl({ size = 'md', ...props }: SegmentedControlProps) {
  return <ChoiceGroup {...props} size={size} groupRole="group" groupClass="ui-segmented"
    itemClass="ui-segment" testIdPrefix="segment" selectedAttr="aria-pressed" />;
}
