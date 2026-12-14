import { useEffect, useId, useRef, type InputHTMLAttributes, type ReactNode } from 'react';

/** Adapted Primer foundation: the one checkbox for selecting rows and approvals (on/off
 *  options keep using Switch). Native checkbox semantics; `indeterminate` is the mixed state
 *  of a select-all header. The label and description sit at the inline end, so RTL mirrors. */
export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'children'> {
  label?: ReactNode;
  description?: ReactNode;
  indeterminate?: boolean;
}

export function Checkbox({ label, description, indeterminate = false, className = '', id, ...rest }: CheckboxProps) {
  const auto = useId();
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { if (box.current) box.current.indeterminate = indeterminate; }, [indeterminate]);
  const descId = description ? `${id ?? auto}-d` : undefined;
  return (
    <label className={['ui-check', rest.disabled ? 'opacity-60' : 'cursor-pointer', className].filter(Boolean).join(' ')}>
      <input {...rest} ref={box} id={id} type="checkbox" aria-describedby={descId} className="ui-check-box" />
      {(label !== undefined || description) && (
        <span className="min-w-0">
          {label !== undefined && <span className="font-semibold">{label}</span>}
          {description && <span id={descId} className="block text-xs text-mute">{description}</span>}
        </span>
      )}
    </label>
  );
}
