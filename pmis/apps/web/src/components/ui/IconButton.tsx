import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import type { ButtonPriority, ButtonSize } from './Button';

/** Adapted Primer foundation: an icon-only button. `aria-label` is required by the type, so an
 *  unnamed icon button cannot be written; pair it with Tooltip where the action is not obvious. */
export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label' | 'children'> {
  'aria-label': string;
  icon: ReactNode;
  priority?: ButtonPriority;
  size?: ButtonSize;
}
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton({ icon, priority = 'ghost', size = 'md', className = '', type = 'button', ...rest }, ref) {
  return (
    <button ref={ref} type={type} data-priority={priority} data-size={size}
      className={['btn', priority === 'primary' ? 'btn-primary' : priority === 'danger' ? 'btn-danger' : priority === 'ghost' ? 'btn-ghost' : '', 'ui-icon-button', className].filter(Boolean).join(' ')} {...rest}>
      <span aria-hidden="true" className="ui-icon-button-icon">{icon}</span>
    </button>
  );
});
