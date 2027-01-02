import { Lock } from 'lucide-react';
import type { ReactNode } from 'react';
import { Tip } from '../Tip';

/**
 * The one on/off switch (Settings redesign). A real button with role="switch" so keyboard and screen readers work. Flips side in right-to-left.
 * `lockedReason` makes it read-only and shows the reason in a tooltip. Radio groups with two or more named options stay radios.
 */
export function Toggle({ checked, onChange, label, ariaLabel, hint, disabled, lockedReason, testid }: {
  checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; /** the accessible name when `label` is not shown beside the switch (a SettingRow shows it) */ ariaLabel?: string; hint?: string; disabled?: boolean; lockedReason?: string; testid?: string;
}) {
  const off = disabled || !!lockedReason;
  const sw = (
    <button type="button" role="switch" aria-checked={checked} aria-label={ariaLabel ?? (typeof label === 'string' ? label : undefined)} disabled={off} data-testid={testid}
      onClick={() => onChange(!checked)}
      className={`sui-toggle relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-transparent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${off ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'} ${checked ? 'bg-[var(--ui-accent)]' : 'bg-line2'}`}>
      <span aria-hidden className={`inline-block h-4 w-4 rounded-full bg-card shadow-sm ${checked ? 'translate-x-[18px] rtl:-translate-x-[18px]' : 'translate-x-0.5 rtl:-translate-x-0.5'}`} />
    </button>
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
