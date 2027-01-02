import type { HTMLAttributes } from 'react';

/** Adapted Primer foundation: content for screen readers only (Primer VisuallyHidden). */
export function VisuallyHidden({ className = '', ...rest }: HTMLAttributes<HTMLSpanElement>) {
  return <span className={['ui-visually-hidden', className].filter(Boolean).join(' ')} {...rest} />;
}
