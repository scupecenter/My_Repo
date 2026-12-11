import type { ReactNode, SelectHTMLAttributes } from 'react';
import { useId } from 'react';

/** S2-1 — labelled select (chooser). One label, one hint, one control: the same row shape as Toggle + Input. */
export interface ChooserProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'children'> {
  label: string;
  hint?: string;
  children: ReactNode;
  testid?: string;
}

export function Chooser({ label, hint, children, testid, id, ...rest }: ChooserProps) {
  const autoId = useId();
  const controlId = id ?? autoId;
  return (
    <label className="flex flex-col gap-1 text-sm" htmlFor={controlId}>
      <span className="font-medium">{label}</span>
      <select id={controlId} data-testid={testid ?? 'chooser'} className="input" {...rest}>
        {children}
      </select>
      {hint ? <span className="text-xs text-mute">{hint}</span> : null}
    </label>
  );
}
