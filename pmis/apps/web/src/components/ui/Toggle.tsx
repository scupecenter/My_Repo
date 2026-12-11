import { useId } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * S2-1 — the ONE switch of the settings rebuild (decision 10 / must-have م-1).
 * A real <button> with role="switch": keyboard + screen reader, flips correctly
 * in RTL (flex-start/flex-end follow the document direction, so the knob moves
 * to the other side without a translate hack), and carries lockedReason for
 * rows the user may not change. The old native-input ui/Switch from #1164 is
 * NOT shipped: it behaved differently in RTL and accessibility. If an old
 * import needs it, components/ui/Switch is a thin wrapper around this.
 *
 * The checked state is never colour-only: the knob sits at the inline-start
 * when off and the inline-end when on, so position alone tells the state.
 * Motion is removed under prefers-reduced-motion and the track keeps a visible
 * border under forced-colors (high contrast).
 */
export interface ToggleProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** Visible label beside the switch. When absent, ariaLabel is required. */
  label?: string;
  ariaLabel?: string;
  hint?: string;
  /** Why this row cannot be changed. Locks the switch and shows the reason. */
  lockedReason?: string | null;
  disabled?: boolean;
  testid?: string;
}

export function Toggle({ checked, onChange, label, ariaLabel, hint, lockedReason, disabled, testid }: ToggleProps) {
  const { t } = useTranslation();
  const hintId = useId();
  const locked = !!lockedReason;
  const off = disabled || locked;
  const describedBy = [hint ? hintId : null, locked ? `${hintId}-locked` : null].filter(Boolean).join(' ') || undefined;
  return (
    <span className="inline-flex flex-col gap-1">
      <span className="inline-flex items-center gap-2">
        <button
          type="button"
          role="switch"
          aria-checked={checked}
          aria-label={ariaLabel ?? label ?? t('ui.toggle_switch')}
          aria-describedby={describedBy}
          aria-disabled={off || undefined}
          disabled={off}
          data-testid={testid ?? 'toggle'}
          data-checked={checked ? 'true' : 'false'}
          onClick={() => onChange(!checked)}
          className={[
            'inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-line-strong px-0.5 transition-colors',
            'motion-reduce:transition-none',
            'forced-colors:border-[ButtonText] forced-colors:[&:not([data-checked="true"])]:bg-[ButtonFace]',
            checked
              ? 'justify-end bg-accent forced-colors:bg-[Highlight]'
              : 'justify-start bg-[var(--surface-gray-5)]',
            off ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
          ].join(' ')}
        >
          <span
            aria-hidden="true"
            className="inline-block size-5 shrink-0 rounded-full bg-white shadow-[var(--shadow-pop)] forced-colors:bg-[ButtonText] forced-colors:shadow-none motion-reduce:transition-none"
          />
        </button>
        {label ? <span className="text-sm font-medium">{label}</span> : null}
      </span>
      {hint ? (
        <span id={hintId} className="text-xs text-mute">
          {hint}
        </span>
      ) : null}
      {locked ? (
        <span id={`${hintId}-locked`} role="note" className="text-xs text-mute">
          {t('ui.toggle_locked', { reason: lockedReason })}
        </span>
      ) : null}
    </span>
  );
}
