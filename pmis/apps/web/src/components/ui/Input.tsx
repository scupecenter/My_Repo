import { forwardRef, type InputHTMLAttributes } from 'react';

/** DS-4 stage 2: the one text input. It wraps the existing `.input` class and passes every prop of an input element through. */
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className = '', ...rest }, ref) {
  return <input ref={ref} className={['input', className].filter(Boolean).join(' ')} {...rest} />;
});
