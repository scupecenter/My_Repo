import { useId, type InputHTMLAttributes, type ReactNode, type Ref } from 'react';

/**
 * The one choice field (jscpd wave 3): a native checkbox or radio
 * with its label and description at the inline end, so RTL mirrors.
 * Checkbox and Radio keep their own semantics over this shape.
 */
export interface ChoiceFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'children'> {
  label?: ReactNode;
  description?: ReactNode;
}

export function ChoiceField({
  type,
  inputRef,
  label,
  description,
  className = '',
  id,
  'aria-describedby': describedByProp,
  ...rest
}: ChoiceFieldProps & { type: 'checkbox' | 'radio'; inputRef?: Ref<HTMLInputElement> }) {
  const auto = useId();
  const descId = description ? `${id ?? auto}-d` : undefined;
  return (
    <label className={['ui-check', rest.disabled ? 'opacity-60' : 'cursor-pointer', className].filter(Boolean).join(' ')}>
      <input {...rest} ref={inputRef} id={id} type={type} aria-describedby={[describedByProp, descId].filter(Boolean).join(' ') || undefined} className="ui-check-box" />
      {(label !== undefined || description) && (
        <span className="min-w-0">
          {label !== undefined && <span className="font-semibold">{label}</span>}
          {description && <span id={descId} className="block text-xs text-mute">{description}</span>}
        </span>
      )}
    </label>
  );
}
