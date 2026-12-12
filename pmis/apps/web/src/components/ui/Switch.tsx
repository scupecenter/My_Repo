import { Toggle, type ToggleProps } from './Toggle';

/**
 * S2-1 — thin wrapper only (decision 10 / must-have م-1). The #1164 native
 * <input type="checkbox"> Switch is NOT shipped: it behaved differently from
 * Toggle in RTL and accessibility, and shipping both would recreate the
 * un-unified look this rebuild exists to fix. Old call sites keep working
 * through this wrapper, which renders the single Toggle.
 */
export interface SwitchProps {
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  label?: string;
  ariaLabel?: string;
  hint?: string;
  lockedReason?: ToggleProps['lockedReason'];
  disabled?: boolean;
  testid?: string;
}

export function Switch({ checked, onCheckedChange, ...rest }: SwitchProps) {
  return <Toggle checked={checked} onChange={onCheckedChange} {...rest} />;
}
