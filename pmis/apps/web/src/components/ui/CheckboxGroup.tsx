import { useId, type ReactNode } from 'react';

/** Adapted Primer foundation: a labelled group of Checkbox/Switch/Radio children with one
 *  caption and one validation message, announced as a single fieldset. The caller owns the
 *  values; this only groups and describes them (RTL logical sides throughout). */
export interface CheckboxGroupProps {
  legend: ReactNode;
  caption?: ReactNode;
  validation?: { tone: 'error' | 'success'; message: ReactNode };
  required?: boolean;
  className?: string;
  children: ReactNode;
}
export function CheckboxGroup({ legend, caption, validation, required = false, className = '', children }: CheckboxGroupProps) {
  const uid = useId();
  const captionId = caption !== undefined ? `${uid}-caption` : undefined;
  const validationId = validation !== undefined ? `${uid}-validation` : undefined;
  const describedBy = [captionId, validationId].filter(Boolean).join(' ') || undefined;
  return (
    <fieldset className={['ui-checkbox-group', className].filter(Boolean).join(' ')} aria-describedby={describedBy} aria-invalid={validation?.tone === 'error' || undefined} data-validation={validation?.tone}>
      <legend className="ui-form-label">
        {legend}
        {required && <span aria-hidden="true" className="ui-form-required"> *</span>}
      </legend>
      {caption !== undefined && <span id={captionId} className="ui-form-caption">{caption}</span>}
      <div className="ui-checkbox-group-items">{children}</div>
      {validation !== undefined && (
        <span id={validationId} role={validation.tone === 'error' ? 'alert' : 'status'} className={`ui-form-validation ui-form-validation-${validation.tone}`}>
          {validation.message}
        </span>
      )}
    </fieldset>
  );
}
