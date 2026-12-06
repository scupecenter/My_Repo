import { Children, cloneElement, isValidElement, useId, type ReactElement, type ReactNode } from 'react';

/** DS-12: the one label + control + hint + error wrapper for a form row (Settings first). It gives the control an id, links the label with `htmlFor`,
 *  and links the hint and the error to the control with `aria-describedby`; `required` and `error` also set `aria-required` and `aria-invalid`.
 *  The control stays the caller's own element (input, select, Input, Chooser trigger): Field only passes `id`, `aria-describedby`, `aria-invalid`
 *  and `aria-required` to it, so its value, events and test ids do not change. A control that already has an `id` keeps it. */
export interface FieldProps {
  label: ReactNode;
  hint?: ReactNode;
  /** An error text under the control; shown in the alert colour with role="alert". */
  error?: ReactNode;
  required?: boolean;
  /** One control element. A group of controls (two inputs in one row) needs its own labels: use one Field per control. */
  children: ReactElement;
  className?: string;
  testid?: string;
}

export function Field({ label, hint, error, required = false, children, className = '', testid }: FieldProps) {
  const auto = useId();
  const only = Children.only(children);
  const own = isValidElement(only) ? (only.props as { id?: string }).id : undefined;
  const id = own ?? auto;
  const hintId = hint ? `${id}-h` : undefined;
  const errId = error ? `${id}-e` : undefined;
  const describedBy = [(only.props as { 'aria-describedby'?: string })['aria-describedby'], hintId, errId].filter(Boolean).join(' ') || undefined;
  const control = cloneElement(only as ReactElement<Record<string, unknown>>, {
    id,
    'aria-describedby': describedBy,
    ...(error ? { 'aria-invalid': true } : {}),
    ...(required ? { 'aria-required': true } : {}),
  });
  return (
    <div className={['block text-sm', className].filter(Boolean).join(' ')} data-testid={testid}>
      <label htmlFor={id} className="font-semibold">
        {label}
        {required && <span aria-hidden="true" className="ms-0.5 text-lateInk">*</span>}
      </label>
      <div className="mt-1">{control}</div>
      {hint && <p id={hintId} className="mt-1 text-xs text-muted">{hint}</p>}
      {error && <p id={errId} role="alert" className="mt-1 text-xs text-lateInk">{error}</p>}
    </div>
  );
}
