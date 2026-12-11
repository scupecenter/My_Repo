import type { InputHTMLAttributes } from 'react';
import { useId } from 'react';

/** S2-1 — labelled text input. Uses the existing .input class; adds the label + hint row shape shared with Chooser. */
export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hint?: string;
  testid?: string;
}

export function Input({ label, hint, testid, id, ...rest }: InputProps) {
  const autoId = useId();
  const controlId = id ?? autoId;
  return (
    <label className="flex flex-col gap-1 text-sm" htmlFor={controlId}>
      <span className="font-medium">{label}</span>
      <input id={controlId} data-testid={testid ?? 'ui-input'} className="input" {...rest} />
      {hint ? <span className="text-xs text-mute">{hint}</span> : null}
    </label>
  );
}
