import { forwardRef, type ButtonHTMLAttributes } from 'react';

/** DS-4 stage 1: the one button. It wraps the existing `.btn` classes, so a converted screen looks exactly as before. Carbon sizes (xs 24, sm 32, md 40, lg 48), and a priority:
 *  `primary` (the one main action of a toolbar or dialog), `secondary` (the default), `danger`, `ghost`. */
export type ButtonPriority = 'primary' | 'accent' | 'secondary' | 'danger' | 'ghost';
export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg';

const PRIORITY: Record<ButtonPriority, string> = {
  primary: 'btn btn-primary',
  accent: 'btn btn-accent',
  secondary: 'btn',
  danger: 'btn btn-danger',
  ghost: 'btn btn-ghost',
};
const SIZE: Record<ButtonSize, string> = { xs: 'min-h-6 px-3 text-xs', sm: 'min-h-8 px-4 text-xs', md: 'min-h-10 px-4', lg: 'min-h-12 px-4' };

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  priority?: ButtonPriority;
  size?: ButtonSize;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({ priority = 'secondary', size = 'md', className = '', type = 'button', ...rest }, ref) {
  const cls = [PRIORITY[priority], SIZE[size], className].filter(Boolean).join(' ');
  return <button ref={ref} type={type} data-priority={priority} className={cls} {...rest} />;
});
