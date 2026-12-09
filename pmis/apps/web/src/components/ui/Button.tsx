import { forwardRef, type ButtonHTMLAttributes } from 'react';

/** DS-4 stage 1: the one button. It wraps the existing `.btn` classes, so a converted screen looks exactly as before. Two sizes, and a priority:
 *  `primary` (the one main action of a toolbar or dialog), `secondary` (the default), `danger`, `ghost`. */
export type ButtonPriority = 'primary' | 'secondary' | 'danger' | 'ghost';
export type ButtonSize = 'md' | 'sm';

const PRIORITY: Record<ButtonPriority, string> = {
  primary: 'btn btn-primary',
  secondary: 'btn',
  danger: 'btn btn-danger',
  ghost: 'btn btn-ghost',
};
const SIZE: Record<ButtonSize, string> = { md: '', sm: 'px-2 py-1 text-xs' };

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  priority?: ButtonPriority;
  size?: ButtonSize;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({ priority = 'secondary', size = 'md', className = '', type = 'button', ...rest }, ref) {
  const cls = [PRIORITY[priority], SIZE[size], className].filter(Boolean).join(' ');
  return <button ref={ref} type={type} data-priority={priority} className={cls} {...rest} />;
});
