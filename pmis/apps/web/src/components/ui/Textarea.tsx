import { forwardRef, type TextareaHTMLAttributes } from 'react';

/** Adapted Primer foundation: the one textarea. A native <textarea> wearing the existing `.input` class. */
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className = '', rows = 3, ...rest }, ref) {
  return <textarea ref={ref} rows={rows} className={['input', className].filter(Boolean).join(' ')} {...rest} />;
});
