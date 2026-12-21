import { useId, type InputHTMLAttributes, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

/** DS-4 stage 2 (LI-1): the one on/off control for options (Settings first). It draws a native checkbox with `role="switch"`, so the value, focus,
 *  keyboard and test hooks stay exactly those of the checkbox it replaces; only the look changes. An optional description line sits under the label,
 *  and `saved` shows a small "Saved" confirmation after the caller's save went through. Checkboxes stay for selecting rows and for approvals.
 *  The input itself covers the track (transparent, inside the relative label): a clipped `sr-only` input sits under the label so a direct
 *  click on it is intercepted (the track is `pointer-events-none` so the click lands on the input, not the span), and with no positioned ancestor it escapes a scrolling table wrapper and widens the whole page sideways. */
interface SwitchProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'role' | 'children'> {
  /** Omit only in a table cell whose column header names the option; then pass `aria-label`. */
  label?: ReactNode;
  description?: ReactNode;
  saved?: boolean;
}

export function Switch({ label, description, saved = false, className = '', id, 'aria-describedby': describedByProp, ...rest }: SwitchProps) {
  const { t } = useTranslation();
  const auto = useId();
  const descId = description ? `${id ?? auto}-d` : undefined;
  return (
    <label className={['relative flex items-start gap-3 text-sm', rest.disabled ? 'opacity-60' : 'cursor-pointer', className].filter(Boolean).join(' ')}>
      <input {...rest} id={id} type="checkbox" role="switch" aria-describedby={[describedByProp, descId].filter(Boolean).join(' ') || undefined} className="peer absolute start-0 top-0.5 h-5 w-9 shrink-0 cursor-pointer opacity-0 disabled:cursor-not-allowed" />
      <span aria-hidden="true" className="pointer-events-none relative mt-0.5 h-5 w-9 shrink-0 rounded-full border border-line bg-hover transition-colors peer-checked:border-transparent peer-checked:bg-accent peer-focus-visible:ring-2 peer-focus-visible:ring-accent after:absolute after:start-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-card after:shadow after:transition-[inset-inline-start,background-color,box-shadow] peer-checked:after:start-[1.125rem] rtl:peer-checked:after:start-[1.125rem]" />
      {(label !== undefined || saved || description) && (
        <span className="min-w-0">
          {label !== undefined && <span className="font-semibold">{label}</span>}
          {saved && <span role="status" className="ms-2 text-xs font-normal text-doneInk">{t('ui.saved')}</span>}
          {description && <span id={descId} className="block text-xs text-muted">{description}</span>}
        </span>
      )}
    </label>
  );
}
