import { cloneElement, isValidElement, useId, type ReactElement, type ReactNode } from 'react';

/** Adapted Carbon foundation: the one form-field wrapper. Label, caption and validation
 *  message are wired to the single control child (aria-describedby / aria-invalid /
 *  aria-required) so every screen announces fields the same way in Arabic RTL and English.
 *  Presentation and accessibility only: value, saving and validation rules stay with the caller. */
interface FormControlProps {
  label: ReactNode;
  caption?: ReactNode;
  /** Validation message; `tone: 'error'` marks the control invalid, `'success'` confirms it. */
  validation?: { tone: 'error' | 'success'; message: ReactNode };
  required?: boolean;
  /** Visually hide the label while keeping it announced (Carbon `visuallyHidden`). */
  visuallyHiddenLabel?: boolean;
  htmlFor?: string;
  className?: string;
  /** Keeps the test id an existing screen and its tests already use for the validation line. */
  validationTestId?: string;
  children: ReactNode;
}
export function FormControl({ label, caption, validation, required = false, visuallyHiddenLabel = false, htmlFor, className = '', validationTestId, children }: FormControlProps) {
  const uid = useId();
  const captionId = caption !== undefined ? `${uid}-caption` : undefined;
  const validationId = validation !== undefined ? `${uid}-validation` : undefined;
  const own = isValidElement(children) ? (children.props as { 'aria-describedby'?: string; 'aria-invalid'?: boolean | 'true' | 'false' }) : {};
  const describedBy = [own['aria-describedby'], captionId, validationId].filter(Boolean).join(' ') || undefined;
  const childProps = isValidElement(children) ? (children.props as Record<string, unknown>) : {};
  // The wrapper adds its caption/validation ids to any description the control already carries; it never replaces it.
  const describedBy = [childProps['aria-describedby'] as string | undefined, captionId, validationId].filter(Boolean).join(' ') || undefined;
  const child = isValidElement(children)
    ? cloneElement(children as ReactElement<Record<string, unknown>>, {
        id: htmlFor ?? (childProps.id as string | undefined) ?? uid,
        'aria-describedby': describedBy,
        'aria-invalid': validation?.tone === 'error' ? true : own['aria-invalid'],
        'aria-required': required || undefined,
        'aria-invalid': validation?.tone === 'error' ? true : (childProps['aria-invalid'] as boolean | undefined),
        'aria-required': required || (childProps['aria-required'] as boolean | undefined),
        'data-validation': validation?.tone,
      })
    : children;
  const controlId = htmlFor ?? (isValidElement(children) ? (children.props as { id?: string }).id : undefined) ?? uid;
  return (
    <div className={['ui-form-control', className].filter(Boolean).join(' ')} data-validation={validation?.tone}>
      <label htmlFor={controlId} className={visuallyHiddenLabel ? 'ui-visually-hidden' : 'ui-form-label'}>
        {label}
        {required && <span aria-hidden="true" className="ui-form-required"> *</span>}
      </label>
      {caption !== undefined && <span id={captionId} className="ui-form-caption">{caption}</span>}
      {child}
      {validation !== undefined && (
        <span id={validationId} data-testid={validationTestId} role={validation.tone === 'error' ? 'alert' : 'status'} className={`ui-form-validation ui-form-validation-${validation.tone}`}>
          {validation.message}
        </span>
      )}
    </div>
  );
}
