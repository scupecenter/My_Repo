import * as RadixSwitch from '@radix-ui/react-switch';
import type { ReactNode } from 'react';
import { Lock } from 'lucide-react';
import { Tip } from '../Tip';
import { uiDir } from './dir';

/**
 * The settings on/off switch (SwitchRow), on the same Radix Switch primitive as
 * ui/Switch so there is one switch behaviour in the system: role="switch",
 * aria-checked, Space/Enter, and the thumb flips in right-to-left.
 * `lockedReason` makes it read-only and shows the reason in a tooltip.
 * Radio groups with two or more named options stay radios.
 */
export function Toggle({ checked, onChange, label, ariaLabel, hint, disabled, lockedReason, testid }: {
  checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; /** the accessible name when `label` is not shown beside the switch (a SettingRow shows it) */ ariaLabel?: string; hint?: string; disabled?: boolean; lockedReason?: string; testid?: string;
}) {
  const off = disabled || !!lockedReason;
  const sw = (
    <RadixSwitch.Root dir={uiDir()} checked={checked} onCheckedChange={onChange} disabled={off}
      aria-label={ariaLabel ?? (typeof label === 'string' ? label : undefined)} data-testid={testid}
      className="ui-switch">
      <RadixSwitch.Thumb className="ui-switch-thumb" />
    </RadixSwitch.Root>
  );
  return (
    <div className="flex items-start gap-3" data-testid={testid ? `${testid}-row` : undefined}>
      <Tip text={lockedReason ?? hint}>{sw}</Tip>
      <div className="min-w-0 text-sm">
        {label && <span className="font-semibold">{label}</span>}
        {lockedReason && <span className="ms-2 inline-flex items-center gap-1 text-xs text-mute"><Lock size={12} aria-hidden />{lockedReason}</span>}
        {hint && !lockedReason && <p className="text-xs text-mute">{hint}</p>}
      </div>
    </div>
  );
}
