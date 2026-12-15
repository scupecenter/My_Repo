import type { ReactNode } from 'react';
import { ChoiceField, type ChoiceFieldProps } from './ChoiceField';

/** Adapted Primer foundation: the one radio, and a group of them. Native radio semantics
 *  (one tab stop, arrow keys move within the group); the group is a fieldset with a legend. */
function Radio(props: ChoiceFieldProps) {
  return <ChoiceField type="radio" {...props} />;
}

interface RadioOption { value: string; label: ReactNode; description?: ReactNode; disabled?: boolean }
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
