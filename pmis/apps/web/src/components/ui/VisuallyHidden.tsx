import type { HTMLAttributes } from 'react';

/** Adapted Carbon foundation: content for screen readers only (Carbon VisuallyHidden). */
export function VisuallyHidden({ className = '', ...rest }: HTMLAttributes<HTMLSpanElement>) {
  return <span className={['ui-visually-hidden', className].filter(Boolean).join(' ')} {...rest} />;
}
