import { forwardRef, type AnchorHTMLAttributes } from 'react';

/** Adapted Primer foundation: the one text link, in the existing --link token of every design
 *  (blue in the primer profile). `muted` is the quiet variant for secondary navigation. */
export interface LinkProps extends AnchorHTMLAttributes<HTMLAnchorElement> { muted?: boolean }
export const Link = forwardRef<HTMLAnchorElement, LinkProps>(function Link({ muted = false, className = '', ...rest }, ref) {
  return <a ref={ref} className={['ui-link', muted ? 'ui-link-muted' : '', className].filter(Boolean).join(' ')} {...rest} />;
});
