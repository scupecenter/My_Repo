import * as RadixSelect from '@radix-ui/react-select';
import { Children, forwardRef, isValidElement, type ChangeEvent, type ReactNode } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { uiDir } from './dir';

/** DS-4: the one select, on Radix Select. Two caller shapes, one behaviour:
 *  `options` (value/label/disabled) or native `<option>` children, exactly as a
 *  plain <select> takes them. `value`/`defaultValue` and an `onChange` whose
 *  `target.value` is the chosen value keep the form contract of the native element
 *  it replaces; `name` still submits through the primitive's hidden input.
 *  Keyboard (arrows, Home/End, typeahead, Escape), focus and the listbox semantics
 *  come from Radix; `dir` mirrors the panel and chevron in Arabic RTL. The empty
 *  value is the placeholder choice and round-trips as '' to the caller. */
export interface SelectOption { value: string; label: ReactNode; disabled?: boolean }
interface SelectProps {
  options?: SelectOption[];
  children?: ReactNode;
  value?: string;
  defaultValue?: string;
  onChange?: (e: ChangeEvent<HTMLSelectElement>) => void;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  id?: string;
  name?: string;
  className?: string;
  'aria-label'?: string;
  'aria-describedby'?: string;
  'data-testid'?: string;
}
const EMPTY = '__ui_select_empty__';
const toRadix = (v: string | undefined) => (v === '' ? EMPTY : v);
const fromRadix = (v: string) => (v === EMPTY ? '' : v);

function optionsFromChildren(children: ReactNode): SelectOption[] {
  const out: SelectOption[] = [];
  Children.forEach(children, (child) => {
    if (!isValidElement(child)) return;
    const p = child.props as { value?: string | number; disabled?: boolean; children?: ReactNode };
    if (child.type === 'option') {
      out.push({ value: String(p.value ?? ''), label: p.children, disabled: p.disabled });
    } else if (child.type === 'optgroup') {
      out.push(...optionsFromChildren(p.children));
    }
  });
  return out;
}

export const Select = forwardRef<HTMLButtonElement, SelectProps>(function Select(
  { options, children, value, defaultValue, onChange, placeholder, disabled, required,
    id, name, className = '', 'aria-label': ariaLabel, 'aria-describedby': describedBy,
    'data-testid': testId }, ref) {
  const opts = options ?? optionsFromChildren(children);
  const empty = opts.find((o) => o.value === '');
  const handle = (next: string) => {
    const v = fromRadix(next);
    const target = { value: v, name: name ?? '' } as HTMLSelectElement;
    onChange?.({ target, currentTarget: target } as ChangeEvent<HTMLSelectElement>);
  };
  return (
    <RadixSelect.Root dir={uiDir()} value={toRadix(value)}
      defaultValue={value === undefined ? toRadix(defaultValue) : undefined}
      onValueChange={handle} disabled={disabled} required={required} name={name}>
      <RadixSelect.Trigger ref={ref} id={id} data-testid={testId} aria-label={ariaLabel}
        aria-describedby={describedBy}
        className={['input ui-select ui-select-trigger', className].filter(Boolean).join(' ')}>
        <RadixSelect.Value placeholder={placeholder ?? (typeof empty?.label === 'string' ? empty.label : undefined)} />
        <RadixSelect.Icon asChild><ChevronDown aria-hidden="true" size={16} className="ui-select-chevron" /></RadixSelect.Icon>
      </RadixSelect.Trigger>
      <RadixSelect.Portal>
        <RadixSelect.Content position="popper" sideOffset={4} collisionPadding={8} className="ui-select-content pop">
          <RadixSelect.Viewport className="ui-select-viewport">
            {opts.map((o) => (
              <RadixSelect.Item key={o.value} value={toRadix(o.value) as string} disabled={o.disabled} className="ui-select-item">
                <RadixSelect.ItemText>{o.label}</RadixSelect.ItemText>
                <RadixSelect.ItemIndicator className="ui-select-check"><Check aria-hidden="true" size={14} /></RadixSelect.ItemIndicator>
              </RadixSelect.Item>
            ))}
          </RadixSelect.Viewport>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  );
});
