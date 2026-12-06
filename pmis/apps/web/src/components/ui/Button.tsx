import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { Link } from 'react-router-dom';

/** DS-4 stage 1: the one button. It wraps the existing `.btn` classes, so a converted screen looks exactly as before. Two sizes, and a priority:
 *  `primary` (the one main action of a toolbar or dialog), `accent` (the accent-coloured save/apply action that predates `primary`, kept so converted screens look the same), `secondary` (the default), `danger`, `ghost`.
 *  Pass `to` for a router link or `href` for a plain anchor: the same look on a navigation element, no behaviour change. */
export type ButtonPriority = 'primary' | 'accent' | 'secondary' | 'danger' | 'ghost';
export type ButtonSize = 'md' | 'sm';

const PRIORITY: Record<ButtonPriority, string> = {
  primary: 'btn btn-primary',
  accent: 'btn btn-accent',
  secondary: 'btn',
  danger: 'btn btn-danger',
  ghost: 'btn btn-ghost',
};
const SIZE: Record<ButtonSize, string> = { md: '', sm: 'px-2 py-1 text-xs' };

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  priority?: ButtonPriority;
  size?: ButtonSize;
  /** Render as a router Link (same classes, no behaviour change). */
  to?: string;
  /** Render as a plain anchor (same classes, no behaviour change). */
  href?: string;
}

/** Attributes that belong to a real button and must not leak onto a link. */
const BUTTON_ONLY = ['type', 'disabled', 'form', 'formAction', 'formEncType', 'formMethod', 'formNoValidate', 'formTarget'] as const;

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({ priority = 'secondary', size = 'md', className = '', type = 'button', to, href, ...rest }, ref) {
  const cls = [PRIORITY[priority], SIZE[size], className].filter(Boolean).join(' ');
  if (to !== undefined || href !== undefined) {
    const linkProps: Record<string, unknown> = { ...rest };
    for (const k of BUTTON_ONLY) delete linkProps[k];
    if (to !== undefined) return <Link to={to} data-priority={priority} className={cls} {...linkProps} />;
    return <a href={href} data-priority={priority} className={cls} {...linkProps} />;
  }
  return <button ref={ref} type={type} data-priority={priority} className={cls} {...rest} />;
});
