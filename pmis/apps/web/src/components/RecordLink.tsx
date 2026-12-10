import { forwardRef, type MouseEvent } from 'react';
import { Link, useNavigate, type LinkProps } from 'react-router-dom';
import { withViewTransition } from '../lib/viewTransition';

/**
 * MO-3: a link from a list to a record page. It is a normal Link (same href, middle click, new tab, copy link); only a plain left click
 * navigates inside a View Transition when the browser and the motion setting allow it.
 */
export const RecordLink = forwardRef<HTMLAnchorElement, LinkProps>(function RecordLink({ onClick, to, replace, state, target, ...rest }, ref) {
  const nav = useNavigate();
  const click = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || (target && target !== '_self')) return;
    e.preventDefault();
    withViewTransition(() => nav(to, { replace, state }));
  };
  return <Link ref={ref} to={to} replace={replace} state={state} target={target} onClick={click} {...rest} />;
});
