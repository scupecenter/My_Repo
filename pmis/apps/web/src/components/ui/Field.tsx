import { useId, type ReactElement, type ReactNode, cloneElement } from 'react';

/**
 * DS-12: the one Field. Label always above, then the control, then the hint, then the error, in one column that follows the page direction
 * (logical spacing only, so Arabic aligns from the right). The label is tied to the control (htmlFor and aria-describedby / aria-invalid).
 * `children` is one control (Input, Chooser trigger, select, textarea); the control keeps its own test id.
 */
export function Field({ label, hint, error, required, children, className = '', testid }: {
  label: ReactNode; hint?: ReactNode; error?: ReactNode; required?: boolean; children: ReactElement<{ id?: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }>; className?: string; testid?: string;
}) {
  const uid = useId();
  const id = children.props.id ?? `${uid}-c`;
  const note = [hint ? `${uid}-h` : '', error ? `${uid}-e` : ''].filter(Boolean).join(' ') || undefined;
  return (
    <div className={`block text-sm ${className}`} data-testid={testid}>
      <label htmlFor={id} className="mb-1 block font-semibold">{label}{required && <span aria-hidden className="ms-0.5 text-lateInk">*</span>}</label>
      {cloneElement(children, { id, 'aria-describedby': note, 'aria-invalid': error ? true : undefined })}
      {hint && <p id={`${uid}-h`} className="mt-1 text-xs text-mute">{hint}</p>}
      {error && <p id={`${uid}-e`} role="alert" className="mt-1 text-xs text-lateInk">{error}</p>}
    </div>
  );
}
