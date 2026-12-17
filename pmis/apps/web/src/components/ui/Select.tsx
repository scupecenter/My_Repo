import { forwardRef, type SelectHTMLAttributes } from 'react';

/** Adapted Primer foundation: the one select. A native <select> (keyboard, form and test
 *  behaviour unchanged) wearing the existing `.input` class and the density control height. */
export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select({ className = '', ...rest }, ref) {
  return <select ref={ref} className={['input ui-select', className].filter(Boolean).join(' ')} {...rest} />;
});
