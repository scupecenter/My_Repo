import { useEffect, useRef } from 'react';
import { ChoiceField, type ChoiceFieldProps } from './ChoiceField';

/** Adapted Primer foundation: the one checkbox for selecting rows and approvals (on/off
 *  options keep using Switch). Native checkbox semantics; `indeterminate` is the mixed state
 *  of a select-all header. The label and description sit at the inline end, so RTL mirrors. */
export interface CheckboxProps extends ChoiceFieldProps {
  indeterminate?: boolean;
}

export function Checkbox({ indeterminate = false, ...rest }: CheckboxProps) {
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { if (box.current) box.current.indeterminate = indeterminate; }, [indeterminate]);
  return <ChoiceField type="checkbox" inputRef={box} {...rest} />;
}
