import { cloneElement, type ReactElement, type ReactNode } from 'react';

/**
 * DS-12 slice 3: the one option row. Field owns label-above-control fields; options are the other shape: the control (a checkbox or
 * radio) sits BESIDE its label, and rows usually live in an OptionGroup (a fieldset with a legend). OptionRow keeps the accessible
 * label-wrapping-control structure, so keyboard, focus and test hooks are exactly those of the input it carries. `hint` renders as a
 * mute line under the label text. OptionChip is the pill variant: the input is visually hidden and the whole chip is the hit target,
 * its on/off look driven by the control's checked state.
 */
export function OptionRow({ control, label, hint, className = '', testid, attrs }: {
  control: ReactElement; label: ReactNode; hint?: ReactNode; className?: string; testid?: string; /** extra data-* attributes of the row (a screen's state markers) */ attrs?: Record<`data-${string}`, string>;
}) {
  return (
    <label className={['flex items-center gap-2 text-sm', control.props.disabled ? 'opacity-60' : 'cursor-pointer', className].filter(Boolean).join(' ')} data-testid={testid} {...attrs}>
      {control}
      <span className="min-w-0">
        {label}
        {hint && <span className="block text-xs text-mute">{hint}</span>}
      </span>
    </label>
  );
}

export function OptionChip({ control, label, className = '', testid }: {
  control: ReactElement<{ className?: string; checked?: boolean; disabled?: boolean }>; label: ReactNode; className?: string; testid?: string;
}) {
  const on = Boolean(control.props.checked);
  return (
    <label data-testid={testid} className={`chip cursor-pointer gap-1 border ${on ? 'border-accent bg-accentSoft text-accentText' : 'border-line bg-card text-mute'}${control.props.disabled ? ' opacity-60' : ''} ${className}`.trim()}>
      {cloneElement(control, { className: [control.props.className, 'sr-only'].filter(Boolean).join(' ') })}
      {label}
    </label>
  );
}

/** The card variant: a rich visual option (preview, name, badge, description) that behaves like one radio. Same group semantics as
 *  OptionRow; the selected ring and data-selected come from the control's checked state unless `selected` overrides. */
export function OptionCard({ control, label, hint, preview, badge, selected, className = '', testid }: {
  control: ReactElement<{ checked?: boolean; disabled?: boolean }>; label: ReactNode; hint?: ReactNode; preview?: ReactNode; badge?: ReactNode; selected?: boolean; className?: string; testid?: string;
}) {
  const on = selected ?? Boolean(control.props.checked);
  return (
    <label data-testid={testid} data-selected={on || undefined}
      className={`card flex flex-col gap-2 p-3 ${control.props.disabled ? 'cursor-default' : 'cursor-pointer'} ${on ? 'ring-2 ring-accent' : ''} ${className}`.trim()}>
      {preview}
      <span className="flex items-center gap-2">
        {control}
        <span className="font-semibold">{label}</span>
        {badge}
      </span>
      {hint && <span className="text-xs text-mute">{hint}</span>}
    </label>
  );
}

export function OptionGroup({ legend, hint, children, className = '', testid }: {
  legend: ReactNode; hint?: ReactNode; children: ReactNode; className?: string; testid?: string;
}) {
  return (
    <fieldset className={`space-y-1 ${className}`.trim()} data-testid={testid}>
      <legend className="mb-1 text-sm font-semibold">{legend}</legend>
      {hint && <p className="mb-1 text-xs text-mute">{hint}</p>}
      {children}
    </fieldset>
  );
}
