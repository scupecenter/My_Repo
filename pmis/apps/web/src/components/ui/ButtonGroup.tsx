import type { HTMLAttributes } from 'react';

/** Adapted Carbon foundation: joins related buttons into one visual group (Carbon ButtonGroup).
 *  Presentation only; each button keeps its own handler, label and disabled state. */
export function ButtonGroup({ className = '', ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div role="group" className={['ui-button-group', className].filter(Boolean).join(' ')} {...rest} />;
}
