import { useId, type InputHTMLAttributes, type ReactNode } from 'react';

/** Adapted Primer foundation: the one radio, and a group of them. Native radio semantics
 *  (one tab stop, arrow keys move within the group); the group is a fieldset with a legend. */
export interface RadioProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'children'> {
  label?: ReactNode;
  description?: ReactNode;
}

export function Radio({ label, description, className = '', id, ...rest }: RadioProps) {
  const auto = useId();
  const descId = description ? `${id ?? auto}-d` : undefined;
  return (
    <label className={['ui-check', rest.disabled ? 'opacity-60' : 'cursor-pointer', className].filter(Boolean).join(' ')}>
      <input {...rest} id={id} type="radio" aria-describedby={descId} className="ui-check-box" />
      {(label !== undefined || description) && (
        <span className="min-w-0">
          {label !== undefined && <span className="font-semibold">{label}</span>}
          {description && <span id={descId} className="block text-xs text-mute">{description}</span>}
        </span>
      )}
    </label>
  );
}

export interface RadioOption { value: string; label: ReactNode; description?: ReactNode; disabled?: boolean }
export interface RadioGroupProps {
  legend: ReactNode;
  name: string;
  options: RadioOption[];
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  className?: string;
}

export function RadioGroup({ legend, name, options, value, defaultValue, onChange, className = '' }: RadioGroupProps) {
  return (
    <fieldset className={['ui-radio-group', className].filter(Boolean).join(' ')}>
      <legend className="text-sm font-bold">{legend}</legend>
      {options.map((o) => (
        <Radio key={o.value} name={name} value={o.value} label={o.label} description={o.description} disabled={o.disabled}
          checked={value !== undefined ? value === o.value : undefined}
          defaultChecked={value === undefined ? defaultValue === o.value : undefined}
          onChange={() => onChange?.(o.value)} />
      ))}
    </fieldset>
  );
}
