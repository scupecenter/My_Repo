import * as RadixSwitch from '@radix-ui/react-switch';
import { useId, type ChangeEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { uiDir } from './dir';

/** DS-4: the one on/off control for options, on Radix Switch (keyboard, focus and
 *  aria-checked from the primitive; Space/Enter toggle). The caller contract is the
 *  checkbox one it replaced: `checked`/`defaultChecked`, and `onChange` receives an
 *  event whose `target.checked` is the new value, so existing screens keep working.
 *  Checkboxes stay for selecting rows and for approvals. An optional description line
 *  sits under the label, and `saved` shows a small "Saved" confirmation after the
 *  caller's save went through. The thumb flips with the reading direction (CSS). */
interface SwitchProps {
  label?: ReactNode;
  description?: ReactNode;
  saved?: boolean;
  checked?: boolean;
  defaultChecked?: boolean;
  onChange?: (e: ChangeEvent<HTMLInputElement>) => void;
  disabled?: boolean;
  readOnly?: boolean;
  id?: string;
  name?: string;
  value?: string;
  required?: boolean;
  className?: string;
  title?: string;
  'aria-label'?: string;
  'aria-describedby'?: string;
  'data-testid'?: string;
}

export function Switch({ label, description, saved = false, className = '', title, id, name, value,
  checked, defaultChecked, onChange, disabled, readOnly, required,
  'aria-label': ariaLabel, 'aria-describedby': describedByProp, 'data-testid': testId }: SwitchProps) {
  const { t } = useTranslation();
  const auto = useId();
  const rootId = id ?? auto;
  const labelId = label !== undefined ? `${rootId}-label` : undefined;
  const descId = description ? `${rootId}-d` : undefined;
  const handle = (next: boolean) => {
    if (readOnly) return;
    const target = { checked: next, name: name ?? '', value: value ?? 'on' } as HTMLInputElement;
    onChange?.({ target, currentTarget: target } as ChangeEvent<HTMLInputElement>);
  };
  return (
    <span dir={uiDir()} className={['flex items-start gap-3 text-sm', disabled ? 'opacity-60' : '', className].filter(Boolean).join(' ')}>
      <RadixSwitch.Root id={rootId} name={name} value={value} required={required}
        checked={checked} defaultChecked={defaultChecked} onCheckedChange={handle}
        disabled={disabled} data-testid={testId} title={title}
        aria-label={ariaLabel} aria-labelledby={ariaLabel ? undefined : labelId}
        aria-describedby={[describedByProp, descId].filter(Boolean).join(' ') || undefined}
        className="ui-switch">
        <RadixSwitch.Thumb className="ui-switch-thumb" />
      </RadixSwitch.Root>
      {(label !== undefined || saved || description) && (
        <span className="min-w-0">
          {label !== undefined && (
            <label id={labelId} htmlFor={rootId} className={disabled ? 'font-semibold' : 'cursor-pointer font-semibold'}>{label}</label>
          )}
          {saved && <span role="status" className="ms-2 text-xs font-normal text-doneInk">{t('ui.saved')}</span>}
          {description && <span id={descId} className="block text-xs text-muted">{description}</span>}
        </span>
      )}
    </span>
  );
}
